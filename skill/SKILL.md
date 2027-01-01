---
name: notes
description: Read and answer the notes Roshan left on code lines in VS Code with the Line Notes extension, and wait for his Ask Claude button. Use when he says read my notes, check my notes, watch my notes, stop watching, I left some notes or comments, or when you hand him code to review. For comments on GitHub, read GitHub instead.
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

## Waiting for the Ask Claude button

Start when he says "watch my notes", and by yourself when you hand him a built
step to review. Watch the checkout the code is in, not the folder this session
was opened in.

1. **Run this in the background** (the Bash tool's `run_in_background`), then
   tell him in one line that you're watching and that **Ask Claude** sends his
   notes:

   ```bash
   node ~/line-notes/src/cli.js watch <folder>
   ```

   Don't poll it or read its output while it runs. Waiting costs no tokens.
2. **When it ends, its output says what to do:**
   - **Notes:** he pressed the button. Answer them as above, then run the same
     command with `--again`.
   - **`STOPPED`:** two hours passed without a click. Say so in one line and
     don't start again.
   - **It was killed, with no output:** Claude Code ends long waits. Run it
     again with `--again`, and say nothing.
   - **Already watching:** another session has this folder. Tell him, and leave
     it.
3. **Always use `--again` after the first time.** Without it the two hours
   start over, and a forgotten session would keep using tokens.
4. **When he says stop watching, or moves on to other work,** run
   `node ~/line-notes/src/cli.js stop <folder>`.

The button covers what his notes say, and nothing more. A note can ask for a
code change, but committing, pushing and anything outside the repository still
need his word in the chat.

Only Roshan resolves a note, in VS Code. Don't edit the files in
`~/.claude/line-notes` by hand. Never copy a note to GitHub.
