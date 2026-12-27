# Gate

The Gate runs on the PC. The [project README](../README.md) explains setup,
pairing and the available backends.

## Routine results

The authenticated `GET /v1/results` endpoint returns `{ results, more,
unreadable }`, with the newest runs first. It accepts `limit` from 1 to 200
(default 60), a millisecond `before` cutoff, an optional `beforeId` tie-breaker
when runs started at the same millisecond, and a `routine` key.

`PUT /v1/results/ask` requires `routines:manage` for paired devices. Its body is
`{ routines: string[], on: boolean }`. The reply lists the routines changed and
individual refusals.

The results index lives in `results/index.json` beneath the Gate home. It retains
30 days and at most 500 rows. Hermes history is read only while Hermes is
answering. Gate workflow and scheduler history comes from the Gate's own stores.
For the headline and failure rules, see [ADR 0024](../docs/adr/0024-useful-results.md).
