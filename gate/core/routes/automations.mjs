import { isValidRecordId } from '../record-id.mjs';

/**
 * Gate-owned routines. Writes ask for the same scope as today's routine writes.
 * Reads stay unlisted, so a device that can see the Gate can read them.
 */
export const AUTOMATION_WRITE_SCOPES = [
  { method: 'POST', path: /^\/v1\/automations$/, scope: 'routines:manage', action: 'create a routine' },
  { method: 'POST', path: /^\/v1\/automations\/import$/, scope: 'routines:manage', action: 'copy a routine' },
  { method: 'PATCH', path: /^\/v1\/automations\/[^/]+$/, scope: 'routines:manage', action: 'edit a routine' },
  { method: 'DELETE', path: /^\/v1\/automations\/[^/]+$/, scope: 'routines:manage', action: 'delete a routine' },
  { method: 'POST', path: /^\/v1\/automations\/[^/]+\/run$/, scope: 'routines:manage', action: 'run a routine' },
  { method: 'POST', path: /^\/v1\/automations\/[^/]+\/pause$/, scope: 'routines:manage', action: 'pause a routine' },
  { method: 'POST', path: /^\/v1\/automations\/[^/]+\/resume$/, scope: 'routines:manage', action: 'resume a routine' },
  { method: 'POST', path: /^\/v1\/automation-runs$/, scope: 'routines:manage', action: 'try a routine' },
  { method: 'POST', path: /^\/v1\/automation-runs\/[^/]+\/pause$/, scope: 'routines:manage', action: 'pause a routine' },
  { method: 'POST', path: /^\/v1\/automation-runs\/[^/]+\/resume$/, scope: 'routines:manage', action: 'resume a routine' },
  { method: 'POST', path: /^\/v1\/automation-runs\/[^/]+\/stop$/, scope: 'routines:manage', action: 'stop a routine' },
  { method: 'POST', path: /^\/v1\/automation-runs\/[^/]+\/retry$/, scope: 'routines:manage', action: 'continue a routine' },
];

const ROUTINE_ID = /^\/v1\/automations\/([^/]+)$/;
const ROUTINE_RUNS = /^\/v1\/automations\/([^/]+)\/runs$/;
const ROUTINE_ACT = /^\/v1\/automations\/([^/]+)\/(run|pause|resume)$/;
const RUN_ID = /^\/v1\/automation-runs\/([^/]+)$/;
const RUN_ACT = /^\/v1\/automation-runs\/([^/]+)\/(pause|resume|stop|retry)$/;

export function isAutomationRoute(method, pathname) {
  if (pathname === '/v1/automations' && (method === 'GET' || method === 'POST')) return true;
  if (pathname === '/v1/automations/import' && method === 'POST') return true;
  if (pathname === '/v1/automation-runs' && (method === 'GET' || method === 'POST')) return true;
  if (method === 'GET' && (ROUTINE_ID.test(pathname) || ROUTINE_RUNS.test(pathname) || RUN_ID.test(pathname))) return true;
  if (method === 'PATCH' && ROUTINE_ID.test(pathname)) return true;
  if (method === 'DELETE' && ROUTINE_ID.test(pathname)) return true;
  if (method === 'POST' && (ROUTINE_ACT.test(pathname) || RUN_ACT.test(pathname))) return true;
  return false;
}

