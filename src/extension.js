const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const store = require('./store');
const { contentAt, rootOf } = require('./git');
const { ChangesView, SCHEME } = require('./changes');
const { ask } = require('./watch');

const foldersSeen = new Map();

// Undefined when the folder isn't in a git checkout.
function rootFor(folder) {
  if (!foldersSeen.has(folder)) foldersSeen.set(folder, rootOf(folder).catch(() => undefined));
  return foldersSeen.get(folder);
}

// The path with links resolved, as git reports it. A deleted file's folder may
// be gone as well, so start from the nearest folder that still exists.
function realPath(file) {
  const rest = [];
  let folder = file;
  do {
    rest.unshift(path.basename(folder));
    folder = path.dirname(folder);
  } while (!fs.existsSync(folder));
  return { folder, real: path.join(fs.realpathSync.native(folder), ...rest) };
}

// Says which file and which side of a diff a document is. Git's own diffs and
// ours open the old side as a document that isn't on disk.
async function describe(uri) {
  if (!['file', 'git', SCHEME].includes(uri.scheme)) return undefined;
  const query = uri.scheme === 'file' ? {} : JSON.parse(uri.query || '{}');
  // The empty side of an added or deleted file.
  if (uri.scheme !== 'file' && query.ref === undefined) return undefined;
  const { folder, real } = realPath(query.path ?? uri.fsPath);
  const root = await rootFor(folder);
  if (!root) return undefined;
  return { root, file: path.relative(root, real), side: uri.scheme === 'file' ? 'new' : 'old', ref: query.ref };
}

class Notes {
  constructor() {
    this.threads = new Map(); // note id -> { thread, root, messages }
    this.roots = new Set();
    this.controller = vscode.comments.createCommentController('line-notes', 'Line Notes');
    this.controller.options = { prompt: 'Ask Claude, or say what to change', placeHolder: 'Only on this Mac. Never sent to GitHub.' };
    this.controller.commentingRangeProvider = {
      provideCommentingRanges: async (document) =>
        (await describe(document.uri).catch(() => undefined))
          ? [new vscode.Range(0, 0, Math.max(document.lineCount - 1, 0), 0)]
          : [],
    };
  }

  async add({ thread, text }) {
    const where = await describe(thread.uri);
    const document = await vscode.workspace.openTextDocument(thread.uri);
    const line = thread.range.start.line;
    const note = store.add(where.root, {
      ...where,
      uri: thread.uri.toString(),
      line: line + 1,
      endLine: thread.range.end.line + 1,
      anchor: document.lineAt(line).text,
      text,
    });
    this.roots.add(where.root);
    this.threads.set(note.id, { thread, root: where.root, messages: 0 });
    this.show(note);
  }

  reply({ thread, text }) {
    const [id, entry] = this.find(thread);
    this.show(store.reply(entry.root, id, 'roshan', text));
  }

  resolve(thread) {
    const [id, entry] = this.find(thread);
    store.resolve(entry.root, id);
    this.threads.delete(id);
    thread.dispose();
  }

  // Sends every waiting note in the checkout, so Claude reads them as a set.
  ask(root) {
    const { result, count } = ask(root);
    const notes = count === 1 ? '1 note' : `${count} notes`;
    const messages = {
      sent: `Sent ${notes} to Claude.`,
      next: `Claude is still answering. It will read ${notes} next.`,
      nothing: 'No notes are waiting for an answer.',
    };
    if (messages[result]) vscode.window.setStatusBarMessage(`$(comment) ${messages[result]}`, 6000);
    else vscode.window.showWarningMessage(`No Claude session is watching this folder. Your ${notes} are saved: say "watch my notes" in a session.`);
    return result;
  }

  find(thread) {
    return [...this.threads].find(([, entry]) => entry.thread === thread);
  }

  show(note) {
    const entry = this.threads.get(note.id);
    entry.thread.comments = note.messages.map(({ by, text, at }) => ({
      author: { name: by === 'roshan' ? 'You' : 'Claude' },
      body: new vscode.MarkdownString(text),
      mode: vscode.CommentMode.Preview,
      timestamp: new Date(at),
    }));
    entry.thread.canReply = true;
    entry.messages = note.messages.length;
  }

