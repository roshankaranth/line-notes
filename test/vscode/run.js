// Runs suite.js inside the installed VS Code, with a throwaway profile and a
// throwaway repository. It opens a window for a few seconds.

const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CODE = '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'line-notes-')));
const root = path.join(temp, 'repo');
const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]);
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
const numbered = (word) => Array.from({ length: 30 }, (_, i) => `${word} ${i + 1}\n`).join('');

fs.mkdirSync(root);
git('init', '-q', '-b', 'staging');
write('src/edited.ts', numbered('old'));
write('gone/deleted.ts', numbered('deleted'));
git('add', '.');
git('commit', '-qm', 'base');
git('checkout', '-qb', 'feature');
write('src/edited.ts', numbered('new'));
git('rm', '-qr', 'gone');
git('add', '.');
git('commit', '-qm', 'work');
write('src/edited.ts', `${numbered('new')}last\n`);
write('src/added.ts', numbered('added'));

const env = { ...process.env, LINE_NOTES_DIR: path.join(temp, 'notes'), LINE_NOTES_TEST_ROOT: root };
// Set when this runs from VS Code's own terminal; it would start plain Node.
delete env.ELECTRON_RUN_AS_NODE;
const { status } = spawnSync(CODE, [
  root, '--new-window', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-gpu',
  `--user-data-dir=${path.join(temp, 'profile')}`, `--extensions-dir=${path.join(temp, 'extensions')}`,
  `--extensionDevelopmentPath=${path.join(__dirname, '../..')}`, `--extensionTestsPath=${path.join(__dirname, 'suite.js')}`,
], { env, stdio: ['ignore', 'pipe', 'ignore'], timeout: 100_000 });
console.log(fs.existsSync(path.join(temp, 'notes/result.txt')) ? fs.readFileSync(path.join(temp, 'notes/result.txt'), 'utf8') : 'no result: VS Code did not run the tests');
fs.rmSync(temp, { recursive: true, force: true });
process.exit(status ?? 1);
