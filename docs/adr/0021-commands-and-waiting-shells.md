# 0021 — Commands and waiting shells

2026-12-23. Updates the stream lifetime in [ADR 0019](0019-real-terminal.md).

## Decision

The Gate owns the process. A phone that loses its connection can return to its shell and check the actual outcome of a button press. Both operations require `terminal:use`. Device credentials determine which sessions, folders and results the caller can see.

## Interactive shells

With `terminalSessions` advertised, the app requests a PTY with `wait=1`. After a stream disconnects, the Gate retains that PTY and its screen for 30 minutes. The phone discovers its sessions at `/v1/terminal/sessions` and reattaches by `sid`. Waiting sessions count toward the eight-session limit. End shell closes the session explicitly. After expiry the user chooses when to start another shell.

Opening Tools only previews the shell. A command can become a button when the typed keys match the visible prompt echo. Hidden input, ambiguous edits and alternate-screen programs are excluded.

## Buttons

The phone writes a new run ID before dispatch. If the write fails, dispatch stops. After a lost reply the phone reads that ID. Repeating the same ID cannot start a second command. A command runs in a separate shell in a selected workspace root or a device folder. Adding a folder under `/v1/folders` leaves Bot permissions unchanged.

`/v1/commands/runs` holds up to four concurrent commands across the Gate, with an hour limit. Only exit code zero earns Done. Reading output uses byte offsets into a bounded 256 KiB buffer; the `dropped` flag tells the phone when the start is missing. The phone's result sheet renders only the latest 400 lines and 32,000 characters, says when it has clipped the view, and still keeps the latest 256 KiB for polling. The Gate retains metadata for the last 50 runs per device and remembers retired IDs to reject retries. Command text and output stay out of the history file and completion notices. After a Gate restart output is unavailable, and previously running commands have an unknown outcome.

On Windows the Gate tracks process IDs and creation times so it can stop a child that still holds an output pipe after PowerShell exits. It checks for survivors after termination. Polling stops once the root has exited and no tracked descendant remains; Stop takes fresh snapshots directly. If the check fails the result is unknown: verify the command on the PC before running it again. A process that detaches between snapshots and closes the pipes can escape tracking.

## Bot conversations

Bot buttons, Council and workflow steps use named Gate turns. Each Bot gets its own conversation. A workflow snapshots its steps and saves the next turn ID before sending. The phone passes the previous answer on when it returns to the foreground. A handoff more than an hour after the answer, or one with no reliable end time, needs Continue. Council shares answers only when the user requests a summary.

The phone keeps workflow definitions, previous answers, button settings and recent file paths under the Gate profile and credential. The first credential to open a profile with older workflows takes ownership of those definitions. A new credential starts with its own history.

Pairing the same phone again is the exception. The pairing saves a new key on the same saved gateway, so the phone copies that gateway's button and workflow definitions to the new scope before connecting. The person made them, and re-pairing is how a revoked phone recovers, not a change of user. Results, runs, last lines and Council do not come along, nothing already under the new scope is overwritten, and unreadable data is left where it is. Another saved gateway, or a key typed by hand, keeps its own history.
