# 0027 — Review code changes: comments and discard

2026-12-28. Design: [docs/plans/2026-12-28-review-code-changes.md](../plans/2026-12-28-review-code-changes.md).

## Decision

Changes stops being read-only in two ways. A line of a patch can carry a
comment, and the comments go to the agent as one ordinary chat message, so the
agent's answer and any further edits arrive in the thread like any other turn.
And a file in a list read from git can be discarded back to its last commit,
with the current bytes kept on the PC for seven days so it can be brought back.

A discard names the file's fingerprint from the list the phone showed. The Gate
re-reads git, refuses a path that is not in the change list or leaves the folder
(by realpath, through linked folders too), and refuses a file whose fingerprint
changed. It writes with Node and never runs a git command that writes the
working tree, because checkout and restore apply a repository's own filters.
For the same reason every git read now switches off the repository's content
filters by name, since `git status` runs a clean filter on files whose stat
changed. Bringing a file back is refused once the file has changed again.

The committed bytes are written with git's own line-ending rules, as a checkout
would. A file stored through a filter (Git LFS, git-crypt) is refused, since
without the filter the written bytes would be wrong.

OpenCode's session diff gets comments but no Discard: the Gate cannot tell which
of the folder's changes belong to that session. Both write routes need the
`terminal:use` grant, like Files.

## Left for later

Choosing what the agent may do without asking, per chat (item 5's last part).
Staging is not restored by Bring it back; the file's contents are.
