const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);

async function git(root, ...args) {
  const { stdout } = await run('git', ['-C', root, ...args], { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

const rootOf = async (folder) => (await git(folder, 'rev-parse', '--show-toplevel')).trim();

const contentAt = (root, ref, file) => git(root, 'show', `${ref}:${file}`);

async function baseBranch(root, configured) {
  const candidates = [configured, 'origin/staging', 'origin/HEAD', 'origin/main', 'origin/master', 'staging', 'main', 'master'];
  for (const name of candidates.filter(Boolean)) {
    try {
      await git(root, 'rev-parse', '--verify', '--quiet', `${name}^{commit}`);
      return name;
    } catch {
      if (name === configured) throw new Error(`There is no branch called ${configured}`);
    }
  }
  return undefined;
}

// Compares with the point where the branch left its base, which is what a pull
// request shows. Comparing with the base itself would also list everyone
// else's newer work, as if this branch had undone it.
async function changedSince(root, configured) {
  const base = await baseBranch(root, configured);
  if (!base) return { base: undefined, ref: undefined, files: [] };
  const ref = (await git(root, 'merge-base', base, 'HEAD')).trim();
  const fields = (await git(root, 'diff', '--name-status', '-z', '-M', ref)).split('\0');
  const files = [];
  for (let i = 0; fields[i]; ) {
    const status = fields[i++][0];
    const before = fields[i++];
    const file = status === 'R' || status === 'C' ? fields[i++] : before;
    files.push({ status, file, before: status === 'A' ? undefined : before });
  }
  // New files that git doesn't know yet are part of the work too.
  const untracked = await git(root, 'ls-files', '--others', '--exclude-standard', '-z');
  for (const file of untracked.split('\0').filter(Boolean)) {
    // A nested checkout is listed as a folder, not as a file.
    if (fs.statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile()) files.push({ status: 'A', file });
  }
  files.sort((a, b) => a.file.localeCompare(b.file));
  return { base, ref, files };
}

// Folders with a single child folder are joined, as VS Code's own lists do.
function toTree(files) {
  const top = { name: '', folders: new Map(), files: [] };
  for (const entry of files) {
    const parts = entry.file.split('/');
    parts.pop();
    let folder = top;
    for (const part of parts) {
      if (!folder.folders.has(part)) folder.folders.set(part, { name: part, folders: new Map(), files: [] });
      folder = folder.folders.get(part);
    }
    folder.files.push(entry);
  }
  const join = (folder) => {
    const folders = [...folder.folders.values()].map(join);
    if (folder.name && folders.length === 1 && folder.files.length === 0) {
      return { ...folders[0], name: `${folder.name}/${folders[0].name}` };
    }
    return { name: folder.name, folders, files: folder.files };
  };
  return join(top);
}

module.exports = { changedSince, contentAt, git, rootOf, toTree };
