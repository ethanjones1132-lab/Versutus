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
  sandbox, and OpenCode turns run as OpenCode's own `plan` agent (on OpenCode 1
  with its writing tools switched off as well). OpenCode 2 keeps the agent on
  the session, so a chat leaving Planning is put back on `build` first.

A ruling made by the mode is recorded in the approval ledger like a ruling
from the phone, and in the chat's own list (the newest 50), which
`GET /v1/sessions/{id}/mode` returns. The app draws each one as a thin line
under the reply it happened in ("Auto ran: npm test", "Planning stopped: …"),
reading the list every 4 seconds while a reply runs and once when it ends. The
lines stay after the chat goes back to Ask. Grok Build and Antigravity keep asking first at the agent
(ADR 0026), so Auto answers their requests rather than letting them skip it,
and the watch that stops an unasked change still holds.

Codex's own config can say never to ask, with full access (`approval_policy =
"never"`, `sandbox_mode = "danger-full-access"`), and the Gate then heard of
nothing, whatever the chat's mode said. So a chat's turn now names the rule,
every time: `untrusted`, reviewed by the user, on Ask and Auto, and `never` with
the read-only sandbox on Planning. The PC's config file is not touched. Tried on
Windows with Codex 0.172 and that config on 2026-12-29: under `untrusted` it
asked before an edit and before every command, `git status` included, and wrote
nothing that was declined; under read-only with `never` it read a file and both
a command and an edit that write were blocked.

Codex's request to edit names no file. The Gate keeps the names from the item
Codex announces just before, so Auto can tell inside the chat's folder from
outside. With no names it asks.

Routines and automations are not chats anyone is watching, so their turns send
no rule and Codex keeps its own setting, as before.

The mode is offered for the tools whose requests the Gate settles. Hermes
settles its own, so a Hermes chat has no Mode line.

Two tools keep what a Planning turn set: Codex keeps a turn's sandbox for every
later turn, and OpenCode 2 keeps the agent on the session. What to put back is
kept with the chat's mode, so leaving Planning works after a restart.

## What is not yet known

- OpenCode's per-message `tools` switch is written from its documented shape and
  has not been tried against the live tool.
- How a PC without Codex's Windows sandbox treats a read-only turn.
- A Planning turn on OpenCode sets a Bot's own agent aside for that turn, and
  relies on the `plan` agent asking before it runs a command. If its
  permissions were changed to allow commands unasked, the Gate is not asked and
  cannot refuse them.
- What a tool runs without asking is the tool's own setting. Auto cannot make a
  tool ask less than it already does, and on OpenCode, whose defaults ask for
  little, Auto changes little.
- Voice calls still ask on the phone for every request, whatever the mode.
