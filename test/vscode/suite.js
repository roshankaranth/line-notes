const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const store = require('../../src/store');

const root = process.env.LINE_NOTES_TEST_ROOT;
const CLI = path.join(__dirname, '../../src/cli.js');
const run = (command, ...args) => vscode.commands.executeCommand(command, ...args);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(what, check) {
  for (let i = 0; i < 60; i++) {
    const value = await check();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}

// Goes through the same box Roshan types in: open it, type, submit.
async function typeNote(side, line, text) {
  await run(`workbench.action.compareEditor.focus${side}Side`);
  await sleep(400);
  const editor = vscode.window.activeTextEditor;
  editor.selection = new vscode.Selection(line - 1, 0, line - 1, 0);
  const before = store.open(root).length;
  await run('workbench.action.addComment');
  await sleep(700);
  await run('type', { text });
  await sleep(200);
  await run('editor.action.submitComment');
  return until(`the note "${text}" to be saved`, () => store.open(root).length > before && store.open(root).at(-1));
}

const tests = {
  async 'lists every changed file, committed or not'({ changes }) {
    await changes.load();
    assert.deepEqual(changes.files.map(({ status, file }) => `${status} ${file}`), ['D gone/deleted.ts', 'A src/added.ts', 'M src/edited.ts']);
  },
  async 'rows carry their status, and keep their file name for the icon'({ changes }) {
    const rows = changes.files.map((entry) => changes.getTreeItem({ entry }).resourceUri);
    assert.deepEqual(rows.map((uri) => [uri.scheme, uri.query, path.basename(uri.path)]), [
      ['line-notes-row', 'D', 'deleted.ts'], ['line-notes-row', 'A', 'added.ts'], ['line-notes-row', 'M', 'edited.ts'],
    ]);
  },
  async 'a typed note is saved on the new side of our diff'({ changes }) {
    const item = changes.getTreeItem({ entry: changes.files[2] });
    await run(item.command.command, ...item.command.arguments);
    await sleep(800);
    const note = await typeNote('Primary', 14, 'why this line?');
    assert.deepEqual([note.file, note.side, note.line, note.anchor, note.messages[0].text], ['src/edited.ts', 'new', 14, 'new 14', 'why this line?']);
  },
  async 'a typed note is saved on the old side of our diff'() {
    const note = await typeNote('Secondary', 5, 'why was this removed?');
    assert.deepEqual([note.file, note.side, note.line, note.anchor], ['src/edited.ts', 'old', 5, 'old 5']);
  },
  async 'a typed note is saved on the old side of VS Code’s own diff'() {
    await run('workbench.action.closeAllEditors');
    await run('git.openChange', vscode.Uri.file(path.join(root, 'src/edited.ts')));
    await sleep(1000);
    const note = await typeNote('Secondary', 7, 'from the git view');
    assert.deepEqual([note.file, note.side, note.line, note.anchor], ['src/edited.ts', 'old', 7, 'new 7']);
  },
  async 'a typed note is saved on a file deleted with its folder'({ changes }) {
    await run('workbench.action.closeAllEditors');
    const item = changes.getTreeItem({ entry: changes.files[0] });
    await run(item.command.command, ...item.command.arguments);
    await sleep(800);
    const note = await typeNote('Secondary', 3, 'why delete it?');
    assert.deepEqual([note.file, note.anchor], ['gone/deleted.ts', 'deleted 3']);
  },
  async 'Claude’s answer appears in the thread, which stays until resolved'({ notes }) {
    const [note] = store.open(root);
    const listed = execFileSync('node', [CLI, 'list'], { encoding: 'utf8' });
    assert.equal(listed.match(/^## note/gm).length, 4);
    assert.match(listed, />\s+5 {2}old 5/);
    execFileSync('node', [CLI, 'reply', note.id], { input: 'Because of **x**.' });
    const { thread } = await until('the answer', () => notes.threads.get(note.id)?.messages === 2 && notes.threads.get(note.id));
    assert.equal(thread.comments[1].author.name, 'Claude');
    assert.equal(thread.comments[1].body.value, 'Because of **x**.');
    assert.equal(thread.collapsibleState, vscode.CommentThreadCollapsibleState.Expanded);
    notes.reply({ thread, text: 'and y?' });
    assert.equal(store.open(root)[0].messages.length, 3);
    await run('lineNotes.resolve', thread);
    assert.equal(store.open(root).some(({ id }) => id === note.id), false);
    assert.equal(notes.threads.has(note.id), false);
  },
  async 'Ask Claude says when nobody is watching, and wakes a session that is'() {
    assert.equal(await run('lineNotes.ask'), 'nobody');
    for (const { id } of store.open(root)) store.reply(root, id, 'claude', 'done');
    assert.equal(await run('lineNotes.ask'), 'nothing');
    const session = spawn('node', [CLI, 'watch', root]);
    let heard = '';
    session.stdout.on('data', (data) => (heard += data));
    const ended = new Promise((done) => session.on('close', done));
    await sleep(700);
    store.reply(root, store.open(root)[0].id, 'roshan', 'one more thing');
    await sleep(700);
    assert.equal(heard, '');
    assert.equal(await run('lineNotes.ask'), 'sent');
    await ended;
    assert.match(heard, /Roshan: one more thing/);
    assert.equal(await run('lineNotes.ask'), 'next');
  },
  async 'a note follows its line when code is added above it'({ notes }) {
    const file = path.join(root, 'src/edited.ts');
    const note = store.add(root, { file: 'src/edited.ts', side: 'new', uri: vscode.Uri.file(file).toString(), line: 20, endLine: 20, anchor: 'new 20', text: 'x' });
    await until('the thread', () => notes.threads.get(note.id));
    fs.writeFileSync(file, `added\nadded\n${fs.readFileSync(file, 'utf8')}`);
    await sleep(300);
    await notes.syncAll();
    await until('the thread to move', async () => { await notes.syncAll(); return notes.threads.get(note.id).thread.range.start.line === 21; });
  },
  async 'opens all changes together'() {
    await run('lineNotes.openAll');
    await until('the combined view', () => vscode.window.tabGroups.activeTabGroup.activeTab?.label.startsWith('Changed since staging'));
  },
};

exports.run = async () => {
  const lines = [];
  let failed = 0;
  const extension = vscode.extensions.getExtension('roshankaranth.line-notes');
  const parts = await extension.activate();
  for (const [name, test] of Object.entries(tests)) {
    try {
      await test(parts);
      lines.push(`ok      ${name}`);
    } catch (error) {
      failed++;
      lines.push(`FAILED  ${name}\n        ${String(error.stack).split('\n').slice(0, 9).join('\n        ')}`);
    }
  }
  fs.writeFileSync(path.join(process.env.LINE_NOTES_DIR, 'result.txt'), lines.join('\n'));
  if (failed) throw new Error(`${failed} failed`);
};
