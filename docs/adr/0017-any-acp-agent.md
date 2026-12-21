# 0017 — Any ACP agent as a Bot

Builds on ADR 0016 (Bots across runtimes). Everything there stands.

## Decision

The Gate ships a generic `acp` CLI adapter. An environment record names an executable and the arguments that start it in Agent Client Protocol mode (`executable.args`, e.g. `--experimental-acp` for Gemini CLI or `acp` for Goose). The Gate spawns that process once per environment and speaks ACP v1 to it over stdio, exactly as it speaks Codex's app-server. The agent becomes one fixed Bot on the roster: id `acp:<environment id>`, runtime `acp:<label>`, which the app reads as the `acp` family and shows by the agent's name.

## Shape

- **Handshake is the probe.** There is no version flag every ACP agent shares, so `probe` starts the agent, sends `initialize` and judges the answer: `ready` on protocol 1, `incompatible` on another version, `degraded` when no protocol answer comes back.
- **The Gate is a client with no client capabilities.** It declares `fs` and `terminal` as false, so the agent does its own file and shell work and asks first through `session/request_permission`. Any `fs/*` or `terminal/*` request is refused by name.
- **Permissions go to the approval inbox.** A permission request opens an inbox entry (read-only kinds as `read`, everything else as `workspace_write`), waits for a ruling with the same timeout as Codex, and answers with the agent's own option: one-time allow on approve, one-time reject on deny, and never an "always" grant while a one-time option exists. An unanswered approval expires as a denial.
- **The Gate keeps the session list.** ACP has no list method, so sessions and their transcripts are what the Gate relayed, for the life of the agent process. An agent that advertises `loadSession` can reopen a session the Gate forgot; otherwise an unknown session is refused by name.
- **Chat only.** ACP has no one-shot run mode every agent shares, so `operations` is empty and agentic runs stay with the runtimes that have one. Routines still work: the Gate's own scheduler runs a routine as a chat turn (`SCHEDULED_ADAPTERS`).

## Rejected

- One hand-written backend per ACP agent: the protocol already is the common interface.
- Serving `fs/*` to the agent from the Gate: it would move the agent's file writes behind the Gate with none of the agent's own prompts in front of them.
- Persisting ACP transcripts to disk: a restarted agent cannot continue a session it no longer holds, so a stored transcript would offer a conversation that cannot go on.
