# 0025 — Work in folders

2026-12-27.

## Decision

A folder id travels with a chat the way a Bot id does. It is the phone's choice,
never a guess from the Gate: each folder in My folders has a switch, "Chats can
work here", off for every folder already saved, because adding a folder promised
no Bot access. The usual workspace always works. A folder that is switched off,
missing or replaced by a link elsewhere is refused on every read and every
message, not only when the chat starts.

The Gate turns a folder id into a path only after that switch and a fresh
`realpath` check, then asks the backend for a view bound to it:
`backend.inFolder(path)`, the twin of `forBot`. Claude Code and Codex take the
working directory as a parameter of their inner functions rather than holding a
second copy of the backend, so reservations and running turns are shared.
OpenCode carries the folder through an `AsyncLocalStorage` scope so concurrent
turns keep their own location.

## One list and one writer

`GET /v1/work` lists chats across the allowed folders and the three CLI tools in
one read. Claude Code transcripts are stat-then-peek (at most 64 KB from the head
and 64 KB from the tail), Codex uses one `thread/list` with `useStateDbOnly`, and
OpenCode reads each folder's location. None of these starts a tool. Rows are
keyed by backend and id, with the usual folder winning on a path collision.

Before a send into an existing chat, the Gate asks the desk freshly:
`claude agents --json` (5 s bound), `/api/session/active`, or Codex's 30-minute
recent-change window. A chat open or working at the desk is refused with 409
`open_at_desk`; one the Gate cannot tell about is refused with
`maybe_at_desk`, passed only when the caller says `evenIfOpen`. A failed probe
always says "can't tell", never "closed".

When the phone carries on from a chat open at the desk, it makes a copy:
`POST /v1/sessions/{id}/copy`. Claude Code forks on the copy's first message
(`--resume <source> --fork-session --session-id <copy>`), Codex uses
`thread/fork`, OpenCode uses `/fork`. Pending copies live in
`<gate home>/work/copies.json` so a Gate restart still knows them. The source
chat is never written to by the phone.

## Trial and limits

The OpenCode trial (`scripts/spikes/opencode-desk.mjs`, results in the item 4
design) found that the installed CLI 2.1.4 hangs against the running 2.6.7
service and permissions cannot be raised on that service, while queued prompts,
agent files and `/api/event` streaming work. Following the design's decision
rule, the Gate does not prefer Ethan's service; OpenCode gets `desk: 'maybe'`
like Codex. Live joining of a Codex or Claude Code chat open at the desk is
still not possible, and the phone's copy is a separate chat from then on.
