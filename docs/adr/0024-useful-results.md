# 0024 — Useful results

2026-12-27.

## Decision

The Gate keeps a short result list across its own workflows, its other scheduled
routines and Hermes homes. A completed run has a headline taken from its last
answer, or a description of the failure the host recorded. The phone shows the
results by local calendar day, with repeated failures grouped together.

## How the Gate reads it

The existing routine listing supplies each Hermes job's latest execution record.
The results service groups jobs by the backend and home that keep them. It reads a
home when a record changes, on first sight, or to finish a pending read. These
reads use `getIfAnswering` and require no extra model call.

On first sight it considers the previous seven days. It keeps up to 30 days or
500 rows in `results/index.json`, with atomic writes. Session titles or legacy
cron session IDs establish ownership, and both run times must agree within five
seconds to associate a record and its chat. Ambiguity leaves the record without
a transcript link. Older titled chats can still contribute rows. A damaged index
is left in place and reported as unreadable.

Each qualifying home read requests up to 20 cron sessions and the last 40
messages of each run it needs to read, no more than three runs per home per pass.
A failed message read can be attempted three times. Read state is durable across
restarts, including a successful read that yielded no useful headline.

## What a result says

The execution record and known host failure notices establish whether a run
failed. The run's own `Could not do it:` declaration is shown separately. A silent
run is a valid result. Failure reasons use fixed plain-language descriptions and
redact sensitive text before keeping at most 300 characters of the host's reason.
The headline reader limits its result to 160 characters.

Every Gate workflow asks its last step to start with a headline by default. A
switch changes that instruction. Existing Hermes prompts gain the same fixed
paragraph when the user asks. Turning it off removes that paragraph from the
current prompt, preserving surrounding text.

## Limits

- Hermes serves only the newest execution record for each job. An earlier failure
  with no surviving chat may be missing after a long Gate outage.
- Old failures are described from the evidence still available in their chats.
- Missed times remain on the routine page and do not enter Results.
- The phone can show the previous list when the connected Gate predates the
  results endpoint.

The device check is open. An installation and a Gate restart are required before
checking the real phone and routines.
