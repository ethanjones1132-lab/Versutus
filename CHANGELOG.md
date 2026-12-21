# Changelog

All notable changes to Versutus are recorded here. This project follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Entries are written for the person using the app. The commit history holds the rest.

## [Unreleased]

### Added

- Any Agent Client Protocol agent (Gemini CLI, Goose and others) can be added as a CLI
  environment and appears on the roster as a Bot under its own name. Its requests to run
  tools wait in the approval inbox (ADR 0017).
- Reach your Gate from any network without Tailscale or an open port. Deploy the small relay
  in `relay/` to your own free Cloudflare account, set `VERSUTUS_RELAY_URL`, and pair from the
  PC's pairing page: scan the QR code, then type the 6-digit code your phone shows. Everything
  through the relay is end-to-end encrypted, and Tailscale and same-Wi-Fi keep working (ADR 0018).
- The Changes review now works for Claude Code, Codex and ACP agents, not only OpenCode. These
  runtimes keep no per-session diff, so the Gate reads the agent folder's uncommitted changes from
  git (edited, added, deleted, renamed and new files, with binaries marked) and the app labels the
  review as the folder's. git runs with repository-configured helper programs turned off.
- The Shell tab is a real terminal when the PC can run one: full-screen programs like vim, htop
  and an agent's own TUI work, with colour, a cursor, resizing to fit the phone, scrollback, and a
  key bar for Esc, Ctrl, Tab and the arrows. Run `npm install` in the repo to add the two optional
  packages; without them the Shell tab keeps its line mode (ADR 0019).
- Tools has a Files view: browse the agents' folders on the PC, read text files with colouring,
  edit and save them, and make new ones. Nothing outside those folders can be reached, and a file
  the agent changed while you were editing is never overwritten; you are offered a reload (ADR 0020).

## [1.0.0]

This is the version in `package.json`. No v1.0.0 release tag or GitHub release exists yet, so these are
the candidate notes for the first public release.

### Added

- OpenCode agents can sit on the roster as Bots next to Hermes profiles, with the same
  Bot Chat. Only free models are offered, and a roster row is tagged with its runtime once
  more than one runtime answers (ADR 0016).
- Gate: an OpenCode 2.x server is detected and spoken to in its own dialect.

### Changed

- Chat rooms: a Bot's lamp colour keeps clear of the red, amber and mint status hues, so
  a room can no longer read as an error or a connection state.
- A Bot reply queued behind one that is still being spoken keeps its own voice options
  instead of borrowing the speaking reply's.
- Terminal: output full of control sequences is consumed without rescanning the plain
  lines before it, so a long Shell history stays responsive.
- A slow provider-catalogue read no longer shortens another request's own timeout.

### Fixed

- Home-screen widget: a push that carries only a work line or an approval count is kept
  instead of being merged away while another widget write is queued.
- Terminal JSON viewer: nested nodes with identical keys expand independently, and an
  empty string value is shown as an empty value rather than vanishing.
- Activity: a failed routine run says it failed instead of reading "completed"; the
  routine filter stops hiding rows once the list falls to three or fewer; single
  approve/deny is disabled while a batch decision is running.
- Voice: recovered speech is held until the merged composer draft is saved, so a failed
  save cannot lose it.
- Hands-free replies wait for punctuation before reading a decimal prefix aloud, instead
  of speaking the wrong number mid-sentence.
