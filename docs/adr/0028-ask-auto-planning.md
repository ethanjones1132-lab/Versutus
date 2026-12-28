# 0028 — Ask, Auto and Planning, chat by chat

2026-12-28. Names and scope chosen by Ethan: three states, Planning, Auto and
Ask; Auto runs commands too; every tool gets all three.

## Decision

Each chat has a mode the Gate keeps (`<gate home>/state/chat-modes.json`),
keyed by the tool's environment and the chat's id. Every chat starts on Ask and
a chat not in the list is on Ask. The phone sets it in This chat, and the header
says so whenever a chat is not on Ask.

The Gate's approval service asks the chat's mode before it puts a request in
front of the phone. Each tool's request is first read as a command, an edit
with the files it names, a read, or something else (`change-kind.mjs`), so the
one rule applies to Claude Code, Codex, OpenCode, Grok Build and Antigravity:

- **Ask:** every request goes to the phone, as before.
- **Auto:** commands are approved, and edits to files inside the chat's folder
  (checked by realpath, through linked folders too). An edit outside the
  folder, an edit that names no file, and anything unrecognised still ask.
- **Planning:** every request that is not a read is refused. Where a tool runs
  some actions without asking at all, the turn itself is held to reading:
  Claude Code runs in its own plan mode, Codex turns are sent with a read-only
  sandbox, and OpenCode 1 turns are sent with its writing tools off.

A ruling made by the mode is recorded in the approval ledger like a ruling
from the phone. Grok Build and Antigravity keep asking first at the agent
(ADR 0026), so Auto answers their requests rather than letting them skip it,
and the watch that stops an unasked change still holds.

## What is not yet known

- Codex's `sandboxPolicy: { type: 'readOnly' }` and OpenCode's per-message
  `tools` switch are written from their documented shapes and have not been
  tried against the live tools.
- OpenCode 2 has no per-message tool switch, so a Planning turn there is
  refused with a plain message instead of being sent.
- What a tool runs without asking is the tool's own setting. Auto cannot make a
  tool ask less than it already does, and on OpenCode, whose defaults ask for
  little, Auto changes little.
- Voice calls still ask on the phone for every request, whatever the mode.
