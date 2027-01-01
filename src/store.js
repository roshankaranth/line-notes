// Reads and writes the notes. Used by the extension and by the command Claude
// runs, so both follow the same rules about the file.
//
// One file per checkout, outside the repository, so a note can't be committed.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const KEEP_RESOLVED_DAYS = 30;
const LOCK_STALE_MS = 5000;

const storeDir = () => process.env.LINE_NOTES_DIR || path.join(os.homedir(), '.claude', 'line-notes');

function storeFile(root) {
  const hash = crypto.createHash('sha256').update(root).digest('hex').slice(0, 8);
  return path.join(storeDir(), `${path.basename(root)}-${hash}.json`);
}

function read(root) {
  try {
    return JSON.parse(fs.readFileSync(storeFile(root), 'utf8'));
  } catch (error) {
    // A damaged file must not look like an empty one: the next save would
    // erase every note in it.
    if (error.code !== 'ENOENT') throw error;
    return { root, notes: [] };
  }
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Roshan can add a note in VS Code while Claude is saving a reply. Without the
// lock, the later save would drop the other one.
function update(root, change) {
  const file = storeFile(root);
  const lock = `${file}.lock`;
  fs.mkdirSync(storeDir(), { recursive: true, mode: 0o700 });
  for (let tries = 0; ; tries++) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST' || tries > 200) throw error;
      const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > LOCK_STALE_MS) fs.rmSync(lock, { recursive: true, force: true });
      else pause(20);
    }
  }
  try {
    const data = read(root);
    const result = change(data.notes);
    const oldest = Date.now() - KEEP_RESOLVED_DAYS * 24 * 60 * 60 * 1000;
    data.notes = data.notes.filter((note) => !note.resolvedAt || Date.parse(note.resolvedAt) > oldest);
    // Written beside the file and renamed, so a reader never sees half of it.
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
    return result;
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

const message = (by, text) => ({ by, text, at: new Date().toISOString() });

function add(root, { file, side, ref, uri, line, endLine, anchor, text }) {
  return update(root, (notes) => {
    const note = {
      id: crypto.randomBytes(3).toString('hex'),
      file, side, ref, uri, line, endLine, anchor,
      messages: [message('roshan', text)],
    };
    notes.push(note);
    return note;
  });
}

function reply(root, id, by, text) {
  return update(root, (notes) => {
    const note = notes.find((candidate) => candidate.id === id && !candidate.resolvedAt);
    if (!note) throw new Error(`no open note ${id}`);
    note.messages.push(message(by, text));
    return note;
  });
}

function resolve(root, id) {
  update(root, (notes) => {
    const note = notes.find((candidate) => candidate.id === id);
    if (note) note.resolvedAt = new Date().toISOString();
  });
}

// Every checkout that has notes, for a Claude session opened somewhere else.
function roots() {
  let names = [];
  try {
    names = fs.readdirSync(storeDir()).filter((name) => name.endsWith('.json'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return names.map((name) => JSON.parse(fs.readFileSync(path.join(storeDir(), name), 'utf8')).root);
}

const open = (root) => read(root).notes.filter((note) => !note.resolvedAt);

// Edits above a note move its line. Look for the same text nearest to where it
// was; if the text is gone, keep the old line and say so.
function locate(note, lines) {
  const last = Math.max(lines.length, 1);
  const wanted = note.anchor.trim();
  // Blank lines all look the same, so there is nothing to search for.
  if (!wanted) return { line: Math.min(note.line, last), moved: false, changed: false };
  const at = (line) => (lines[line - 1] ?? '').trim() === wanted;
  for (let distance = 0; distance <= lines.length; distance++) {
    for (const line of [note.line - distance, note.line + distance]) {
      if (line >= 1 && line <= last && at(line)) return { line, moved: line !== note.line, changed: false };
    }
  }
  return { line: Math.min(note.line, last), moved: false, changed: true };
}

module.exports = { add, locate, open, read, reply, resolve, roots, storeDir, storeFile };
