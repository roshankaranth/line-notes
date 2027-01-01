// The "Changed since staging" list: everything the pull request would show,
// committed or not.

const path = require('node:path');
const vscode = require('vscode');
const { changedSince, toTree } = require('./git');

const SCHEME = 'line-notes-base';
const STATUS = { A: 'new', D: 'deleted', R: 'renamed', C: 'copied', M: '', T: 'type changed' };

// The theme's own git colours, so the list matches VS Code's Changes list.
const COLOURS = { A: 'added', D: 'deleted', R: 'modified', C: 'added', M: 'modified', T: 'modified' };

// Git already colours real file paths, by what is uncommitted. Rows use an
// address of their own, so that only the change since staging decides.
const ROW = 'line-notes-row';

class ChangesView {
  constructor(rootFor) {
    this.rootFor = rootFor;
    this.changed = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.changed.event;
    this.tree = undefined;
    this.view = vscode.window.createTreeView('lineNotes.changes', { treeDataProvider: this, showCollapseAll: true });
    this.colours = vscode.window.registerFileDecorationProvider({
      provideFileDecoration: ({ scheme, query }) =>
        scheme === ROW ? { badge: query, color: new vscode.ThemeColor(`gitDecoration.${COLOURS[query]}ResourceForeground`), tooltip: STATUS[query] || 'modified' } : undefined,
    });
    this.view.onDidChangeVisibility(({ visible }) => visible && !this.tree && this.refresh());
  }

  async refresh() {
    // Comparing a large repository takes a moment, so skip it while hidden.
    if (!this.view.visible) {
      this.tree = undefined;
      return;
    }
    await this.load();
    this.changed.fire();
  }

  async load() {
    const folders = vscode.workspace.workspaceFolders ?? [];
    this.tree = toTree([]);
    this.files = [];
    try {
      this.root = folders[0] && (await this.rootFor(folders[0].uri.fsPath));
      if (!this.root) return;
      const configured = vscode.workspace.getConfiguration('lineNotes').get('baseBranch');
      const { base, ref, files } = await changedSince(this.root, configured);
      this.ref = ref;
      this.files = files;
      this.tree = toTree(files);
      this.view.title = `Changed since ${base?.replace(/^origin\//, '') ?? 'the base branch'}`;
      this.view.description = `${files.length} file${files.length === 1 ? '' : 's'}`;
      this.view.message = undefined;
    } catch (error) {
      this.view.message = `Couldn't compare: ${error.message.split('\n')[0]}`;
    }
  }

  async getChildren(item) {
    if (!item) {
      if (!this.tree) await this.load();
      item = { folder: this.tree, at: '' };
    }
    if (!item.folder) return [];
    return [
      ...item.folder.folders.map((folder) => ({ folder, at: path.join(item.at, folder.name) })),
      ...item.folder.files.map((entry) => ({ entry })),
    ];
  }

  getTreeItem({ folder, at, entry }) {
    if (folder) {
      const item = new vscode.TreeItem(folder.name, vscode.TreeItemCollapsibleState.Expanded);
      item.id = `folder:${at}`;
      item.iconPath = vscode.ThemeIcon.Folder;
      return item;
    }
    const item = new vscode.TreeItem(path.basename(entry.file));
    item.id = `file:${entry.file}`;
    item.resourceUri = vscode.Uri.file(path.join(this.root, entry.file)).with({ scheme: ROW, query: entry.status });
    item.tooltip = entry.before && entry.before !== entry.file ? `${entry.file}\nwas ${entry.before}` : entry.file;
    item.contextValue = entry.status === 'D' ? 'deleted' : 'file';
    const [before, after] = this.sides(entry);
    item.command = { command: 'vscode.diff', title: 'Open Changes', arguments: [before, after, `${path.basename(entry.file)} (since ${this.view.title.replace('Changed since ', '')})`, { preview: true }] };
    return item;
  }

  sides(entry) {
    const old = (file, query) => vscode.Uri.file(path.join(this.root, file)).with({ scheme: SCHEME, query: JSON.stringify({ root: this.root, ...query }) });
    return [
      entry.before ? old(entry.before, { ref: this.ref }) : old(entry.file, {}),
      entry.status === 'D' ? old(entry.file, {}) : vscode.Uri.file(path.join(this.root, entry.file)),
    ];
  }

  async openAll() {
    if (!this.tree) await this.load();
    const resources = this.files.map((entry) => [vscode.Uri.file(path.join(this.root, entry.file)), ...this.sides(entry)]);
    if (resources.length) await vscode.commands.executeCommand('vscode.changes', this.view.title, resources);
  }

  openFile({ entry }) {
    return vscode.window.showTextDocument(vscode.Uri.file(path.join(this.root, entry.file)), { preview: false });
  }

  dispose() {
    this.view.dispose();
    this.colours.dispose();
    this.changed.dispose();
  }
}

module.exports = { ChangesView, SCHEME };
