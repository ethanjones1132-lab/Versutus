# Review code changes (future item 5)

**Status:** design for the first two parts, built on `claude/parity-gaps`.
Part three (what the agent may do without asking) is the next slice.

## What the user does

1. Opens Changes from This chat, picks a file and sees its patch as lines.
2. Taps a line, types a comment, and adds it. Comments on several lines and
   several files wait together at the foot of the sheet.
3. Presses "Send N comments". One message goes into the chat, the way a typed
   message does, so the agent answers in the thread.
4. On a file the agent changed, presses "Discard changes". A confirmation names
   the file and says a copy is kept. Afterwards the sheet offers "Bring it back"
   for the rest of the visit.

## The comment message

Written for the agent, in plain text, one numbered entry per comment:

```
I read your changes. Please act on these comments:

1. src/app.ts, line 12 (added): `const limit = 5;`
   Make the limit a setting.
```

The quoted line is the patch line without its +/− sign, cut at 160 characters.
Line numbers are the new file's for added and unchanged lines, and the old
file's for removed lines, which the entry says. Nothing is sent until Send.

## Discard, on the Gate

Only for a list read from git (`scope: 'workspace'`): Claude Code, Codex and
ACP agents. OpenCode's session diff gets no Discard, because the Gate cannot
tell which of the folder's changes are that session's.

- Every listed file carries `fingerprint`: sha256 of the file's bytes on disk
  when the list was read, or of the word `absent` for a deleted file.
- `POST /v1/sessions/{id}/changes/discard` with `{ path, fingerprint }` and the
  chat's usual scope. The Gate re-reads git status, finds the path among the
  changed files (any other path is refused), checks containment by realpath,
  and recomputes the fingerprint. A mismatch is `409 changed_since_shown`.
- Before touching the file it copies the current bytes (if any) under
  `<gate home>/discarded/<copy id>/` with a small record: folder, path, whether
  the file existed, and the fingerprint the discard leaves.
- No git command that writes the working tree is run, because checkout and
  restore apply a repository's own filters, which can start programs. The
  committed bytes come from `git cat-file --filters HEAD:<path>` with every named filter emptied, written with
  Node; `git reset -q -- :(literal)<path>` drops anything staged for it. A file
  new since HEAD is removed. Symlinks, submodules and renames are refused.
- `POST /v1/sessions/{id}/changes/restore` with `{ copyId }` puts the kept
  bytes back, or removes the file if it did not exist, only if the file is still
  as the discard left it (`409 changed_since_discard` otherwise). Staging is not
  restored; the file's contents are.
- Copies older than 7 days are removed when a new one is made.
- Both routes need `terminal:use`, like Files, since they write in the folder.

## What it must not claim

- "Discarded" only after the Gate answered 200, and "Back" only after restore did.
- The caption keeps saying edits made outside the chat show here too.
- A failed or refused discard says why in one line and leaves the copy alone.
