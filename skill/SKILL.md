---
name: notes
description: Read and answer the notes Roshan left on code lines in VS Code with the Line Notes extension. Use when he says read my notes, check my notes, I left some notes or comments, or answer my notes. For comments on GitHub, read GitHub instead.
---

# /notes: answer the notes left on code lines

Roshan reviews code in VS Code and leaves notes on lines. They are only on this
Mac. He reviews mainly to understand, so most notes are questions.

```bash
node ~/line-notes/src/cli.js list            # waiting for an answer, every folder
node ~/line-notes/src/cli.js list <folder>   # one checkout
node ~/line-notes/src/cli.js list --all      # answered ones too
node ~/line-notes/src/cli.js reply <id> <<'EOF'
The answer, in Markdown.
EOF
```

1. **List the notes.** If they come from more than one folder, answer the ones
   for the work in hand and ask about the rest.
2. **Read all of them before answering any.** Two notes can have one cause.
3. **Read the code around each line**, and whatever it calls, before answering.
   A note on old code is about what was there before the change.
4. **Answer each one in its thread:**
   - **A question:** explain it. Short answer first, simple language, a real
     example from the code. Don't change any code.
   - **A request for a change:** make the change, run the tests it touches, and
     reply with what changed and where. Don't commit.
   - **Not clear which, or the change is bigger than the note suggests:** ask in
     the thread, and change nothing.
   - **He's wrong, or the change would break something:** say so, with the
     evidence.
5. **In the chat, give one line per note:** the file and line, and the answer
   or the change. Point out notes that need a decision.

Only Roshan resolves a note, in VS Code. Don't edit the files in
`~/.claude/line-notes` by hand. Never copy a note to GitHub.
