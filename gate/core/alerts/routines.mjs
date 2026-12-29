export const MISSED_AFTER_MS = 1_800_000;

export function routineKey(row) {
  return `backend:${row.backendId}:${row.scopeBotId ? row.scopeBotId + ':' : ''}${row.id}`;
}

export function runFailed(lastStatus) {
  return /^(?:error|errored|fail|failed|failure|blocked[_-]?config)$/i.test(String(lastStatus ?? '').trim());
}

/** Someone stopped it, which is neither a failure nor a finish. */
function runStopped(lastStatus) {
  return /^cancell?ed$/i.test(String(lastStatus ?? '').trim());
}

function time(value) {
  const at = typeof value === 'number' ? value : Date.parse(value ?? '');
  return Number.isFinite(at) ? at : null;
}

export function stepRoutines(saved, { rows, coverage, upSince, now }) {
  const next = { ...saved };
  const complete = new Set(coverage.filter((entry) => entry.status === 'complete').map((entry) => entry.id));
  for (const [key, previous] of Object.entries(saved)) {
    if (complete.has(previous.backendId)) delete next[key];
  }
  for (const row of rows) {
    const key = routineKey(row);
    const previous = saved[key];
    const nextRunAt = time(row.nextRunAt);
    const lastRunAt = time(row.lastRunAt);
    const failed = runFailed(row.lastStatus);
    const failure = failed ? previous?.failedAt ?? previous?.pausedFailureAt ?? lastRunAt : null;
    const schedule = JSON.stringify(row.schedule ?? row.scheduleDisplay ?? null);
    // Someone moved this routine, so its old time is no longer a promise.
    const moved = previous?.schedule !== undefined && previous.schedule !== schedule;
    let due = moved ? nextRunAt : previous?.due ?? nextRunAt;
    if (due === null || now < due || (lastRunAt !== null && lastRunAt >= due)) due = nextRunAt;
    // A missed promise during an outage cannot become a missed notice later.
    if (due !== null && upSince[row.backendId] > due && nextRunAt > due) due = nextRunAt;
    if (row.paused || (lastRunAt !== null && due !== null && lastRunAt >= due)) due = null;
    const newlyMissed = due !== null && now - due >= MISSED_AFTER_MS
      && upSince[row.backendId] != null && upSince[row.backendId] <= due && !row.running
      ? due : null;
    // Once missed, it stays missed through a restart or a sleep until it runs,
    // is paused or is moved.
    const before = moved || row.paused || row.running ? null : previous?.missedDue ?? null;
    const missedDue = newlyMissed ?? (before !== null && (lastRunAt === null || lastRunAt < before) ? before : null);
    next[key] = {
      name: row.name, botId: row.botId ?? null, backendId: row.backendId,
      schedule, nextRunAt, lastRunAt,
      ...(row.paused ? { paused: true } : {}),
      failedAt: row.paused ? null : failure,
      // The pause hides the trouble without making the same streak new.
      ...(row.paused && failure !== null ? { pausedFailureAt: failure } : {}),
      due, missedDue,
      finishedAt: previous && lastRunAt !== null && lastRunAt !== previous.lastRunAt && !failed && !runStopped(row.lastStatus)
        ? lastRunAt : previous?.finishedAt ?? null,
    };
  }
  return next;
}

export function dueBetween(saved, backendId, from, to) {
  return Object.values(saved).filter((row) => row.backendId === backendId
    && row.due !== null && row.due >= from && row.due <= to).length;
}
