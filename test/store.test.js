const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { beforeEach, test } = require('node:test');
const store = require('../src/store');

const CLI = path.join(__dirname, '../src/cli.js');
const note = (over = {}) => ({ file: 'a.ts', side: 'new', uri: 'file:///a.ts', line: 2, endLine: 2, anchor: 'two', text: 'why?', ...over });
let root;

beforeEach(() => {
  process.env.LINE_NOTES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'root-')));
  execFileSync('git', ['init', '-q', root]);
  fs.writeFileSync(path.join(root, 'a.ts'), 'one\ntwo\nthree\n');
});

test('a resolved note is no longer open, and is erased after 30 days', () => {
  const { id } = store.add(root, note());
  store.resolve(root, id);
  assert.equal(store.open(root).length, 0);
  assert.equal(store.read(root).notes.length, 1);

  const file = store.storeFile(root);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/"resolvedAt": "[^"]+"/, '"resolvedAt": "2020-01-01T00:00:00Z"'));
  store.add(root, note());
  assert.equal(store.read(root).notes.length, 1);
});

test('a damaged file is reported, never overwritten', () => {
  store.add(root, note());
  fs.writeFileSync(store.storeFile(root), '{ broken');
  assert.throws(() => store.add(root, note()), SyntaxError);
  assert.equal(fs.readFileSync(store.storeFile(root), 'utf8'), '{ broken');
});

test('notes saved by several programs at once are all kept', async () => {
  const script = `const s=require(${JSON.stringify(path.join(__dirname, '../src/store'))});for(let i=0;i<20;i++)s.add(${JSON.stringify(root)},${JSON.stringify(note())})`;
  await Promise.all([1, 2, 3, 4].map(() => new Promise((done, fail) => spawn(process.execPath, ['-e', script], { stdio: 'inherit' }).on('exit', (code) => (code ? fail(new Error(`exit ${code}`)) : done())))));
  assert.equal(store.open(root).length, 80);
});

test('a note follows its line, and says when the line is gone', () => {
  const at = { line: 2, anchor: '  two' };
  assert.deepEqual(store.locate(at, ['one', 'two']), { line: 2, moved: false, changed: false });
  assert.deepEqual(store.locate(at, ['new', 'new', 'one', 'two']), { line: 4, moved: true, changed: false });
  assert.deepEqual(store.locate(at, ['one', '2', 'three']), { line: 2, moved: false, changed: true });
  assert.equal(store.locate({ line: 9, anchor: '  two' }, ['one']).line, 1);
  assert.equal(store.locate({ line: 2, anchor: '' }, ['', 'x', '']).line, 2);
});

test('Claude sees a waiting note with its code, answers it, and it stays open', () => {
  const { id } = store.add(root, note());
  const cli = (args, input) => execFileSync(process.execPath, [CLI, ...args], { input, encoding: 'utf8' });
  const listed = cli(['list']);
  assert.match(listed, new RegExp(`note ${id}`));
  assert.match(listed, /a\.ts:2 \(current code\)/);
  assert.match(listed, />\s+2 {2}two/);
  assert.match(listed, /Roshan: why\?/);

  cli(['reply', id], 'because `two`\n');
  assert.match(cli(['list']), /No notes are waiting/);
  assert.match(cli(['list', '--all']), /Claude: because `two`/);
  assert.equal(store.open(root).length, 1);

  store.reply(root, id, 'roshan', 'and three?');
  assert.match(cli(['list', root]), /Roshan: and three\?/);
});

test('an answer to an unknown or resolved note fails', () => {
  const { id } = store.add(root, note());
  store.resolve(root, id);
  assert.throws(() => execFileSync(process.execPath, [CLI, 'reply', id], { input: 'x', stdio: 'pipe' }), /no open note/);
});
