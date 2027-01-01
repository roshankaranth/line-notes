#!/usr/bin/env node
// What Claude runs. There is no command to resolve or delete a note: only
// Roshan does that, in VS Code.
//
//   cli.js list [folder]     notes waiting for an answer, in every checkout
//   cli.js list --all        answered notes as well
//   cli.js reply <id>        saves the answer given on standard input
//   cli.js watch <folder>    waits for the Ask Claude button, then lists
//   cli.js watch <folder> --again   the same, without restarting the two hours
//   cli.js stop <folder>     ends a watch

const fs = require('node:fs');
const path = require('node:path');
const store = require('./store');
const { contentAt, rootOf } = require('./git');
const watching = require('./watch');

const CONTEXT = 3;
const waiting = (note) => note.messages.at(-1).by === 'roshan';

async function textOf(root, note) {
  try {
    if (note.side === 'new') return fs.readFileSync(path.join(root, note.file), 'utf8');
    return await contentAt(root, note.ref, note.file);
  } catch {
    return undefined;
  }
}

async function show(root, note) {
  const text = await textOf(root, note);
  const lines = text?.split(/\r?\n/);
  const { line, changed } = lines ? store.locate(note, lines) : { line: note.line, changed: false };
  const end = line + (note.endLine - note.line);
  const side = note.side === 'new' ? 'current code' : `old code, at ${note.ref || 'the staged version'}`;
  const out = [`## note ${note.id}`, `${path.join(root, note.file)}:${line}${end > line ? `-${end}` : ''} (${side})`];
  if (!lines) out.push(`(couldn't read the file; the line was: ${note.anchor.trim()})`);
  else {
    if (changed) out.push(`(the line has changed since; it was: ${note.anchor.trim()})`);
    for (let n = Math.max(1, line - CONTEXT); n <= Math.min(lines.length, end + CONTEXT); n++) {
      out.push(`${n >= line && n <= end ? '>' : ' '} ${String(n).padStart(5)}  ${lines[n - 1]}`);
    }
  }
  for (const { by, text: said } of note.messages) out.push(`${by === 'roshan' ? 'Roshan' : 'Claude'}: ${said}`);
  return out.join('\n');
}

async function list(args) {
  const all = args.includes('--all');
  const folder = args.find((arg) => !arg.startsWith('--'));
  const roots = folder ? [await rootOf(folder)] : store.roots();
  let count = 0;
  for (const root of roots) {
    const notes = store.open(root).filter((note) => all || waiting(note));
    notes.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
    if (!notes.length) continue;
    console.log(`# ${root}\n`);
    for (const note of notes) console.log(`${await show(root, note)}\n`);
    count += notes.length;
  }
  console.log(count ? `${count} note${count === 1 ? '' : 's'}.` : 'No notes are waiting for an answer.');
}

function reply(id) {
  const text = fs.readFileSync(0, 'utf8').trim();
  if (!text) throw new Error('the answer is empty');
  const root = store.roots().find((candidate) => store.open(candidate).some((note) => note.id === id));
  if (!root) throw new Error(`no open note ${id}`);
  store.reply(root, id, 'claude', text);
  console.log(`Answered ${id}.`);
}

async function watch([folder, again]) {
  const root = await rootOf(folder);
  if ((await watching.watch(root, again === '--again')) === 'asked') return list([root]);
  console.log('STOPPED: nobody pressed Ask Claude for two hours. Do not start watching again unless Roshan asks.');
}

async function main([command, ...args]) {
  if (command === 'list') return list(args);
  if (command === 'reply' && args[0]) return reply(args[0]);
  if (command === 'watch' && args[0]) return watch(args);
  if (command === 'stop' && args[0]) return watching.stop(await rootOf(args[0]));
  throw new Error('usage: cli.js list [folder] [--all] | reply <id> < answer | watch <folder> [--again] | stop <folder>');
}

main(process.argv.slice(2)).catch((error) => {
  console.error(`ERROR: ${error.message}`);
  process.exitCode = 1;
});