  // Makes the editor match the file, whoever changed it.
  async sync(root) {
    this.roots.add(root);
    const notes = store.open(root);
    const answered = [];
    for (const note of notes) {
      const place = await this.place(note);
      const known = this.threads.get(note.id);
      if (!known) {
        const thread = this.controller.createCommentThread(vscode.Uri.parse(note.uri, true), place.range, []);
        thread.collapsibleState = vscode.CommentThreadCollapsibleState.Collapsed;
        this.threads.set(note.id, { thread, root, messages: note.messages.length });
      } else if (known.messages < note.messages.length && note.messages.at(-1).by === 'claude') {
        known.thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
        answered.push(note);
      }
      const { thread } = this.threads.get(note.id);
      if (!thread.range?.isEqual(place.range)) thread.range = place.range;
      thread.label = place.changed ? 'This line has changed since you wrote the note' : undefined;
      this.show(note);
    }
    const ids = new Set(notes.map((note) => note.id));
    for (const [id, entry] of this.threads) {
      if (entry.root === root && !ids.has(id)) {
        entry.thread.dispose();
        this.threads.delete(id);
      }
    }
    if (answered.length) this.announce(answered);
  }

  async place(note) {
    let text;
    const document = vscode.workspace.textDocuments.find((candidate) => candidate.uri.toString() === note.uri);
    if (document) text = document.getText();
    else if (note.side === 'new') text = await fs.promises.readFile(vscode.Uri.parse(note.uri).fsPath, 'utf8').catch(() => undefined);
    const { line, changed } = text === undefined ? { line: note.line, changed: false } : store.locate(note, text.split(/\r?\n/));
    return { range: new vscode.Range(line - 1, 0, line - 1 + note.endLine - note.line, 0), changed };
  }

  async announce(notes) {
    const message = notes.length === 1 ? `Claude answered your note on ${path.basename(notes[0].file)}` : `Claude answered ${notes.length} notes`;
    if ((await vscode.window.showInformationMessage(message, 'Show')) !== 'Show') return;
    const { range } = await this.place(notes[0]);
    await vscode.window.showTextDocument(vscode.Uri.parse(notes[0].uri, true), { selection: new vscode.Range(range.start, range.start) });
  }

  syncAll() {
    return Promise.all([...this.roots].map((root) => this.sync(root).catch((error) => vscode.window.showErrorMessage(`Line Notes: ${error.message}`))));
  }

  dispose() {
    this.controller.dispose();
  }
}

function soon(action, ms) {
  let timer;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(action, ms);
  };
}

async function activate(context) {
  const notes = new Notes();
  const changes = new ChangesView(rootFor);
  const command = (name, action) => vscode.commands.registerCommand(`lineNotes.${name}`, action);

  // Edits arrive in bursts, and sync shouldn't overlap with itself.
  let syncing = Promise.resolve();
  const sync = soon(() => (syncing = syncing.then(() => notes.syncAll())), 150);
  const refresh = soon(() => changes.refresh(), 800);

  fs.mkdirSync(store.storeDir(), { recursive: true, mode: 0o700 });
  const watcher = fs.watch(store.storeDir(), sync);

  context.subscriptions.push(
    notes,
    changes,
    { dispose: () => watcher.close() },
    command('add', (input) => notes.add(input)),
    command('reply', (input) => notes.reply(input)),
    command('resolve', (thread) => notes.resolve(thread)),
    command('ask', async (thread) => {
      const entry = thread?.comments && notes.find(thread)?.[1];
      if (!entry && !changes.root) await changes.load();
      const root = entry?.root ?? changes.root;
      return root && notes.ask(root);
    }),
    command('refresh', () => changes.refresh()),
    command('openAll', () => changes.openAll()),
    command('openFile', (item) => changes.openFile(item)),
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
      provideTextDocumentContent: async (uri) => {
        const { root, ref } = JSON.parse(uri.query);
        return ref === undefined ? '' : contentAt(root, ref, path.relative(root, uri.fsPath));
      },
    }),
    vscode.workspace.onDidOpenTextDocument(async (document) => {
      const where = await describe(document.uri).catch(() => undefined);
      if (!where) return;
      notes.roots.add(where.root);
      sync();
    }),
    vscode.workspace.onDidSaveTextDocument(() => {
      sync();
      refresh();
    }),
  );

  const git = vscode.extensions.getExtension('vscode.git');
  const api = (git.isActive ? git.exports : await git.activate()).getAPI(1);
  const follow = (repository) => context.subscriptions.push(repository.state.onDidChange(refresh));
  api.repositories.forEach(follow);
  context.subscriptions.push(api.onDidOpenRepository((repository) => { follow(repository); refresh(); }));

  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const root = await rootFor(folder.uri.fsPath);
    if (root) notes.roots.add(root);
  }
  await notes.syncAll();
  return { notes, changes };
}

module.exports = { activate };
