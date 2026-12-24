# 0019 — A real terminal in the Shell tab

Supersedes the "deliberately not a PTY" note in `gate/core/cli-environments/terminal.mjs` for clients that ask for one. Line mode stays, unchanged, for older apps and for a Gate without the packages below.

## Decision

The Shell tab opens a real pseudo-terminal on the PC when it can, so full-screen programs (vim, htop, less, an agent's own TUI) work from the phone. The Gate runs both the PTY and the terminal emulator, and sends the phone the visible screen as rows of styled text. The phone sends raw keystrokes and its size. The phone never parses escape sequences: its renderer stays a list of lines, which is what it already drew, and the work happens where the bytes are.

## Shape

- **Optional packages.** `@lydell/node-pty` (node-pty with prebuilt binaries, so no C++ toolchain on the PC; ConPTY on Windows) and `@xterm/headless` (xterm.js's emulator with no DOM) are `optionalDependencies` of the Gate. If either is missing, `loadPtyRuntime()` returns null and the stream opens in line mode, saying `mode: 'line', reason: 'pty_unavailable'`. The Gate still runs with no dependencies installed.
- **Protocol.** `GET /v1/terminal/stream?mode=pty&cols=&rows=` answers `session {sid, mode:'pty', cols, rows}`, then `screen` frames: `{ full?, cols, rows, cursor, lines: [{ y, runs }], alt }`. A run is `{ t, fg?, bg?, b?, d?, i?, u?, s?, inv? }`; colours are a palette index or `#rrggbb`. Only changed rows are sent, at most about 30 frames a second; a resize is followed by a full frame. `POST /v1/terminal/input` is unchanged (raw bytes now), `POST /v1/terminal/resize {sid, cols, rows}` and `GET /v1/terminal/history?sid=` (rows that scrolled off, up to 2,000) are new. Both check that the caller opened the session, as input does.
- **Limits.** 10 to 400 columns, 4 to 200 rows, 8 sessions. Line shells and older clients end with their streams. [ADR 0021](0021-commands-and-waiting-shells.md) describes how a phone can return to a waiting PTY.
- **The app.** The Shell tab asks for `mode=pty`. On `pty` it draws the screen cell for cell in the monospace face with a block cursor, takes the phone keyboard through a hidden field, and adds a key bar (Esc, Ctrl as a sticky modifier, Tab, arrows, Page Up/Down, and a few symbols). It sends the size its view can show. Keystrokes typed while one send is in flight go out together in the next, so fast typing keeps its order and never fills the input queue. On `line` it shows today's line view.
- **Shell.** PowerShell on Windows, the login shell elsewhere; `VERSUTUS_SHELL` overrides.

## Not yet

- Selecting text on the screen; Copy takes the whole visible screen.
- Mouse reporting for programs that ask for it.
- `@lydell/node-pty` is a pre-release (1.2.0 beta) of a widely used fork; if it misbehaves on a platform, removing it returns that PC to line mode.

## Rejected

- **Emulating on the phone** (xterm.js in a WebView, or a JS emulator in the app): a WebView is a new native dependency and a second rendering path; a JS emulator in Hermes would parse every byte on the phone's CPU and battery.
- **Sending raw bytes and letting the line view strip escapes:** that is today's line mode, and it is what makes full-screen programs unusable.
- **Making node-pty a hard dependency:** a PC without a matching prebuilt binary would lose the Gate, not just the terminal.
