import { randomUUID } from 'node:crypto';
import { withAsk } from '../results/ask.mjs';
import { readAnswer } from '../results/headline.mjs';

const COULD_NOT_STOP = 'Couldn\u2019t stop it. Try again.';
const ACTIVE = new Set(['running', 'pausing', 'stopping']);
const OPEN = new Set(['running', 'pausing', 'paused', 'stopping']);
const TERMINAL = new Set(['done', 'failed', 'stopped', 'interrupted']);
const RETRYABLE = new Set(['failed', 'interrupted', 'stopped']);
const DEFAULT_STEP_MS = 10 * 60 * 1000;
const STOP_GRACE_MS = 5_000;
const GATE = Symbol('gate');

/**
 * Runs a routine one step at a time on this PC.
 *
 * The turn id is written before `turns.start`. A stop stays "stopping" until
 * the turn is known to have ended. The failure sentence waits 5 seconds, so a
 * cancel that has not landed yet is not reported as a refusal. A restart
 * marks every unfinished result except a paused one as Interrupted and does
 * not send it again. Each run has its own queue, so one chat that is slow to
 * open does not hold up another.
 */
export function createAutomationRunner({
  store,
  turns,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  notify = async () => {},
  stepTimeoutMs = DEFAULT_STEP_MS,
  // How long a step may stay unanswered while waiting on the operator. The
  // Gate sets this to the routine's own step limit; an unanswered approval then
  // ends with "It was waiting for your answer" instead of hanging forever.
  waitingLimitMs = null,
  checkMs = 1000,
  newId = () => randomUUID(),
} = {}) {
  if (!store) throw new Error('Automation runner requires a store');
  if (!turns) throw new Error('Automation runner requires turns');

  const clocks = new Map();
  const endings = new Map();
  const grace = new Map();
  const slots = new Map();
  const lanes = new Map();
  const checking = new Set();
  let timer = null;
  let stopped = false;

  function lane(key, work) {
    const previous = lanes.get(key) ?? Promise.resolve();
    const run = previous.then(work, work);
    let settled;
    settled = run.then(() => {
      if (lanes.get(key) === settled) lanes.delete(key);
    }, () => {
      if (lanes.get(key) === settled) lanes.delete(key);
    });
    lanes.set(key, settled);
    return run;
  }

  function fail(message, status = 400) {
    const error = new Error(message);
    error.status = status;
    return error;
  }

  function iso(at = now()) {
    return new Date(at).toISOString();
  }

  function promptsNeedInput(steps) {
    return Array.isArray(steps) && steps.some((step) => (
      typeof step?.prompt === 'string' && step.prompt.includes('{{input}}')
    ));
  }

  function stepText(prompt, input, previous, ask = false) {
    const value = typeof input === 'string' ? input.trim() : '';
    const text = value ? String(prompt).split('{{input}}').join(value) : String(prompt);
    const asked = previous === undefined ? text : `${text}\n\nThe step before this one answered:\n${previous}`;
    return ask ? withAsk(asked) : asked;
  }

  function firstLine(value) {
    const text = typeof value === 'string' ? value : '';
    const line = text.split(/\r?\n/).find((item) => item.trim()) ?? '';
    return line.trim();
  }

  function deferred() {
    let resolve = () => {};
    const promise = new Promise((done) => {
      resolve = done;
    });
    return { promise, resolve, done: false };
  }

  function clearWatch(runId) {
    clocks.delete(runId);
    endings.delete(runId);
    grace.delete(runId);
  }

  function release(run) {
    if (TERMINAL.has(run.status)) clearWatch(run.id);
    const slot = slots.get(run.id);
    // A paused result keeps its place in line for no one.
    if (!slot || slot.done || !(TERMINAL.has(run.status) || run.status === 'paused')) return;
    slot.done = true;
    slots.delete(run.id);
    slot.resolve(run);
  }

  function armClock(runId) {
    clocks.set(runId, { activeMs: 0, since: now(), waiting: false, waitingSince: null, waitingTotal: 0 });
  }

  function noteTime(runId, waiting) {
    let clock = clocks.get(runId);
    if (!clock) {
      clock = { activeMs: 0, since: now(), waiting: false, waitingSince: null, waitingTotal: 0 };
      clocks.set(runId, clock);
    }
    if (waiting && !clock.waiting) {
      clock.activeMs += Math.max(0, now() - clock.since);
      clock.waiting = true;
      clock.waitingSince = now();
    } else if (!waiting && clock.waiting) {
      clock.waitingTotal += Math.max(0, now() - (clock.waitingSince ?? now()));
      clock.waitingSince = null;
      clock.since = now();
      clock.waiting = false;
    }
    return clock.waiting ? clock.activeMs : clock.activeMs + Math.max(0, now() - clock.since);
  }

  function waitingSpent(runId) {
    const clock = clocks.get(runId);
    if (!clock) return 0;
    return clock.waitingTotal + (clock.waiting ? Math.max(0, now() - (clock.waitingSince ?? now())) : 0);
  }

  function copyStep(step) {
    const next = { id: step.id, prompt: step.prompt, status: 'waiting' };
    if (step.botId) next.botId = step.botId;
    if (step.backendId) next.backendId = step.backendId;
    return next;
  }

  function armStep(run) {
    clearWatch(run.id);
    const step = run.steps[run.at];
    step.status = 'running';
    step.turnId = newId();
    step.startedAt = iso();
    delete step.text;
    delete step.error;
    delete step.endedAt;
    delete step.sessionId;
  }

  async function notifyRun(run) {
    if (run.notified || !TERMINAL.has(run.status)) return;
    let tell = false;
    if (run.routineId) {
      const routine = await store.get(run.routineId);
      tell = routine?.notify !== false;
    }
    const bad = run.status === 'failed' || run.status === 'interrupted';
    if (!bad && !tell) return;
    const answered = [...run.steps].reverse().find((step) => typeof step.text === 'string' && step.text.trim());
    const first = firstLine(run.status === 'done' ? (answered?.text ?? run.error ?? '') : (run.error ?? answered?.text ?? ''));
    const said = run.status === 'done' && answered ? readAnswer(answered.text) : null;
    const text = said?.kind === 'asked' && !said.couldNot ? said.text : first;
    run.notified = true;
    await store.saveRun(run);
    try {
      await notify({
        trigger: 'automation',
        runId: run.id,
        name: run.name,
        text,
        state: run.status,
        endedAt: run.endedAt,
      });
    } catch {
      // A missed notice must not change the result.
    }
  }

  async function finish(run) {
    await store.saveRun(run);
    await notifyRun(run);
    release(run);
    return store.getRun(run.id);
  }

  async function kick(run) {
    const step = run.steps[run.at];
    const previous = run.at === 0 ? undefined : run.steps[run.at - 1].text;
    const last = run.at === run.steps.length - 1;
    armClock(run.id);
    try {
      const started = await turns.start({
        ...(step.botId ? { botId: step.botId } : {}),
        ...(step.backendId ? { backendId: step.backendId } : {}),
        title: `${run.name} \u00b7 Step ${run.at + 1}`,
        text: stepText(step.prompt, run.input, previous, last && run.headline !== false),
        turnId: step.turnId,
      });
      if (started?.sessionId) step.sessionId = started.sessionId;
      try {
        await store.saveRun(run);
      } catch {
        // The turn id is already on disk. The session id can arrive on the next read.
      }
    } catch (error) {
      step.status = 'failed';
      step.error = error?.message || 'Could not start';
      step.endedAt = iso();
      run.status = 'failed';
      run.error = `Step ${run.at + 1}: ${step.error}`;
      run.endedAt = step.endedAt;
      await finish(run);
    }
    return store.getRun(run.id);
  }

  async function beginUnlocked(routine, { input, late, scheduled } = {}) {
    if (promptsNeedInput(routine.steps) && !String(input ?? '').trim()) {
      if (scheduled) return null;
      throw fail('Enter what this routine should use.');
    }
    if (routine.id) {
      const open = await store.openRun(routine.id);
      if (open) {
        const error = fail('This routine is already running.', 409);
        error.runId = open.id;
        throw error;
      }
    }
    const supplied = typeof input === 'string' ? input.trim() : '';
    const run = {
      id: newId(),
      routineId: routine.id ?? null,
      name: routine.name,
      headline: routine.headline !== false,
      status: 'running',
      startedAt: iso(),
      endedAt: null,
      at: 0,
      steps: routine.steps.map(copyStep),
    };
    if (late === true) run.late = true;
    if (supplied) run.input = supplied;
    armStep(run);
    slots.set(run.id, deferred());
    await store.saveRun(run);
    return store.getRun(run.id);
  }

  async function loadRun(id) {
    const run = await store.getRun(id);
    if (!run) throw fail('That result is not on this PC.', 404);
    return run;
  }

  function applyAnswer(step, answer) {
    if (typeof answer?.text === 'string' && answer.text) step.text = answer.text;
    if (answer?.sessionId) step.sessionId = answer.sessionId;
  }

  async function markStopped(run, answer) {
    const step = run.steps[run.at];
    applyAnswer(step, answer);
    step.status = 'stopped';
    step.endedAt = iso();
    run.status = 'stopped';
    run.error = `Stopped at step ${run.at + 1}.`;
    run.endedAt = step.endedAt;
    return finish(run);
  }

  async function markFailed(run, message, answer) {
    const step = run.steps[run.at];
    applyAnswer(step, answer);
    step.status = 'failed';
    step.error = message;
    step.endedAt = iso();
    run.status = 'failed';
    run.error = message;
    run.endedAt = step.endedAt;
    return finish(run);
  }

  async function markInterrupted(run) {
    const step = run.steps[run.at];
    if (step && step.status !== 'done') {
      step.status = 'stopped';
      step.endedAt = iso();
      step.error = 'Interrupted';
    }
    run.status = 'interrupted';
    run.error = 'Interrupted';
    run.endedAt = iso();
    return finish(run);
  }

  function tooLong(run, waiting = false) {
    return waiting ? 'It was waiting for your answer.' : `Step ${run.at + 1} took longer than 10 minutes.`;
  }

  function turnSettled(answer) {
    return Boolean(answer) && answer.state !== 'running' && answer.state !== 'gone';
  }

  async function readTurn(turnId) {
    try {
      return await turns.read(turnId);
    } catch {
      return null;
    }
  }

  async function cancelToward(run, reason, { again = false } = {}) {
    endings.set(run.id, reason);
    const step = run.steps[run.at];
    if (!step?.turnId) {
      if (reason === 'stop') return markStopped(run, null);
      return markFailed(run, tooLong(run, reason === 'waiting'), null);
    }
    try {
      await turns.cancel(step.turnId);
    } catch {
      grace.delete(run.id);
      run.error = COULD_NOT_STOP;
      await store.saveRun(run);
      return store.getRun(run.id);
    }
    const pending = grace.get(run.id);
    if (again || !pending || pending.reason !== reason) {
      grace.set(run.id, { reason, since: now() });
      if (run.error === COULD_NOT_STOP) delete run.error;
    }
    const answer = await readTurn(step.turnId);
    if (answer?.state === 'gone' || turnSettled(answer)) {
      grace.delete(run.id);
      endings.delete(run.id);
      if (reason === 'stop') return markStopped(run, answer);
      return markFailed(run, tooLong(run, reason === 'waiting'), answer);
    }
    const since = grace.get(run.id)?.since ?? now();
    if (now() - since >= STOP_GRACE_MS) {
      run.error = COULD_NOT_STOP;
    }
    await store.saveRun(run);
    return store.getRun(run.id);
  }

  async function advance(run, answer) {
    const step = run.steps[run.at];
    step.status = 'done';
    step.text = answer.text;
    step.endedAt = iso();
    if (answer.sessionId) step.sessionId = answer.sessionId;
    delete run.error;
    if (run.at < run.steps.length - 1 && run.status !== 'pausing') {
      run.at += 1;
      run.status = 'running';
      armStep(run);
      await store.saveRun(run);
      await kick(run);
      return store.getRun(run.id);
    }
    if (run.at < run.steps.length - 1) {
      run.status = 'paused';
      await store.saveRun(run);
      release(run);
      return store.getRun(run.id);
    }
    run.status = 'done';
    run.endedAt = iso();
    return finish(run);
  }

  async function checkOne(run) {
    if (!ACTIVE.has(run.status)) return;
    const step = run.steps[run.at];
    if (!step?.turnId) return;
    let answer = null;
    try {
      answer = await turns.read(step.turnId);
    } catch {
      return;
    }
    if (run.status === 'stopping') {
      if (answer?.state === 'gone' || turnSettled(answer)) {
        await markStopped(run, answer);
        return;
      }
      const pending = grace.get(run.id);
      if (!pending) {
        if (run.error === COULD_NOT_STOP) return;
        grace.set(run.id, { reason: 'stop', since: now() });
        return;
      }
      if (now() - pending.since >= STOP_GRACE_MS && run.error !== COULD_NOT_STOP) {
        run.error = COULD_NOT_STOP;
        await store.saveRun(run);
      }
      return;
    }
    if (answer?.state === 'gone' && (run.status === 'running' || run.status === 'pausing')) {
      const spent = noteTime(run.id, false);
      if (endings.get(run.id) === 'timeout' || spent >= stepTimeoutMs) {
        await markFailed(run, tooLong(run, clocks.get(run.id)?.waiting === true), answer);
        return;
      }
    }
    if (endings.get(run.id) === 'timeout' || endings.get(run.id) === 'waiting') {
      const wasWaiting = endings.get(run.id) === 'waiting' || clocks.get(run.id)?.waiting === true;
      if (answer?.state === 'gone' || turnSettled(answer)) {
        await markFailed(run, tooLong(run, wasWaiting), answer);
        return;
      }
      await cancelToward(run, endings.get(run.id));
      return;
    }
    if (!answer || answer.state === 'gone') {
      await markInterrupted(run);
      return;
    }
    if (answer.state === 'running') {
      let dirty = false;
      if (typeof answer.text === 'string' && answer.text !== step.text) {
        step.text = answer.text;
        dirty = true;
      }
      if (answer.sessionId && answer.sessionId !== step.sessionId) {
        step.sessionId = answer.sessionId;
        dirty = true;
      }
      const waiting = answer.waiting === true;
      const shown = waiting ? 'waiting' : 'running';
      if (step.status !== shown) {
        step.status = shown;
        dirty = true;
      }
      const spent = noteTime(run.id, waiting);
      if (dirty) await store.saveRun(run);
      if (run.status === 'running' || run.status === 'pausing') {
        if (waiting && waitingLimitMs != null && waitingSpent(run.id) >= waitingLimitMs) {
          await cancelToward(run, 'waiting');
        } else if (!waiting && spent >= stepTimeoutMs) {
          await cancelToward(run, 'timeout');
        }
      }
      return;
    }
    if (answer.state === 'failed' || answer.cancelled) {
      await markFailed(run, `Step ${run.at + 1}: ${answer.error || 'Failed'}`, answer);
      return;
    }
    if (!answer.text?.trim()) {
      await markFailed(run, `Step ${run.at + 1} gave no answer`, answer);
      return;
    }
    await advance(run, answer);
  }

  async function checkAll() {
    const runs = await store.listRuns({ open: true });
    const jobs = [];
    for (const run of runs) {
      if (!ACTIVE.has(run.status) || checking.has(run.id)) continue;
      checking.add(run.id);
      jobs.push(lane(run.id, async () => {
        try {
          const fresh = await store.getRun(run.id);
          if (fresh && ACTIVE.has(fresh.status)) await checkOne(fresh);
        } finally {
          checking.delete(run.id);
        }
      }));
    }
    await Promise.all(jobs);
  }

  async function recoverUnlocked() {
    const runs = await store.listRuns({ open: true });
    for (const run of runs) {
      if (run.status === 'paused' || !OPEN.has(run.status)) continue;
      await markInterrupted(run);
    }
  }

  async function runUnlocked(id, options = {}) {
    const routine = await store.get(id);
    if (!routine) throw fail('That routine is not on this PC.', 404);
    return beginUnlocked(routine, options);
  }

  async function pauseUnlocked(id) {
    const run = await loadRun(id);
    if (run.status === 'paused' || run.status === 'pausing' || !OPEN.has(run.status)) return run;
    run.status = 'pausing';
    await store.saveRun(run);
    return store.getRun(id);
  }

  function alreadyRunning(open) {
    const error = fail('This routine is already running.', 409);
    error.runId = open.id;
    return error;
  }

  async function otherOpen(run) {
    if (!run.routineId) return null;
    const rows = await store.listRuns({ routineId: run.routineId });
    return rows.find((item) => item.id !== run.id && OPEN.has(item.status)) ?? null;
  }

  async function resumeUnlocked(id) {
    const run = await loadRun(id);
    if (run.status !== 'paused') return { run };
    const other = await otherOpen(run);
    if (other) throw alreadyRunning(other);
    if (run.at >= run.steps.length - 1 && run.steps[run.at]?.status === 'done') {
      run.status = 'done';
      run.endedAt = iso();
      return { run: await finish(run) };
    }
    run.at += 1;
    run.status = 'running';
    delete run.error;
    armStep(run);
    await store.saveRun(run);
    return { run, start: true };
  }

  async function stopUnlocked(id) {
    const run = await loadRun(id);
    if (!OPEN.has(run.status)) return run;
    if (run.status === 'paused') {
      const step = run.steps[run.at];
      if (step && step.status !== 'done') {
        step.status = 'stopped';
        step.endedAt = iso();
      }
      run.status = 'stopped';
      run.error = `Stopped at step ${run.at + 1}.`;
      run.endedAt = iso();
      return finish(run);
    }
    const again = run.status === 'stopping';
    if (!again) {
      run.status = 'stopping';
      delete run.error;
      await store.saveRun(run);
    }
    return cancelToward(run, 'stop', { again: true });
  }

  async function retryUnlocked(id) {
    const run = await loadRun(id);
    if (!RETRYABLE.has(run.status)) return { run };
    const other = await otherOpen(run);
    if (other) throw alreadyRunning(other);
    run.status = 'running';
    run.endedAt = null;
    delete run.error;
    delete run.notified;
    armStep(run);
    await store.saveRun(run);
    return { run, start: true };
  }

  /**
   * Go on with a run that was not going. It is claimed on the same lane a new
   * run starts on, so the two cannot both find the routine free. The Bot is
   * asked afterwards, so a slow one does not hold every other routine.
   */
  async function goOn(id, claim) {
    const { run, start } = await lane(GATE, () => lane(id, () => claim(id)));
    return start ? kickSaved(run) : run;
  }

  async function tryItUnlocked({ name, steps, input } = {}) {
    if (promptsNeedInput(steps) && !String(input ?? '').trim()) {
      throw fail('Enter what this routine should use.');
    }
    const created = await store.create({
      name,
      steps,
      when: { kind: 'tap' },
      notify: false,
    });
    await store.remove(created.id);
    return beginUnlocked(
      { id: null, name: created.name, steps: created.steps, headline: created.headline },
      { input },
    );
  }

  async function kickSaved(run) {
    if (!run) return null;
    await lane(run.id, async () => {
      const fresh = await store.getRun(run.id);
      if (fresh && (fresh.status === 'running' || fresh.status === 'pausing')) await kick(fresh);
    });
    return store.getRun(run.id);
  }

  function arm() {
    if (stopped) return;
    timer = setTimer(() => {
      timer = null;
      arm();
      checkAll().catch(() => {});
    }, checkMs);
    timer?.unref?.();
  }

  return {
    recover: () => lane(GATE, recoverUnlocked),
    check: () => checkAll(),
    start() {
      if (timer) return;
      stopped = false;
      arm();
    },
    stop() {
      stopped = true;
      if (timer) clearTimer(timer);
      timer = null;
    },
    run: async (id, options) => kickSaved(await lane(GATE, () => runUnlocked(id, options))),
    occupy(snapshot, options = {}) {
      return lane(GATE, () => beginUnlocked(snapshot, { ...options, scheduled: true })).then(async (run) => {
        if (!run) return null;
        await kickSaved(run);
        const slot = slots.get(run.id);
        if (slot) await slot.promise;
        return store.getRun(run.id);
      });
    },
    tryIt: async (input) => kickSaved(await lane(GATE, () => tryItUnlocked(input))),
    pauseRun: (id) => lane(id, () => pauseUnlocked(id)),
    resumeRun: (id) => goOn(id, resumeUnlocked),
    stopRun: (id) => lane(id, () => stopUnlocked(id)),
    retryRun: (id) => goOn(id, retryUnlocked),
  };
}
