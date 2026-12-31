# Future items

What Versutus should do next, in order. This is the one list: ideas, open
acceptance checks and held work all live here. Last revised 2026-12-26, after
the redesign of every page and a check of the installed app on a phone.

- **Shipped work** is in [CHANGELOG.md](CHANGELOG.md).
- **Earlier specs**, including every item number that code comments cite
  (items 1 to 8, P1 to P5, D1 to D8, Solutions A and B), are kept whole in
  [docs/archive/FUTURE-ITEMS-2026-09-to-12.md](docs/archive/FUTURE-ITEMS-2026-09-to-12.md).
- Each item below needs a short design, and pictures for anything visible,
  before it is built. File names were right on 2026-12-26; check them again.

House rules for every item:

- Read the versioned Expo docs before writing code (AGENTS.md).
- `npm run verify` must pass.
- Say only what is known. A notice, a status line or a result never claims more
  than the Gate has seen, and the README's scope limits must stay true.
- Show a control only when the connected backend supports it.

## The next seven, in order

| | Item | What it gives the user | Size |
|---|---|---|---|
| 1 | [Alerts](#1-alerts) | Know when an agent stops, fails or finishes | Built, phone check open |
| 2 | [Keep the chat when the model changes](#2-keep-the-chat-when-the-model-changes) | Switch model without losing the conversation | Built, phone check open |
| 3 | [Useful results](#3-useful-results) | See what a run found, not only that it ended | Built, phone check open |
| 4 | [Pick up PC work from the phone](#4-pick-up-pc-work-from-the-phone) | Continue any project or open session | Built, UI wiring and phone check open |
| 5 | [Review code changes](#5-review-code-changes) | Comment on, discard and set limits on an agent's work | Built, phone check and live trials open |
| 6 | [Reach](#6-reach) | A morning brief, a usage widget, app stores, iPhone | Brief built, phone check open |
| 7 | [Antigravity and Grok Build](#7-antigravity-and-grok-build) | Two more agents to chat with, and how much of each plan is left | Grok and Antigravity connected; phone check of `agy` open |

### 1. Alerts

**Built 2026-12-26** ([ADR 0022](docs/adr/0022-alerts-from-the-gate.md)): the
Gate says when Hermes stops or comes back, and when a routine fails, misses its
time or finishes. The opening, Bots, the drawer and Routines say when Hermes is
down, and the opening can start it.

**Done when.** On a phone with the app closed: stopping Hermes, starting it, a
failing routine, a missed one and a finished one each produce exactly one
correct notice, and a one-minute gap produces none. Use a stand-in Hermes and a
test routine.

**Left out:** a notice when the PC itself is off, alerts for a second PC, and
answering an approval from the lock screen.

### 2. Keep the chat when the model changes

**Built 2026-12-26** ([ADR 0023](docs/adr/0023-model-changes-inside-a-chat.md)):
picking a model stays in the chat, a thin line marks where the new model took
over, and a chat is told when a different model had to answer.

**Done when.** On a phone, in one chat: three models in a row each answer with
the earlier messages in context, and stopping a reply, answering an approval and
reconnecting still work. Not checked yet.

### 3. Useful results

**Built 2026-12-27** ([ADR 0024](docs/adr/0024-useful-results.md)):
Results combines the Gate's routines and Hermes runs on a line through the day.
It shows a short headline or failure reason, groups repeated failures, and lets
the user ask routines to start their answers with a headline.

**Done when.** A day with Gate and Hermes routines shows every run once, in time
order, with a headline a person can act on. Check on the phone after installing
the app and restarting the Gate.

### 4. Pick up PC work from the phone

**Problem.** Sessions come from one folder per agent, and only saved ones can be
opened. A session already running in a terminal on the PC cannot be joined.

**What the user sees.** Choose a project folder when starting a chat, see recent
sessions from every allowed folder, and open one that is live on the PC.

**Where to build.** In this order:

1. Folder choice, using the folders the user already allows for Files and
   Buttons (`gate/core/folders.mjs`, `gate/core/workspace-files.mjs`).
2. One session list across those folders, for Claude Code, Codex and OpenCode.
3. Live joining, as a trial first. OpenCode shares one server, so start there.
   For Claude Code and Codex it is not known whether this is possible.

**Constraints.** Nothing outside the allowed folders. Two writers in one session
must not lose messages; if a backend cannot share, offer a copy and say so.

**Built 2026-12-27** ([ADR 0025](docs/adr/0025-work-in-folders.md)): the Gate
carries a per-phone "Chats can work here" switch on My folders, scopes every chat
route to that folder, serves one `/v1/work` list across all allowed folders and
the three CLI tools, detects what is open at the desk, refuses a send into an
open or uncertain chat, and offers a durable copy. The app parses and merges
`/v1/work` every 15 s and carries `folderId` on chat reads and sends.

**Wired on screen 2026-12-28** (tests only, not yet on a phone): the desk card on
the opening, "On your PC now" in All chats, the held card in a chat the desk has,
"Back at your desk" and the folder in This chat, "Chats can work here" in My
folders, the folder button on the opening's message box, and the last folder per
Bot and PC.

**Checked on a phone 2026-12-29:** adding a folder and "Chats can work here",
the folder button and sheet, the folder remembered per Bot, the folder in This
chat, and a Codex chat working in that folder.

**Still open.**

- With real desk chats from each of the three tools: the desk card, "On your PC
  now", the held card, and whether "Back at your desk" gives a command that works.
- New chat's folder line in a Bot's chats.
- The "Work in" sheet and the desk-return card use the system font and a text
  glyph, not the app's font and icons.
- Fixed 2026-12-28, tests only: a chat in another folder reopens there after a
  restart; New chat in a Bot's chats says which folder it will use, with Change
  folder; a queued message the desk refuses no longer holds back other chats'
  messages, and is tried again when the desk lets go; the header says "Working
  at your desk" or "Open at your desk" (wording guessed, the prototype is not in
  the repo).
- Not yet proven on mobile data, and Codex/Claude Code chats open at the desk
  cannot be joined live (a trial is still open).

**Done when.** From mobile data, a chat started at the desk with each of the
three tools is found on the phone, carried on, and is still usable at the desk;
and a message sent into a chat open at the desk is never lost.

### 5. Review code changes

**Problem.** The Changes view is read-only, and the app cannot set how much an
agent may do without asking.

**What the user sees.** Tap a line to comment and send the comments to the agent
as one message. Discard a file's changes after a clear confirmation. Choose what
the agent may do: ask first, edit files, or plan only.

**Where to build.** `src/components/chat/session-changes-sheet.tsx` and
`turn-change-row.tsx`; the Gate's `/v1/sessions/{id}/changes` route;
`permissionMode` in `gate/core/cli-environments/backends/claude-code.mjs`, and
the matching setting for Codex and OpenCode. What a change list may claim is
settled in the
[change list design](docs/plans/2026-11-26-turn-change-list-design.md).

**Constraints.** Discard must be recoverable: keep a copy before touching a file,
and refuse if the file changed since it was shown. A broader mode is chosen per
chat, is always visible, and never becomes the default by itself.

**Built 2026-12-28** ([ADR 0027](docs/adr/0027-review-code-changes.md)), tests
only: comments on lines sent as one message, and Discard with a kept copy and
Bring it back for lists read from git. Ask, Auto and Planning per chat
([ADR 0028](docs/adr/0028-ask-auto-planning.md)), tests only. **Still open:**
the phone check, and a live trial of Planning in Codex and OpenCode.

**Checked on a phone 2026-12-29, with Codex:** two comments sent and both acted
on; Discard and Bring it back, the restored file identical byte for byte with
Windows line endings; Planning made no file; Auto made one; writing worked again
after Planning.

**Still open after that check.**

- **Codex now asks whatever the PC's Codex settings say** (ADR 0028). Checked on
  a phone 2026-12-29: on Ask, a command that writes a file put a card up in the
  chat and ran only after Approve. Left: `git status` on Ask; on Auto the same go
  through with a line under the reply; on Planning it reads and changes nothing.
- Claude Code and OpenCode modes, and Claude Code's request card in the chat.
- The keyboard covers part of the comment editor's buttons.

**Done when.** On a phone: comment on two lines, see the agent act on both,
discard one file, get it back, and switch modes in Claude Code, Codex and
OpenCode where each supports it.

### 6. Reach

Four pieces that can ship separately:

1. **Morning brief. Built 2026-12-29**
   ([ADR 0029](docs/adr/0029-morning-brief.md)): the Gate writes it from its own
   records, not as a routine, so it spends no plan. The page opens from
   Activity; the notice is off until a time is chosen. The design choices are
   not yet approved. Left: restart the Gate, install, and check on a phone that
   one notice arrives at the chosen time, opens the page with the app closed,
   and that the time wheel saves. On the web the switch cannot be turned on, so
   the wheel has only been run in tests.
2. **Usage widget.** **Built 2026-12-29** as a second Android widget, Versutus
   Plans (`VersutusPlansWidget.kt`), fed from the same payload as the status
   card (v4 adds `plans` and `plansAt`). It compiled in the release build of
   2026-12-29. Left: see it on a phone's home screen; reading usage while the app
   is closed; an iPhone version.
3. **Google Play open testing.** The build and the checklist are ready
   ([release plan](docs/release/RELEASE-PLAN.md)). Left: the Play account,
   signing, the store listing and the account owner's declarations.
4. **iPhone.** Needs a Mac or a cloud build, and an Apple developer account. The
   app has never been checked on a real iPhone.

### 7. Antigravity and Grok Build

**Built 2026-12-27** ([ADR 0026](docs/adr/0026-grok-and-antigravity.md)): one
profile per tool on the ACP adapter starts Grok Build with
`--permission-mode default agent --no-leader stdio` and Antigravity with
`agy acp`, in asking mode on every new and loaded chat. Both have their own
logo, Bot, chat, approvals, routines and plan on Usage. A watcher stops any turn
that edits, deletes or moves without an allowed request, and refuses further
messages until Connect is tapped again. Usage reads `_x.ai/billing` and
`agy usage --json`; a new shape reads as "Could not be read", never a guess.
Five plans stand on two shelves in a fixed order.

**Grok is live (2026-12-30).** Its asking trial passed, it is connected on the
PC, and on the phone it answers, asks before an edit, takes Deny as the end of
the reply and shows its plan on Usage. It runs a harmless command without
asking, so its watcher does not stop those.

**Antigravity is connected (2026-12-30)** with **Planning** and **Auto** per
chat and no Ask, because in its asking mode it writes files without asking. Its
plan is on Usage.

**Checked on the A54 (2026-12-30):** Grok's Approve and Deny, and Antigravity
in Auto and in Planning. Earlier chats of both are listed with names and dates,
and one deleted on the phone stays deleted. Delete only takes a chat off the
lists, because neither tool can delete one, and the dialog says so.

**Open:**

- A routine run by each.
- Grok's Usage number against what Grok itself shows.
- A reopened Grok or Antigravity chat has no tool lines and shows the time it
  was reloaded: the replay sends neither.
- The link to Antigravity's plan file does nothing on the phone.
- The mode sheet does not mark the mode the chat is in.

**Problem.** Versutus reaches Hermes, Claude Code, Codex and OpenCode, but not
Google's Antigravity or xAI's Grok Build. The Usage page covers ChatGPT, Claude
and OpenCode Go only.

**What the user sees.**

- Both appear as backends with their own logo and Bot, and work in chat,
  approvals and Routines like any other.
- Both plans appear on the Usage page, as how much is left and when it refills,
  with the same alerts as the other plans.

**Where to build.**

- Both speak the Agent Client Protocol, so the Gate's `acp` adapter
  ([ADR 0017](docs/adr/0017-any-acp-agent.md)) should start them:
  `grok agent stdio` and `agy acp`. Neither has been tried with it yet. Check
  the handshake, models, effort, approvals and reopening a chat for each.
- Usage: one reader for each in `gate/core/usage/`, added to `ORDER` in
  `service.mjs` and to `PLAN_IDS` in `alerts.mjs`.
  - Antigravity documents `agy usage --json`: a five-hour and a weekly limit
    for each group of models, with the amount left and the reset time.
  - Grok has `grok usage --json`, but version 1.0.106 answers that it cannot
    show plan usage there yet. Find out what it needs, or wait for a version
    that answers. Until then show the plan without numbers, never a guess.
- On this PC Grok Build is installed. The Antigravity app is installed, but its
  `agy` command is not.

**Constraints.** Run each company's own unmodified program and let it hold the
sign-in. Google's FAQ allows other apps to run `agy acp` and `agy -p`, and does
not allow using its sign-in token directly. Read the terms again before
building; they changed on 2026-12-01. Never start either with approvals turned
off.

**Done when.** From the phone: a chat with each, one approval answered, a
routine run by each, and Usage showing what each program itself reports.

## Smaller items

**Finish what is there**

- The plan sheet names plans that another tool reaches but cannot carry on there.
  A new chat would not have this chat's history, so this needs Ethan's choice.
- An effort kept for a Bot on its default model looks like it is refused on
  typed turns: the phone sends the effort with no model, and the Gate cannot
  check it. Read from the code, not seen on a PC.

**Tools, second round**

- **Screen:** one picture of the PC's screen on request, with its own permission
  and no copy kept.

PC health, Send to PC and Made today are built. Checked on a phone 2026-12-29:
PC health shows live readings; a text file sent with Send to PC arrived
identical; a file a Codex chat wrote is listed in Made today, opens and shares;
a 247 KB photo sent in a chat over the relay arrived. Left: a photo through
Send to PC.

Made today does not look after a routine's or a Run's turn by a Bot (no folder,
and no phone whose My folders to look in), or after tool runs that are not chat
turns. Binary and very large files are listed but cannot be fetched yet.

The screen picture is not built. Windows antivirus blocked the capture script as
malicious on 2026-12-29; the rest of the work is in a git stash, waiting for
Ethan's choice. Do not disguise the script to get it past.

**Later, from the comparison with other apps**

- Go back to an earlier point in a chat, or branch from it.
- See which outside tools (MCP servers) a Bot has.
- Charts in replies.
- Watch an agent's browser.
- Runs that continue with the PC off. This needs a computer that stays on.

## Built, waiting for a check on a real device

- **Hands-free call:** three complete turns with the app open, with another app
  in front, and with the screen locked. Required for the public release. The
  checklist is in the
  [call bar](docs/plans/2026-11-07-handsfree-call-bar.md) and its
  [audit](docs/plans/2026-11-18-handsfree-bar-audit.md).
- **Android widget:** place it from the picker and see it update.
- **App shortcuts:** a Bot's launcher shortcut opens that Bot's chat with the
  keyboard ready.
- **Attachments:** permission refused, photo taken, file too large, and a real
  picture and PDF answered by Claude Code, Codex and an ACP agent. OpenCode has
  passed.
- **Notifications:** answering a question or an approval from the notice.
- **Alerts:** the five notices in item 1, with the app closed.
- **Morning brief:** the notice and page in item 6.
- **Terminal keyboard:** opening the terminal brings the keyboard up.
- **Activity speed:** with the Gate restarted, the day draws at once and newer
  chats arrive a few seconds later. A tool starting cold after a reboot can still
  hold the page. On 2026-12-30 one first open took over a minute on "Reading the
  day…".
- **Large text:** every page at 200% text size.

## Held or blocked

- **Approve and Deny buttons that act from the lock screen.** Held until the
  phone must be unlocked first. Earlier work: tag
  `archive/approve-deny-notification-buttons`. The current buttons open the app.
- **Realtime voice through the ChatGPT login.** Blocked: at the last check
  (Codex CLI 0.147.0) realtime conversations needed an API key.
- **Decisions left from the September audit:** the TLS fingerprint is shown but
  not enforced (LIFE-7), all gateways are saved as one secure item (STORE-2),
  test coverage counts only `src/lib/gateway` (COV-1), fallback hosts are built
  in (CFG-1), and unused network discovery is still in the connect path
  (DEAD-1). Details are in the
  [audit](docs/archive/failure-audit-2026-09-30.md).

## Ruled out

- **Wake word or always listening.** A battery and privacy cost. A call that the
  user starts is different, and is supported.
- **Making images or video.** That belongs to the model provider.
- **Cloud accounts, hosted sync, social features.** The user's agents and keys
  stay on the user's own machine.
