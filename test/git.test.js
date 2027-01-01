const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { changedSince, contentAt, toTree } = require('../src/git');

function repo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'pipe' });
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const commit = () => { git('add', '.'); git('commit', '-qm', 'x'); };
  git('init', '-q', '-b', 'staging');
  return { root, git, write, commit };
}

test('lists committed, uncommitted and new files, and not newer work on staging', async () => {
  const { root, git, write, commit } = repo();
  for (const name of ['edited', 'deleted', 'renamed', 'later', 'others']) write(`src/${name}.ts`, `${name}\n`.repeat(9));
  commit();
  git('checkout', '-qb', 'feature');
  write('src/edited.ts', 'changed\n');
  git('rm', '-q', 'src/deleted.ts');
  git('mv', 'src/renamed.ts', 'src/moved.ts');
  commit();
  git('checkout', '-q', 'staging');
  write('src/others.ts', 'somebody else\n');
  commit();
  git('checkout', '-q', 'feature');
  write('src/later.ts', 'not committed\n');
  write('src/a name with spaces.ts', 'new\n');

  const { base, ref, files } = await changedSince(root, '');
  assert.equal(base, 'staging');
  assert.deepEqual(files.map(({ status, file, before }) => [status, file, before]), [
    ['A', 'src/a name with spaces.ts', undefined],
    ['D', 'src/deleted.ts', 'src/deleted.ts'],
    ['M', 'src/edited.ts', 'src/edited.ts'],
    ['M', 'src/later.ts', 'src/later.ts'],
    ['R', 'src/moved.ts', 'src/renamed.ts'],
  ]);
  assert.match(await contentAt(root, ref, 'src/edited.ts'), /^edited/);
  await assert.rejects(changedSince(root, 'nope'), /no branch called nope/);
});

test('joins folders that hold only one folder', () => {
  const tree = toTree([{ file: 'README.md' }, { file: 'apps/api/src/a.ts' }, { file: 'apps/api/src/deep/b.ts' }, { file: 'packages/x/c.ts' }]);
  assert.deepEqual(tree.files.map((entry) => entry.file), ['README.md']);
  assert.deepEqual(tree.folders.map((folder) => folder.name), ['apps/api/src', 'packages/x']);
  assert.deepEqual(tree.folders[0].folders.map((folder) => folder.name), ['deep']);
});
