const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { beforeEach, test } = require('node:test');
const store = require('../src/store');
const { ask, stop } = require('../src/watch');

const CLI = path.join(__dirname, '../src/cli.js');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const addNote = () => store.add(root, { file: 'a.ts', side: 'new', uri: 'file:///a.ts', line: 1, endLine: 1, anchor: 'one', text: 'why?' });
let root;

function watch(args = [], env = {}) {
  const child = spawn(process.execPath, [CLI, 'watch', root, ...args], { env: { ...process.env, ...env } });
  const session = { child, output: '' };
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (session.output += data));
  session.ended = new Promise((done) => child.on('close', done));
  return session;
}

beforeEach(() => {
  process.env.LINE_NOTES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'root-')));
  execFileSync('git', ['init', '-q', root]);
  fs.writeFileSync(path.join(root, 'a.ts'), 'one\n');
});

test('answers notes that were already waiting, without a click', async () => {
  addNote();
  const session = watch();
  await session.ended;
  assert.match(session.output, /Roshan: why\?/);
});

test('a note alone does not wake it; the button does', async () => {
  const session = watch();
  await sleep(400);
  addNote();
  await sleep(900);
  assert.equal(session.output, '');
  assert.equal(ask(root).result, 'sent');
  await session.ended;
  assert.match(session.output, /Roshan: why\?/);
});

test('a click while Claude is answering is kept for the next watch', async () => {
  addNote();
  await watch().ended;
  assert.equal(ask(root).result, 'next');
  const session = watch(['--again']);
  await session.ended;
  assert.match(session.output, /Roshan: why\?/);
});

test('stops after the quiet limit, and restarting does not extend it', async () => {
  const env = { LINE_NOTES_QUIET_MS: '1500' };
  const began = Date.now();
  const first = watch([], env);
  await sleep(800);
  first.child.kill('SIGKILL'); // what Claude Code does to a long wait
  await first.ended;
  const second = watch(['--again'], env);
  await second.ended;
  assert.match(second.output, /^STOPPED/);
  assert.ok(Date.now() - began < 2800, `took ${Date.now() - began} ms`);
  addNote();
  assert.equal(ask(root).result, 'nobody');
});

test('a second session is refused, and stop ends the first', async () => {
  const first = watch();
  await sleep(400);
  const second = watch();
  await second.ended;
  assert.match(second.output, /already watching/);
  stop(root);
  await first.ended;
  addNote();
  assert.equal(ask(root).result, 'nobody');
});

test('ends when the session that started it is gone', async () => {
  const shell = spawn('sh', ['-c', `"${process.execPath}" "${CLI}" watch "${root}" & echo $!; sleep 60`]);
  const pid = Number(await new Promise((done) => shell.stdout.once('data', done)));
  await sleep(500);
  shell.kill('SIGKILL');
  await sleep(1300);
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
});
