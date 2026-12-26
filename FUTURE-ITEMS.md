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
| 1 | [Alerts](#1-alerts) | Know when an agent stops, fails or finishes | Medium |
| 2 | [Keep the chat when the model changes](#2-keep-the-chat-when-the-model-changes) | Switch model without losing the conversation | Medium |
| 3 | [Useful results](#3-useful-results) | See what a run found, not only that it ended | Medium |
| 4 | [Pick up PC work from the phone](#4-pick-up-pc-work-from-the-phone) | Continue any project or open session | Large |
| 5 | [Review code changes](#5-review-code-changes) | Comment on, discard and set limits on an agent's work | Large |
| 6 | [Reach](#6-reach) | A morning brief, a usage widget, app stores, iPhone | Large |
| 7 | [Antigravity and Grok Build](#7-antigravity-and-grok-build) | Two more agents to chat with, and how much of each plan is left | Medium |

### 1. Alerts

**Problem.** Hermes was down for twelve hours overnight in December and nothing
said so. The phone still showed the Bots as ready, because that line is built
from the saved roster. Routines that Hermes runs on its own schedule also end
without a notice, whether they succeed, fail or never start.

**What the user sees.**

- "Hermes stopped" within a few minutes, then "Hermes is back". One notice each.
- A notice when a routine fails, or misses its time. Finished runs are a choice
  per routine.
- The opening and Bots pages say the agent is down while it is down.

**Where to build.**

- The Gate watches each backend and keeps an up or down state. `/health` cannot
  see a dead backend today (GATE-11 in the
  [September audit](docs/archive/failure-audit-2026-09-30.md)).
- Optional restart: the Gate may start Hermes again, with a limit on attempts
  and a notice when it gives up. Off until the user allows it.
- `gate/core/push-notifier.mjs`: `classifiedEvent` knows a routine only from a
  `final-response` event whose session id parses as a cron run. Hermes' own
  runs never pass through the Gate, so the Gate has to read run history and
  compare it with the schedule.
- `src/lib/routines/routine-list.ts` already works out failed, missed and
  stopped routines for the Routines page. The Gate needs the same rules.
- `src/lib/home/greeting.ts`: `gateLineFor` must take the backend's state.

**Constraints.** Quiet hours and Bot filters still apply. No notice twice for
the same run, including after a Gate restart. If the PC itself is off, the Gate
cannot send anything; say that in Settings.

**Done when.** On a phone with the app closed: stopping Hermes, starting it, a
failing routine and a missed routine each produce exactly one correct notice.

### 2. Keep the chat when the model changes

**Problem.** Changing the model in a Hermes chat starts an empty chat. Hermes
keeps the model a session was started with, and that wins over the model named
in a later request.

**What the user sees.** Pick a model, stay in the same chat, and a small line
marks where the change happened. The reply really comes from the new model.

**Where to build.**

- `gate/core/cli-environments/backends/hermes.mjs`: `sendMessageStreaming` uses
  `/v1/chat/completions`. Only the session route,
  `/api/sessions/{id}/chat/stream`, accepts a confirmed model lock. Its events
  have a different shape, so the Gate must translate them.
- The app's own Hermes client takes the same path for direct connections.

**Constraints.** Show the model that answered, as reported by the backend, not
the one that was asked for. If the lock is refused, say so and offer a new chat;
never answer from the old model silently. Tool calls, approvals, stopping and
reconnecting must work as they do now.

**Done when.** In one chat, three models in a row each answer with the earlier
messages in context, and stop, approval and reconnect still pass on a phone.

### 3. Useful results

**Problem.** Most results read "Finished, took 4 min", even when the run's own
text says it could not do the job. Runs that Hermes schedules itself do not
appear in the Results list.

**What the user sees.** One list for every routine and Bot. Each row has a
headline taken from the run, and a run that says it failed is marked as such.

**Where to build.** `src/lib/routines/result-copy.ts`,
`src/components/routines/result-row.tsx`, the Gate's `gate/core/automations/`
store and `gate/core/cron-view.mjs`.

**Constraints.** Keep two facts apart: "the run ended" is measured, "the run
says it failed" is read from its text. Prefer a short headline the run is asked
to write; otherwise use the first meaningful line. No extra paid model call
without the user's choice.

**Done when.** A day with Gate and Hermes routines shows every run once, in time
order, with a headline a person can act on.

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

**Done when.** From mobile data, a session started at the desk continues on the
phone and is still usable at the desk.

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

**Done when.** On a phone: comment on two lines, see the agent act on both,
discard one file, get it back, and switch modes in Claude Code, Codex and
OpenCode where each supports it.

### 6. Reach

Four pieces that can ship separately:

1. **Morning brief.** One routine that gathers overnight results, what needs an
   answer and today's schedule. Depends on items 1 and 3.
2. **Usage widget.** What is left on each plan, on the home screen. The Android
   widget module is `modules/versutus-widget`; the figures come from
   `gate/core/usage`.
3. **Google Play open testing.** The build and the checklist are ready
   ([release plan](docs/release/RELEASE-PLAN.md)). Left: the Play account,
   signing, the store listing and the account owner's declarations.
4. **iPhone.** Needs a Mac or a cloud build, and an Apple developer account. The
   app has never been checked on a real iPhone.

### 7. Antigravity and Grok Build

Added 2026-12-26 at the user's request.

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

- Activity is slow to open.
- The usage forecast draws a straight line from the start of the period and
  ignores recent pace (`src/lib/usage/forecast.ts`).
- Files still has the older look, and long routine names are cut short.
- The Bots card shows the configured model, not the one last chosen.
- The model picker shows some technical provider names, and search order is poor.
- The terminal opens without the keyboard.
- The plan sheet offers only plans that the current tool's models reach.
- The last usage reading is kept in memory only, so the drawer shows a plain
  icon until Usage or Tools has been opened once.
- Voice calls do not take an effort setting.

**Tools, second round**

- **Made today:** files and pictures the Bots produced, with preview and
  sharing. The Gate must record which run wrote each file.
- **Screen:** one picture of the PC's screen on request, with its own permission
  and no copy kept.
- **PC health:** processor, graphics and memory use, and what is using them.
- **Send to PC:** send a file or photo from the phone to a chosen folder.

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
