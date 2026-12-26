# 0022 — Alerts from the Gate

2026-12-26.

## Decision

The Gate watches Hermes and the routines, and tells the phone when something stops, fails or never starts. The app cannot do it, because Android delays background work. Hermes cannot do it, because it cannot report its own end.

## Up or down

Every minute the Gate asks Hermes' health address, with a check that never starts anything. Five minutes without an answer is "stopped". A gap of more than three minutes between checks means the PC slept or the Gate was off, so the five minutes begin again. "Hermes is back" is sent only after "stopped" was.

Only Hermes is watched this way. The other agents start when they are needed, so not running means nothing for them.

## Routines

Every five minutes the Gate reads the routine lists it already serves to the app and compares them with what it saved. It asks Hermes only while Hermes is up.

- **Failed:** the last run failed and the one before it did not. A routine that keeps failing is told once.
- **Missed:** 30 minutes past its time, with Hermes up for all of them. A time that passed while Hermes was down belongs to the "stopped" and "back" notices. Once missed, it stays missed until the routine runs, is paused or is moved.
- **Finished:** only for a routine the phone chose. A run someone stopped is neither finished nor failed.

The first sight of a routine is a baseline and sends nothing. The failed and missed rules match `src/lib/routines/routine-list.ts`; one table of cases tests both.

## Telling a phone

What was told is saved for each phone, so a Gate restart repeats nothing. Quiet hours hold a notice; when they end, one notice says what is still wrong. It counts routines, not runs, and names trouble before finishes. The Bot filter covers routines and not Hermes itself. More than two failures in one check become one notice. With message text off, only the title is sent.

## Starting Hermes again

Off until someone turns it on, because Hermes then runs its routines and those use a plan. It is one setting for the PC and needs `routines:manage`. After two minutes down the Gate tries up to three times in an hour, then says "Hermes won't start". It cannot tell a crash from a stop on purpose, and the switch says so.

## What it keeps and serves

State is one file, `alerts/state.json` in the Gate's home. The app uses `/v1/alerts` for its choices, `/v1/alerts/now` for what is down, and `/v1/alerts/start` to start Hermes. A Gate without these routes leaves every page as it was.

## Limits

If the PC is off, asleep or offline, nothing can be sent. The Notifications page says that.
