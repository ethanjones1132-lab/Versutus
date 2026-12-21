# CLI environments

A CLI environment is an optional execution attachment. It is not a provider and cannot own credentials or catalogs.

## Adapters

| Adapter | Probe | Notes |
|---|---|---|
| Codex | JSONL, version `0.142.x`–`0.147.x` | App-server backend over stdio JSON-RPC; 0.147 adds methods, removes none |
| Claude Code | stream JSON, `2.1.x` | `--bare` is never used to scrape OAuth |
| Hermes | ACP, `0.18.x` | Hermes is a gateway/agent/CLI, never an xAI provider |
| OpenCode | ACP (`opencode acp`), `1.17.x`–`1.18.x` | JSON `run --format json` is machine-readable; never pass `--auto` |
| Any ACP agent | `initialize` handshake, ACP protocol 1 | Record supplies `executable.args` (e.g. `--experimental-acp`); chat, sessions and permissions only (ADR 0017) |

Unknown versions fail closed. Interactive-only operations require desktop presence and emit `terminal.chunk` text only.

## Policy

Runs get a sanitized environment, and nothing more is injected on the operator's behalf:

- Only these OS variables are inherited: `PATH`, `PATHEXT`, `SYSTEMROOT`, `WINDIR`, `TEMP`, `TMP`, `LANG`, `LC_ALL`, `USERPROFILE`, `HOMEDRIVE`, `HOMEPATH`, `COMSPEC`, `NUMBER_OF_PROCESSORS`, `PROCESSOR_ARCHITECTURE`; off Windows, `HOME`, `USER`, `LOGNAME`, `TMPDIR` and `SHELL` are added.
- Inherited names ending in `API_KEY`, `ACCESS_TOKEN`, `REFRESH_TOKEN`, `SECRET`, `PASSWORD`, `CREDENTIAL` or `AUTHORIZATION` are dropped.
- There is no invocation token any more. One used to be minted into every run's environment, but no production route ever verified it, so it is no longer issued — nothing replaced it, and an operator sets nothing for one. The Gate mints no credential for a CLI run.
- Credentials reach a CLI one way: an operator binds a vault reference to the environment per variable name, and only those bound keys are added back. A CLI can reach the Gate only through `VERSUTUS_GATE_CHAT`, which is set when the Gate knows its chat endpoint.

Workspace roots are canonical; UNC/device paths are rejected. Unknown approvals deny. Cancel terminates the Windows Job Object and emits one `run.cancelled`.
