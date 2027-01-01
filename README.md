# Line Notes

A small VS Code extension for reviewing code with Claude Code.

- **Notes on lines.** Click **+** beside a line, in a file or on either side of a
  diff. Say "read my notes" to Claude, and the answer appears in the same
  thread. It stays until you press **Resolve**.
- **Ask Claude.** Say "watch my notes" in a session once. After that, this button
  sends it every waiting note. The session stops watching after two hours without
  a click, and waiting uses no tokens.
- **Changed since staging.** A list in Source Control of everything the pull
  request would show, committed or not, in git's colours. Click a file for its full diff, or open
  them all together.

Notes are saved in `~/.claude/line-notes`, outside the repository, so they can't
be committed. Resolved ones are erased after 30 days. The extension makes no
network requests and has no dependencies.

| File | What it does |
|---|---|
| `src/extension.js` | Shows the notes in VS Code |
| `src/changes.js` | The "Changed since staging" list |
| `src/store.js` | Reads and writes the notes |
| `src/watch.js` | Lets the button wake a waiting session |
| `src/git.js` | Works out what changed |
| `src/cli.js` | The commands Claude runs |
| `skill/SKILL.md` | Claude's instructions, linked from `~/.claude/skills/notes` |

Set `lineNotes.baseBranch` to compare with a branch other than staging.

## Changing it

```bash
npm test                 # storage and git
npm run test:vscode      # types real notes in a temporary VS Code window
npm run package          # builds line-notes.vsix
code --install-extension line-notes.vsix --force
```

Run `test:vscode` on its own and leave the keyboard alone: it types into a window, so
anything else competing for the Mac can make it fail.

After installing, run **Developer: Reload Window** in VS Code. It never updates by itself.
