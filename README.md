# Versutus

A mobile and web client for AI agent gateways.

Point it at a Hermes Agent running on your own machine — through your own end-to-end encrypted relay (no open port on your PC; see [relay/README.md](relay/README.md)), or over Tailscale or your Wi-Fi — and drive it from a phone: chat, Bots, agentic runs, approvals, tools.

Versutus is a **client**. It holds no model credentials of its own, brokers nothing on anyone else's behalf, and is not a public relay. Your agent stays where you put it.

**Status:** working Android / iOS / web client. Pre-release, single-author, actively built. Not published to an app store.

---

## Why this exists

Hermes Agent ships a desktop app, a TUI, and an HTTP API server. It does not ship a mobile client — [NousResearch/hermes-agent#35966](https://github.com/NousResearch/hermes-agent/issues/35966) has been open and unassigned since it was filed.

The common workaround is to bridge the agent into Telegram or Discord and talk to it there. That gets you a text box and gives up the parts that make an agent worth running remotely: run lifecycle, approval prompts, tool-call inspection, capability discovery, and per-Bot session scoping.

Versutus speaks to the API server directly, so those survive the trip to a phone.

---

## Gateways

Three gateway shapes, one portal seam:

| Kind | Transport | Typical use |
|---|---|---|
| **Hermes** | HTTP REST + SSE — `/v1/chat/completions`, sessions, runs | Primary PC agent (API server, port 8642) |
| **Versutus Gate** | Open Gateway Manifest + OpenAI-compatible chat proxy | Multi-provider gate (`gate/` in this repo, port 8760) |
| **OpenClaw** | WebSocket v4 adapter | Compatible OpenClaw profiles |

The app reads capabilities from the connected gateway. **Settings → Diagnostics → Gateway checks** lists the RPC commands it supports. Tools can open a shell when the gateway advertises a terminal endpoint. Direct Hermes connections do not offer one.

---

## Bot Mode

Hermes Bot Mode shipped 2026-08-17. Versutus models it as the primitive it actually is rather than bolting it on as a second gateway.

**A Bot is a Hermes profile** — `~/.hermes/profiles/<name>/`, with its own soul, memory, model pin, sessions, and crons. It is not a gateway profile, not a channel, and not a platform adapter. That one decision ([ADR 0004](docs/adr/0004-bots-are-hermes-profiles.md)) is what keeps the routing honest downstream.

What that buys, and what is implemented:

- **Roster** — the Chat tab lands on a roster, not on last night's session. Configurable chat is the first row; every Bot, including `default`, is a row beneath it ([ADR 0010](docs/adr/0010-chat-tab-is-the-roster.md), [ADR 0013](docs/adr/0013-default-profile-is-a-bot-row.md)).
- **Bot Chat** — tapping a Bot opens its canonical persistent conversation, not whichever session ran most recently ([ADR 0012](docs/adr/0012-bot-tap-opens-bot-chat.md)).
- **Multiplex routing** — Hermes HTTP is scoped to `/p/<bot>/` using that Bot's own listen key, read from its profile env ([ADR 0005](docs/adr/0005-bot-routing-via-hermes-multiplex.md), [ADR 0006](docs/adr/0006-bot-listen-keys-from-profile-env.md)).
- **Fail-closed multiplex** — if a Bot cannot be addressed with its own credential, the request does not silently fall back to the default profile ([ADR 0008](docs/adr/0008-bot-multiplex-fail-closed.md)).
- **Credential hygiene** — profile inventory reads the Bot list without ingesting the provider keys those profiles hold. Provider credentials stay in Hermes.

Since that first slice ([ADR 0007](docs/adr/0007-bot-slice-talk-then-create.md)): creating a Bot from the phone ([ADR 0015](docs/adr/0015-new-agent-via-bounded-cli.md)), routines, `@mention` handoff and group chats have shipped, and Bots can run on OpenCode ([ADR 0016](docs/adr/0016-bots-on-opencode.md)) or any Agent Client Protocol agent ([ADR 0017](docs/adr/0017-any-acp-agent.md)).

---

## Surface

- **Opening** — your default Bot, ready to talk to. The drawer holds your chats under the Bot they belong to, pinned Bots and every other page.
- **Chat** — streaming replies with tables and pictures, the agent's work folded into one line of plain words, photos and files where the agent accepts them, model and effort choice, slash commands, approvals and an agent's questions answered in place, and an outbox that survives going offline.
- **Bots** — a card for every Bot, with its own chats, memory and routines.
- **Activity** — the day at a glance: what needs your answer, what is running and what finished.
- **Routines** — build routines and workflows, choose when they run, start or stop them, and read their results. This page replaced Runs.
- **Brief** — what waits for you, what ran overnight and what is due today, on one page, with an optional notice each morning.
- **Usage** — how much is left on your ChatGPT, Claude, OpenCode Go, Grok and Antigravity plans, read on your PC from the sign-ins already there, and when each one refills. Grok Build and Antigravity join chat, approvals and routines through their own unmodified programs, always asking before they act ([ADR 0026](docs/adr/0026-grok-and-antigravity.md)); their live trials and Antigravity's `agy` install are still open.
- **Tools** — return to a waiting shell, make buttons for PC commands or Bot jobs, compare answers in Council, and run the same workflows as `/workflow` in chat. Files includes recent files and My folders. [ADR 0021](docs/adr/0021-commands-and-waiting-shells.md) covers permissions, reconnects and output retention.
- **PC work** — switch on "Chats can work here" for a folder you added; the Gate then lets you read and carry on chats from that folder across Claude Code, Codex and OpenCode, and refuses to write into a chat open at the desk, offering a copy instead (ADR 0025). Saving a folder does not give it chat access by itself.
- **Connecting** — the relay first (scan the QR code on the PC's pairing page, type the 6-digit code; ADR 0018; see [Connect your phone](#connect-your-phone)), saved gateways, the gateway you chose reconnected on launch, configured host candidates (Tailscale names or LAN IPs), manual add, `versutus://add` deep links (the address only — a link never carries a token). Automatic LAN discovery (mDNS) is not in this build: its native module crashed under the New Architecture.
- **Identity** — SecureStore-backed profiles, tokens, device identity; Gate pairing for custom and OpenClaw access grants.
- **Voice** — hold-to-talk dictation into the composer (never auto-sends), optional per-Bot spoken replies, and a separate opt-in hands-free call. See [Voice](#voice).

---

## Voice

Two voice paths ship, and they are deliberately separate.

**Push-to-talk (B1–B3).** Hold the mic in the composer, speak, release. The
transcript lands in the composer for review and **never sends by itself**.
With the speaker on, each completed assistant message is read aloud with the
Bot's own voice.

**Hands-free call (opt-in).** A separate phone control, beside the mic, starts a
user-started call: the app endpoints speech, sends each finished utterance
automatically, speaks the completed reply, and keeps listening for the next turn
while the app is backgrounded or the screen is locked. Nothing listens before an
explicit **Start call** tap — there is no wake word and no always-listening mode.
Android shows an ongoing notification with an **End call** action for the whole
session; iOS shows the system microphone indicator only while the session is
live.

The call is one-directional at a time, and is described that way on purpose. It
adds two client-side approximations rather than the simultaneous
listen-while-speaking audio a provider-backed realtime session would take:
**interrupt-by-speaking**, a short on-device voice-onset detector that stops
playback when you start talking, and **progressive sentence speech**, which
speaks each completed sentence while later ones are still streaming. It offers
no verbal backchanneling. Microphone audio is sent as PCM frames to the
already-paired Gate for the duration of the call; recognition runs on the
device or the platform's own speech service, and the recognized **text** plus
the ordinary text reply also cross that same paired connection. No backend is
named or privileged — every connected text-chat surface can start a call, and
tool calls still pass through the existing approval machinery.

Auto-send is scoped to an explicitly-started call only; the push-to-talk path
still never sends. A system interruption, a disconnect, process death, or an End
stops the microphone and playback. Any recognized text that was not accepted by
the send path is restored to the composer for review — never queued for later
automatic delivery. Turning the ordinary speaker toggle off still produces no
playback, and a call never changes that stored preference.

---

## Stack

Expo SDK 57 · React Native 0.86 · React 19 · TypeScript 6 · Expo Router (native tabs) · Reanimated 4 · Skia · `@noble/ed25519` for device identity · Expo SecureStore / Notifications / Symbols.

---

## Quick start

```bash
npm install
npm start          # then: npm run android | npm run ios | npm run web
```

### Connect your phone

**Through the relay** (works from any network). Set the relay up once first: [relay/README.md](relay/README.md) has the steps, including giving the Gate its address. Then:

1. Start the Gate and open `http://localhost:8760/pair` on the PC.
2. Press **Show the code**.
3. Scan it with your phone's camera. Versutus opens and shows six numbers.
4. Type those six numbers on the PC.

**Over Tailscale or the same Wi-Fi.** In the app, choose **Add a PC**, then **Use an address**, and enter where your PC is, or open **On the same Wi-Fi** on the pairing page. A saved gateway, a configured host or a deep link works too:

```text
versutus://add?url=https%3A%2F%2Fpc.example.ts.net
```

A pairing link carries the gateway address, and may prefill the display name and
agent fields. It never carries a token: the token field starts empty, and only
your own paste under **Advanced options**, or a token the gateway grants during
the handshake, ever reaches it. A linked address also waits for you to confirm
it before Save appears — the link names where this device would connect, and
Save sends the device identity there.

Hosts can also be supplied via the `EXPO_PUBLIC_HERMES_GATEWAY_HOSTS` and
`EXPO_PUBLIC_OPENCLAW_GATEWAY_HOSTS` environment variables.

The committed `app.json` ships an **empty** `expo.extra.gatewayHosts`. To add
your own gateway hosts without publishing them, create a `gateway-hosts.local.json`
at the repo root holding a JSON array (for example
`["my-pc.example.ts.net", "192.168.1.20"]`). It is gitignored, and
`app.config.ts` merges it into `expo.extra.gatewayHosts` at build time.

HTTPS/WSS is recommended for anything off-LAN. Cleartext is supported for trusted local networks. Discovery TLS fingerprints are **observed and displayed**, not pin-verified — Expo's fetch does not expose the hook required to pin them, and the UI says "fingerprint seen" rather than implying a guarantee it cannot make.

### Versutus Gate

```bash
cd gate
node --env-file=.env cli.mjs start
```

Providers live at `gate/registry/<id>.json`, scaffolded with `node cli.mjs add <id> --kind provider` and validated against `gate/core/capabilities/provider/kind.mjs`. Provider keys are read from `gate/.env` and never committed — the ignore rules for `gate/credentials/`, `gate/.tokens.json`, and friends are deliberate.

#### Running the Gate as a service

`node gate/cli.mjs service <install|uninstall|status|start|stop|restart>` keeps the Gate running across logins and crashes. Run it from the checkout the Gate should serve.

- **Windows:** a per-user Scheduled Task (hidden, logon + every-5-minute triggers) that launches the `service run` supervisor.
- **macOS:** a per-user LaunchAgent, `~/Library/LaunchAgents/com.versutus.gate.plist`, loaded into `gui/<uid>`. launchd is the supervisor: it starts `gate/cli.mjs start` at login (`RunAtLoad`), restarts it if it crashes (`KeepAlive`, 10 s throttle) and writes `gate.out.log` / `gate.err.log` under `~/.local/share/Versutus/Gate/logs`. There is no `service run` on macOS.
  - `install` writes the plist, checks it with `plutil -lint` and runs `launchctl bootstrap`. An agent already loaded under the label is booted out and reloaded, and a plist it replaces is saved as `<gate home>/service/com.versutus.gate.plist.previous`.
  - The Gate binds `127.0.0.1` by default. **To keep phone/tailnet access, install with a Tailscale IP** (`--host 100.x.y.z`, no acknowledgement needed), or set `VERSUTUS_GATE_HOST` when you run `install`. A `0.0.0.0` bind sends bearer tokens over plain HTTP, so `install` refuses it unless you add `--allow-plaintext` (or set `VERSUTUS_GATE_ALLOW_PLAINTEXT=1`), which is written into the agent's `EnvironmentVariables`. The bind address is written there too. `--port` / `VERSUTUS_GATE_PORT` and `VERSUTUS_GATE_HOME` pass through the same way, and `--node <path>` picks the node binary (by default, the one running the command).
  - **Upgrading an agent installed with `--host 0.0.0.0`:** launchd runs `start` directly, so an agent installed before the plaintext acknowledgement existed will refuse to start and `KeepAlive` will retry in a loop. Re-run `install` with `--allow-plaintext` (or a Tailscale IP) once after pulling. The Windows task is not affected: its `service run` supervisor warns and passes the acknowledgement to the Gate it starts.
  - `--dry-run` prints the plist and the `launchctl` commands and changes nothing.
  - `uninstall` boots the agent out and deletes the plist. `stop` boots it out but keeps the plist, so it comes back at the next login or on `service start`. `restart` is `launchctl kickstart -k`.
  - `status` reads `launchctl print gui/<uid>/com.versutus.gate` and probes the manifest. It exits 1 unless the agent is running and the Gate answers.
- **Linux:** not supported yet. `service` says so; run `node gate/cli.mjs start` under your own process manager.

```bash
node gate/cli.mjs service install --host 100.x.y.z --dry-run   # inspect first (Tailscale IP, no acknowledgement)
node gate/cli.mjs service install --host 100.x.y.z
node gate/cli.mjs service install --host 0.0.0.0 --allow-plaintext   # LAN/every interface: tokens cross the network unencrypted
node gate/cli.mjs service status
```

### Android APK without EAS

EAS free-tier Android quota and `eas build --local` are frequently unavailable. Direct prebuild works:

```bash
npx expo prebuild --platform android --clean
cd android && ./gradlew.bat assembleRelease --no-daemon
# -> android/app/build/outputs/apk/release/app-release.apk
```

### Production AAB with EAS (Play Store open testing)

The Play Store open-testing track ships an Android App Bundle, not an APK. The
`production` profile in `eas.json` is configured for that: its
`android.buildType` is `app-bundle`.

```bash
eas build -p android --profile production
# -> .aab artifact, the format Play open testing requires
```

Submitting to Google Play is a **separate ship step** — it is not performed by
config or this document. `submit.production` is deliberately staged so a routine
submission can never roll a build straight out to production: it pins
`android.track` to `internal` and `android.releaseStatus` to `draft`. An upload
lands as a draft on the internal testing track; a human promotes it in the Play
Console when a real release is intended.

### Web demo (zero install)

Versutus also ships a browser build. Export it and serve the static output; a tester needs only a browser and a reachable gateway — no install, no APK, no Metro.

```bash
npm run export:web
npm run serve:web        # serves dist/ on port 8090
```

Open the URL the server prints. Browser support is Expo SDK 57's web target; no specific browser or version is pinned or tested by this repo. The demo is the same client, not the phone app: no Play Store install, no OS-keychain app lock (web keeps secrets in browser storage), and no device push notifications. The Gate must allow the demo origin (`--allow-origin`; the server prints the exact line). A gateway is still required; these instructions serve the demo locally and provide no hosted demo URL.

---

## Verification

```bash
npm run verify        # config check, tsc --noEmit, lint, jest + coverage ratchet, gate tests
npm run smoke:portal  # portal seam, no gateway required
```

Against a live gateway:

```bash
npm run smoke:live                            # Hermes, default http://127.0.0.1:8642
npm run smoke:live -- http://127.0.0.1:8760   # Gate
```

Live smoke exercises connect, capability snapshot, auth rejection, and every capability-gated surface the gateway advertises — models, sessions, skills, toolsets, and runs.

**What is actually enforced:**

| | |
|---|---|
| Test files | 1,495 — 1,144 app (Jest) + 351 gate (`node:test`), counted 2026-12-26 |
| Test cases | 14,318 — 11,079 Jest + 3,239 gate |
| Coverage floor on `src/lib/gateway` | 90.30% statements · 92.95% lines · 83.12% branches · 92.16% functions |
| Coverage direction | ratcheted — `scripts/coverage-ratchet.mts` fails the build if it drops |
| CI | `tsc`, lint, Jest, gate tests, and portal smoke on every push and PR |
| Architecture decisions | 23 records in `docs/adr/` |

Coverage is scoped deliberately to `src/lib/gateway` — the transport, routing, and persistence layer where a regression is silent. UI is covered by behaviour tests rather than counted toward that gate. The ratchet exists so the number cannot quietly go backwards.

---

## Scope limits

Stated plainly, because a client that pretends otherwise will lie to its user:

- **True push is implemented by the Versutus Gate relay** for replies, run results, approvals, and Routine results. It also says when Hermes stops or comes back and when a routine fails or misses its time ([ADR 0022](docs/adr/0022-alerts-from-the-gate.md)); it can say nothing while the PC itself is off. The Gate also sends command button outcomes only to the device that ran the command. Delivery requires the Gate companion server to be running with access to the Expo Push Service, plus a registered device with notification permission and push enabled. This can deliver notices without an active app connection; delivery still depends on Expo and the device OS, not a guarantee from the app.
- **Local notifications fire only while the app's Gateway connection is alive.** These app-fired notices are separate from true push and cannot announce new Gateway events after the connection is lost.
- **Push does not keep the app alive or expose the Gateway to the public internet.** Background keepalive and public-internet access require separate infrastructure; enabling notifications provides neither.
- **Hermes host-only administration** — config file, channel daemons, on-disk logs — is guidance surfaced in slash commands, not remote REST. The app does not pretend to reach them.
- **Shell requires a gateway that advertises a terminal endpoint.** Hermes does not.
- **Discovery TLS fingerprints are observed, not pinned.** See above.

---

## Repository map

```text
src/app/         Expo Router screens and tabs
src/components/  UI primitives and feature surfaces
src/context/     Gateway provider and app state
src/lib/gateway/ Clients, routes, storage, runs, persistence
src/lib/portal/  Identification, manifest, adapters
src/lib/terminal/Terminal stream and output model
src/constants/   Dark-only design tokens
gate/            Versutus Gate server — providers, capabilities, CLI
relay/           The encrypted relay you deploy to your own Cloudflare account
docs/            Decisions, contracts, design language, release papers
scripts/         smoke:live, smoke:portal, verification tooling
```

---

## Docs

- **[CONTEXT.md](CONTEXT.md)** — the domain glossary. Every term the codebase uses, what it means, and what not to call it. Read this before the code; the naming is load-bearing.
- **[FUTURE-ITEMS.md](FUTURE-ITEMS.md)** — what comes next, in order. **[CHANGELOG.md](CHANGELOG.md)** — what has shipped.
- **[docs/README.md](docs/README.md)** — which documents are current. **[docs/adr/](docs/adr/)** — 23 architecture decision records.
- [docs/portal-architecture.md](docs/portal-architecture.md) — the portal seam.
- [docs/provider-setup.md](docs/provider-setup.md) · [docs/cli-environments.md](docs/cli-environments.md) — Gate operations.

---

## License

MIT © 2026 Ethan Jones. See [LICENSE](LICENSE).
