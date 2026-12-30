# 0026 — Grok Build and Antigravity

2026-12-27.

## Decision

Grok Build and Antigravity are full backends through the Gate's existing ACP
adapter (ADR 0017), with one small profile per tool in
`gate/core/cli-environments/acp-tools.mjs`: the exact argv that starts it in
asking mode, a connection check, its own sign-in command, and where to find its
executable. A separate adapter per tool would duplicate the same protocol.

The profile owns the arguments. An environment record with `tool` may not carry
`executable.args`, and no argv anywhere may contain an approval-skipping flag or
mode (`--dangerously-skip-permissions`, `--always-approve`, `yoloMode: true`,
`autoMode: true`, `acceptEdits`, `accept-edits`, `dontAsk`,
`bypassPermissions`, `--permission-mode` with anything but `default`). Every new
and loaded chat gets `_meta: { yoloMode: false, autoMode: false }` and
`session/set_mode` with the profile's mode: `default` for Grok; for
Antigravity `plan` or `default`, by the chat's own mode (see below). The Gate
never edits `~/.grok/config.toml`
or any Antigravity settings file, and never opens a sign-in file.

`createAskWatch` (`gate/core/cli-environments/acp-watch.mjs`) watches every
`session/update` and allowed `session/request_permission`. An `edit`, `delete`
or `move` tool call that reaches `in_progress` or `completed` with no allowed
request behind its `toolCallId` (or matching open title) cancels the turn with
`acted_without_asking`, and refuses further messages until the operator taps
Connect again. `read`, `search`, `think` and `fetch` never trip it; `execute`
trips it unless a live trial proves this tool runs harmless commands unasked.

Grok's trial ran on 2026-12-30 (`scripts/spikes/acp-asks.mjs`, Grok 1.0.116,
with `permission_mode = "always-approve"` in its own config): it asked before an
edit and before a shell command that writes a file, nothing was created when
rejected, and it ran `echo` unasked. So Grok's profile sets
`executeAllowedUnasked`. A command Grok judged harmless and was not would run
without stopping the chat; it shows in the chat as a tool it used. Grok reports
nothing that says approvals are off, so `approvesAll` is never claimed. A
read-only
`_x.ai/billing` handshake on 2026-12-27 (no message sent) returned
`creditUsagePercent: 87`, `USAGE_PERIOD_TYPE_WEEKLY`, `SuperGrok` — the shape
`parseGrokBilling` expects.

Antigravity's trial ran the same day (`agy` 1.6.6). In `default` mode it asked
before commands, `echo` included, but **wrote a file without asking**. It could
not be made to ask: `--settings` with `write_file(*)` under `ask`, then under
`deny`, was accepted and had no effect in ACP mode, and it wrote to disk itself
although the Gate offered to take file writes. It also marks a refused command
in progress before failing it, so the watcher does not count that for a refused
call.

So an Antigravity chat has no Ask (Ethan, 2026-12-30: "plan and auto"). It is on
ADR 0028's **Planning**, where every chat starts, or **Auto**:

- Planning runs `agy` in `plan` mode. In the trial it created nothing in the
  folder, asked before a command (which the Gate refuses), and the one unasked
  edit was its own plan note under `~/.gemini/antigravity-cli/brain`, which the
  watcher lets through (`scratchDirs`). Two messages are not proof that plan
  mode never writes; the watcher still stops any other unasked edit, after the
  fact.
- Auto runs `agy` in `default` mode, not its own `auto` mode. What it asks about,
  the Gate approves and lists in the chat. Edits, deletes and moves it makes
  unasked inside the chat's folder pass the watcher; outside it they still stop
  the chat.

Usage comes only from what each program reports:
`_x.ai/billing` for Grok (`config.creditUsagePercent`, weekly period, tier) and
`agy usage --json` for Antigravity (`command.data.groups[].buckets[]` with
`remaining_fraction`, `window`, `reset_time`). Anything in a new shape, a percent
that falls by more than a point in the same period, or a method not found reads
as `unavailable`, never a guessed number. A plan appears only when its tool is
connected. Antigravity's limits carry a `group` ("Claude and GPT models",
"Gemini models", or the tool's own group name) and the plan page shows that
group on the tightest limit.

## What each company allows (checked 2026-12-27)

- **xAI / Grok Build.** Its own [permissions guide](https://docs.x.ai/build/features/permissions)
  says `--permission-mode` applies `default` or `bypassPermissions` and an
  explicit flag always wins over the user's `~/.grok/config.toml`
  (`permission_mode = "auto"` or `"always-approve"`). The
  [CLI reference](https://docs.x.ai/build/cli/reference) documents `grok login`,
  and [install](https://docs.x.ai/build/agents-window/help/getting-started/install)
  documents the official installer. xAI's guide to connecting editors and custom
  applications describes running the CLI over ACP; no page was found that says
  either way about other apps running its program, so the Gate runs the
  unmodified `grok` binary and never reads its sign-in file. On this PC Grok is
  signed in with `permission_mode = "auto"` in its own config, so the watcher —
  not trust in a flag — is what stops an unasked change.
- **Google / Antigravity.** The [ACP guide](https://antigravity.google/docs/cli/acp/)
  documents `agy acp` for editors and custom applications, including allow and
  deny permission requests, models and effort. The
  [usage guide](https://antigravity.google/docs/cli/commands/usage) documents
  `agy usage --json` (two model groups, each with a five-hour and a weekly
  limit) and says it is unavailable with a Gemini API key sign-in. Google's
  terms forbid using the plan's sign-in directly from other software; its FAQ
  permits running the program itself, unmodified, through this protocol. That is
  what the Gate does: it runs `agy acp` and `agy usage --json` with at least
  version 1.5.22 and never reads `~/.gemini/oauth_creds.json`.

Protocol: [Agent Client Protocol](https://agentclientprotocol.com) version 1.
Mark paths from `@lobehub/icons-static-svg` (MIT) are credited in
`assets/brand-marks/LICENSE.md`; the marks belong to their owners.

## What waits on Ethan

The phone check of an Antigravity chat in each mode, and a routine for each tool.
