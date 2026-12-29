# 0029 — The morning brief

2026-12-29. The first of the four pieces in "Reach". Built while Ethan was away
from the keyboard, so the choices below are proposals until he has used it.

## Decision

The Gate composes the brief from its own records. No model writes it, so it
costs no plan and says nothing the Gate has not seen.

It has three blocks:

- **Waiting for you:** approvals and questions still open, Hermes if it is not
  answering, and routines that missed their time.
- **Since 6 PM yesterday:** the results that came in, newest first, at most 20,
  with the full count.
- **Due today:** each routine whose next run is later today on the phone's
  clock.

`GET /v1/brief?tz=<IANA zone>` returns it at any time. The app shows it on its
own page, opened from Activity or from the morning notice.

The notice is off until chosen, per phone, with a time that starts at 7:00
(`PUT /v1/alerts/brief`, in Settings under Each morning). It is one notice of
counts, "3 ran overnight, 1 failed. 2 waiting for you. 4 due today.", and it
opens the page.

## When it is sent

- Once a day, at the chosen time on the phone's clock.
- A PC that was off can still send it for 4 hours. After that the day is
  skipped, so a morning brief never arrives at night.
- Chosen after today's time, the first one is tomorrow's.
- Quiet hours hold it; it goes when they end if that is within the 4 hours.
- A send that fails is tried again at the next check.
- A phone with push notifications off is sent nothing.

## Said only when known

A source the Gate cannot read is named on the page, and the block it feeds is
never shown as empty. The reply carries `partial.waiting` and `partial.today`
for that. The notice says results could not be read instead of saying nothing
ran.

## Why not a routine

The roadmap called it "one routine". A routine sends a prompt to a model: it
would spend a plan each morning, could report something that did not happen,
and would only run while that backend is up, which is one of the things the
brief has to report.

## Limits

- An approval that only Hermes holds, and the Gate has not been told of, is not
  listed.
- A Gate without the route offers no switch, and Activity shows no row.
- A routine that runs every hour appears once, at its next run.
