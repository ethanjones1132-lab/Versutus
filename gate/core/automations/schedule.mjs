import { nextCronRun } from '../scheduler/cron.mjs';

const TICK_MS = 15_000;
const MAX_CONCURRENT = 3;
// Same unfinished statuses the store refuses to prune. A paused result is still
// in progress: the routine must not start a second one beside it.
const OPEN_STATUS = new Set(['running', 'pausing', 'paused', 'stopping']);

function isOpenStatus(status) {
  return typeof status !== 'string' || OPEN_STATUS.has(status);
}

/**
 * Fires due routines. `startRun` settles when that run releases its slot.
 * `now` is epoch milliseconds. One slow run does not hold the others up,
 * and several missed times become one catch-up.
 */
export function createAutomationSchedule({
  store,
  startRun,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  tickMs = TICK_MS,
  maxConcurrent = MAX_CONCURRENT,
} = {}) {
  if (!store) throw new Error('Automation schedule requires a store');
  if (typeof startRun !== 'function') throw new Error('Automation schedule requires a startRun function');

  const waiting = [];
  const inflight = new Map();
  let timer = null;
  let stopped = false;
  let deciding = Promise.resolve();
  let pumping = Promise.resolve();

  function isDue(routine) {
    if (!routine || routine.paused || routine.when?.kind !== 'cron') return false;
    const due = Date.parse(routine.nextRunAt ?? '');
    return Number.isFinite(due) && due <= now();
  }

  function isLate(routine) {
    const dueAt = Date.parse(routine.nextRunAt ?? '');
    if (!Number.isFinite(dueAt) || routine.when?.kind !== 'cron') return false;
    try {
      return nextCronRun(routine.when.cron, new Date(dueAt)).getTime() <= now();
    } catch {
      return false;
    }
  }

  function queued(id) {
    return inflight.has(id) || waiting.some((item) => item.routine.id === id);
  }

  async function occupied() {
    const runs = await store.listRuns();
    let count = 0;
    for (const run of runs) {
      if (!isOpenStatus(run.status)) continue;
      if (run.routineId && inflight.has(run.routineId)) continue;
      count += 1;
    }
    return count;
  }

  async function claimAndStart(item) {
    try {
      await store.advance(item.routine.id);
      const snapshot = structuredClone(item.routine);
      const late = isLate(snapshot);
      const pending = Promise.resolve()
        .then(() => startRun(snapshot, { late }))
        .catch(() => {})
        .finally(() => {
          inflight.delete(item.routine.id);
          if (!stopped) void pump();
        });
      inflight.set(item.routine.id, pending);
    } catch (error) {
      inflight.delete(item.routine.id);
      throw error;
    }
  }

  async function fill() {
    if (stopped) return;
    const extra = await occupied();
    const batch = [];
    while (!stopped && waiting.length > 0 && inflight.size + extra < maxConcurrent) {
      const item = waiting.shift();
      inflight.set(item.routine.id, Promise.resolve());
      batch.push(claimAndStart(item));
    }
    await Promise.all(batch);
  }

  function pump() {
    const run = pumping.then(fill);
    pumping = run.then(() => {}, () => {});
    return run;
  }

  async function decide() {
    if (stopped) return;
    const due = (await store.list())
      .filter(isDue)
      .sort((a, b) => Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt) || String(a.id).localeCompare(String(b.id)));
    for (const routine of due) {
      if (stopped || queued(routine.id)) continue;
      if (await store.openRun(routine.id)) {
        await store.advance(routine.id);
        continue;
      }
      waiting.push({ routine: structuredClone(routine) });
    }
    await pump();
  }

  function tick() {
    const run = deciding.then(decide);
    deciding = run.then(() => {}, () => {});
    return run;
  }

  function arm() {
    if (stopped) return;
    timer = setTimer(() => {
      tick().catch(() => {}).finally(arm);
    }, tickMs);
    timer?.unref?.();
  }

  async function start() {
    if (timer) return;
    stopped = false;
    await tick();
    if (!stopped) arm();
  }

  function stop() {
    stopped = true;
    waiting.length = 0;
    if (timer) clearTimer(timer);
    timer = null;
  }

  return { start, stop, tick };
}
