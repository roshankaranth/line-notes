// Lets the Ask Claude button wake a waiting Claude session.
//
// The session runs `cli.js watch` in the background, and is woken when that
// command ends. Waiting costs no tokens. The time limit lives here rather than
// in Claude's instructions, so a forgotten session can't keep itself awake.

const fs = require('node:fs');
const path = require('node:path');
const store = require('./store');

const quietLimit = () => Number(process.env.LINE_NOTES_QUIET_MS) || 2 * 60 * 60 * 1000;
// Long enough to answer a full review. After that the session is taken as gone.
const ANSWERING_MS = 30 * 60 * 1000;
const POLL_MS = 500;

const at = (root, kind) => path.join(store.storeDir(), 'watch', `${path.basename(store.storeFile(root), '.json')}.${kind}`);
const waiting = (root) => store.open(root).filter((note) => note.messages.at(-1).by === 'roshan');

function readState(root) {
  try {
    return JSON.parse(fs.readFileSync(at(root, 'state'), 'utf8'));
  } catch {
    return {};
  }
}

function writeState(root, state) {
  fs.mkdirSync(path.dirname(at(root, 'state')), { recursive: true, mode: 0o700 });
  fs.writeFileSync(at(root, 'state'), JSON.stringify(state));
}

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// What the button does. Returns what to tell Roshan.
function ask(root) {
  const count = waiting(root).length;
  if (!count) return { result: 'nothing' };
  const state = readState(root);
  const answering = state.answeringSince && Date.now() - state.answeringSince < ANSWERING_MS;
  if (!alive(state.pid) && !answering) return { result: 'nobody', count };
  fs.writeFileSync(at(root, 'asked'), '');
  return { result: alive(state.pid) ? 'sent' : 'next', count };
}

// Resolves to 'asked' or 'quiet'. `again` carries on an earlier watch, so that
// restarting it doesn't also restart the two hours.
async function watch(root, again) {
  const before = readState(root);
  if (alive(before.pid)) throw new Error('another Claude session is already watching this folder');
  if (!again) fs.rmSync(at(root, 'asked'), { force: true });
  const deadline = again && before.deadline ? before.deadline : Date.now() + quietLimit();
  const answer = () => {
    fs.rmSync(at(root, 'asked'), { force: true });
    writeState(root, { answeringSince: Date.now(), deadline: Date.now() + quietLimit() });
    return 'asked';
  };
  if (!again && waiting(root).length) return answer();

  writeState(root, { pid: process.pid, deadline });
  const parent = process.ppid;
  while (Date.now() < deadline) {
    if (fs.existsSync(at(root, 'asked'))) return answer();
    // The session that started this is gone, so nobody would be woken.
    if (process.ppid !== parent) break;
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  stop(root);
  return 'quiet';
}

function stop(root) {
  const { pid } = readState(root);
  fs.rmSync(at(root, 'state'), { force: true });
  fs.rmSync(at(root, 'asked'), { force: true });
  if (pid !== process.pid && alive(pid)) process.kill(pid);
}

module.exports = { ask, stop, watch };