function fail(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function sendError(res, error) {
  const status = Number.isInteger(error?.status) ? error.status : 500;
  const body = {
    error: {
      message: typeof error?.message === 'string' && error.message
        ? error.message
        : 'Something went wrong on this PC.',
    },
  };
  if (typeof error?.runId === 'string') body.error.runId = error.runId;
  send(res, status, body);
}

function decodeId(raw) {
  try {
    const id = decodeURIComponent(raw);
    return isValidRecordId(id) ? id : null;
  } catch {
    return null;
  }
}

function promptsNeedInput(steps) {
  return Array.isArray(steps) && steps.some((step) => (
    typeof step?.prompt === 'string' && step.prompt.includes('{{input}}')
  ));
}

function assertCanSchedule(steps, when) {
  if (promptsNeedInput(steps) && when?.kind === 'cron') {
    throw fail('This routine asks for input, so it can only run when you tap.', 400);
  }
}

function limitOf(url) {
  const raw = url.searchParams.get('limit');
  if (raw == null || raw === '') return undefined;
  if (!/^\d+$/.test(raw)) throw fail('Say how many results you want.', 400);
  return Number(raw);
}

function publicRun(run) {
  if (!run) return run;
  const copy = structuredClone(run);
  delete copy.notified;
  return copy;
}

function projectRun(run) {
  const steps = (run.steps ?? []).map((step) => {
    const next = { id: step.id, status: step.status };
    if (step.botId) next.botId = step.botId;
    if (step.backendId) next.backendId = step.backendId;
    if (step.error) next.error = step.error;
    if (step.startedAt) next.startedAt = step.startedAt;
    if (step.endedAt) next.endedAt = step.endedAt;
    return next;
  });
  const answered = [...(run.steps ?? [])].reverse().find((step) => typeof step.text === 'string' && step.text);
  const copy = { ...run, steps };
  delete copy.notified;
  if (typeof answered?.text === 'string' && answered.text) {
    // A list shows the first line, so the start is what it needs.
    copy.answer = answered.text.trimStart().slice(0, 200);
  }
  return copy;
}

export function createAutomationHandler({ store, runner, readBody }) {
  async function bodyOf(req) {
    const value = await readBody(req);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : value ?? {};
  }

  return async function handleAutomations({ req, res, method, pathname, url }) {
    if (!isAutomationRoute(method, pathname)) return false;
    try {
      if (pathname === '/v1/automations' && method === 'GET') {
        send(res, 200, { routines: await store.list() });
        return true;
      }
      if (pathname === '/v1/automations' && method === 'POST') {
        const body = await bodyOf(req);
        assertCanSchedule(body.steps, body.when);
        send(res, 200, await store.create(body));
        return true;
      }
      if (pathname === '/v1/automations/import' && method === 'POST') {
        const body = await bodyOf(req);
        const items = Array.isArray(body) ? body : body.routines;
        if (Array.isArray(items)) {
          for (const item of items) assertCanSchedule(item?.steps, item?.when);
        }
        send(res, 200, await store.importMany(items));
        return true;
      }
      if (pathname === '/v1/automation-runs' && method === 'GET') {
        try { await runner.check(); } catch { /* the saved results still answer */ }
        const runs = await store.listRuns({ limit: limitOf(url) });
        const unreadable = await store.unreadableCount();
        send(res, 200, { runs: runs.map(projectRun), unreadable });
        return true;
      }
      if (pathname === '/v1/automation-runs' && method === 'POST') {
        const body = await bodyOf(req);
        send(res, 200, publicRun(await runner.tryIt(body)));
        return true;
      }

      const runs = pathname.match(ROUTINE_RUNS);
      if (runs && method === 'GET') {
        const id = decodeId(runs[1]);
        if (!id || !await store.get(id)) throw fail('That routine is not on this PC.', 404);
        try { await runner.check(); } catch { /* the saved results still answer */ }
        const rows = await store.listRuns({ routineId: id, limit: limitOf(url) });
        send(res, 200, { runs: rows.map(projectRun) });
        return true;
      }

      const act = pathname.match(ROUTINE_ACT);
      if (act && method === 'POST') {
        const id = decodeId(act[1]);
        if (!id) throw fail('That routine is not on this PC.', 404);
        const body = await bodyOf(req);
        if (act[2] === 'run') {
          send(res, 200, publicRun(await runner.run(id, { input: body.input })));
          return true;
        }
        if (act[2] === 'pause') {
          send(res, 200, await store.update(id, { paused: true }));
          return true;
        }
        send(res, 200, await store.update(id, { paused: false }));
        return true;
      }

      const one = pathname.match(ROUTINE_ID);
      if (one && method === 'GET') {
        const id = decodeId(one[1]);
        const routine = id ? await store.get(id) : null;
        if (!routine) throw fail('That routine is not on this PC.', 404);
        send(res, 200, routine);
        return true;
      }
      if (one && method === 'PATCH') {
        const id = decodeId(one[1]);
        if (!id) throw fail('That routine is not on this PC.', 404);
        const existing = await store.get(id);
        if (!existing) throw fail('That routine is not on this PC.', 404);
        const body = await bodyOf(req);
        assertCanSchedule(body.steps ?? existing.steps, body.when ?? existing.when);
        send(res, 200, await store.update(id, body));
        return true;
      }
      if (one && method === 'DELETE') {
        const id = decodeId(one[1]);
        if (!id) throw fail('That routine is not on this PC.', 404);
        const existing = await store.get(id);
        // A second delete, including one that overlaps the first, is the same
        // act again: the routine is already gone.
        if (!existing) {
          send(res, 200, { removed: true });
          return true;
        }
        if (await store.openRun(id)) throw fail('Stop it first.', 409);
        try {
          send(res, 200, await store.remove(id));
        } catch (error) {
          if (error?.status === 404) send(res, 200, { removed: true });
          else throw error;
        }
        return true;
      }

      const resultAct = pathname.match(RUN_ACT);
      if (resultAct && method === 'POST') {
        const id = decodeId(resultAct[1]);
        if (!id) throw fail('That result is not on this PC.', 404);
        const action = resultAct[2];
        const run = action === 'pause'
          ? await runner.pauseRun(id)
          : action === 'resume'
            ? await runner.resumeRun(id)
            : action === 'stop'
              ? await runner.stopRun(id)
              : await runner.retryRun(id);
        send(res, 200, publicRun(run));
        return true;
      }

      const result = pathname.match(RUN_ID);
      if (result && method === 'GET') {
        const id = decodeId(result[1]);
        if (!id) throw fail('That result is not on this PC.', 404);
        try { await runner.check(); } catch { /* the saved result still answers */ }
        const run = await store.getRun(id);
        if (!run) throw fail('That result is not on this PC.', 404);
        send(res, 200, publicRun(run));
        return true;
      }

      send(res, 404, { error: { message: 'That page is not on this PC.' } });
    } catch (error) {
      if (!res.headersSent) sendError(res, error);
    }
    return true;
  };
}
