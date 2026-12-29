/**
 * The morning brief, composed from the Gate's own records. No model writes it:
 * a source that cannot be read is named, never shown as empty. See
 * docs/adr/0029-morning-brief.md.
 */

/** Overnight starts at 6 PM yesterday, six hours before the phone's midnight. */
const EVENING_MIN = 6 * 60;
const MAX_RESULTS = 20;
/** A run this late is not yet "missed" (see the alert rules), so it is still due. */
const LATE_MS = 30 * 60_000;

function parts(at, timezone) {
  const options = {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  };
  try {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: timezone || undefined }).formatToParts(at);
  } catch {
    return new Intl.DateTimeFormat('en-US', options).formatToParts(at);
  }
}

/** The calendar day and the minutes past midnight on the phone's own clock. */
export function localParts(at, timezone) {
  const read = Object.fromEntries(parts(at, timezone).map((part) => [part.type, part.value]));
  return {
    date: `${read.year}-${read.month}-${read.day}`,
    minutes: (Number(read.hour) % 24) * 60 + Number(read.minute),
  };
}

function millis(value) {
  const at = typeof value === 'number' ? value : Date.parse(value ?? '');
  return Number.isFinite(at) ? at : null;
}

const trouble = (row) => row.end === 'failed' || row.says === 'could-not';

function overnightFrom(results, since) {
  const rows = (results?.results ?? [])
    .filter((row) => (millis(row.endedAt) ?? millis(row.startedAt) ?? 0) >= since)
    .sort((a, b) => b.startedAt - a.startedAt);
  return {
    results: rows.slice(0, MAX_RESULTS).map(({ tries: _tries, ...row }) => row),
    total: rows.length,
    failed: rows.filter(trouble).length,
    unreadable: !results || results.unreadable > 0,
  };
}

function waitingFrom({ approvals, questions, hermes, routines }) {
  const waiting = [];
  for (const approval of approvals ?? []) {
    waiting.push({
      kind: 'approval',
      id: approval.approvalId,
      title: approval.summary || (approval.operation ? `An agent wants to ${approval.operation}` : 'An approval'),
      ...(approval.botId ? { botId: approval.botId } : {}),
    });
  }
  for (const question of questions ?? []) {
    waiting.push({
      kind: 'question',
      id: question.questionId,
      title: question.title || 'An agent is asking',
      ...(question.botId ? { botId: question.botId } : {}),
      ...(question.sessionId ? { sessionId: question.sessionId } : {}),
    });
  }
  for (const entry of hermes ?? []) {
    if (!entry.down) continue;
    waiting.push({
      kind: 'hermes', id: entry.id, title: `${entry.label || 'Hermes'} is not answering`,
      ...(entry.since != null ? { since: entry.since } : {}),
    });
  }
  for (const [key, routine] of Object.entries(routines ?? {})) {
    if (routine.paused || routine.missedDue == null) continue;
    waiting.push({ kind: 'missed', routine: key, title: routine.name || 'A routine', due: routine.missedDue });
  }
  return waiting;
}

function todayFrom({ routines, automations, now, timezone }) {
  const day = localParts(now, timezone).date;
  const rows = [
    ...Object.entries(routines ?? {})
      .filter(([, routine]) => routine.missedDue == null)
      .map(([key, routine]) => ({ routine: key, ...routine })),
    ...(automations ?? []).map((routine) => ({ ...routine, routine: `gate:${routine.id}` })),
  ];
  return rows
    .flatMap((routine) => {
      const at = millis(routine.nextRunAt);
      if (routine.paused || at === null || at < now - LATE_MS || localParts(at, timezone).date !== day) return [];
      return [{ routine: routine.routine, name: routine.name || 'A routine', at, ...(routine.botId ? { botId: routine.botId } : {}) }];
    })
    .sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
}

/**
 * `results`, `approvals`, `questions`, `routines` and `automations` are null
 * when their read failed. `routines` is the alert service's own snapshot.
 */
export function buildBrief({ now, timezone, results, approvals, questions, hermes, routines, automations }) {
  const since = now - (localParts(now, timezone).minutes + EVENING_MIN) * 60_000;
  const overnight = overnightFrom(results, since);
  const notes = [];
  if (overnight.unreadable) notes.push('Results on this PC couldn’t be read.');
  if (!approvals) notes.push('Approvals couldn’t be read.');
  if (!questions) notes.push('Questions couldn’t be read.');
  if (!routines || !automations) notes.push('Today’s routines couldn’t all be read.');
  if ((hermes ?? []).some((entry) => entry.down)) notes.push('Hermes is not answering, so its times are from before it stopped.');
  return {
    at: now,
    since: since - (since % 60_000),
    waiting: waitingFrom({ approvals, questions, hermes, routines }),
    overnight,
    today: todayFrom({ routines, automations, now, timezone }),
    // A block with a source missing is not known to be empty.
    partial: { waiting: !approvals || !questions || !routines, today: !routines || !automations },
    notes,
  };
}

/** The one notice: counts only, with what is empty left out. */
export function briefWords(brief) {
  const { total, failed, unreadable } = brief.overnight;
  const said = [unreadable ? 'Results couldn’t be read'
    : total === 0 ? 'Nothing ran overnight'
      : `${total} ran overnight${failed ? `, ${failed} failed` : ''}`];
  if (brief.waiting.length) said.push(`${brief.waiting.length} waiting for you`);
  if (brief.today.length) said.push(`${brief.today.length} due today`);
  return { title: 'Morning brief', text: `${said.join('. ')}.` };
}

/**
 * The Gate's own records, gathered for one brief. A source that throws is
 * passed on as null, so the brief names it instead of calling it empty.
 */
export function createBriefComposer({ results, approvals, questions, automationStore }) {
  const read = async (source) => {
    try { return await source(); } catch { return null; }
  };
  return async ({ phoneId, ...given }) => {
    const [answered, pending, asking, automations] = await Promise.all([
      read(() => results.list({ limit: 200 })),
      read(() => approvals.list({ deviceId: phoneId })),
      read(() => questions.list()),
      read(() => automationStore.list()),
    ]);
    return buildBrief({ ...given, results: answered, approvals: pending, questions: asking, automations });
  };
}
