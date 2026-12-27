import { isValidRecordId } from '../record-id.mjs';
import { withAsk, withoutAsk } from '../results/ask.mjs';
import { routineRows } from '../routines.mjs';

export const RESULTS_WRITE_SCOPES = [
  { method: 'PUT', path: /^\/v1\/results\/ask$/, scope: 'routines:manage', action: 'ask a routine for a headline' },
];

export function isResultsRoute(method, pathname) {
  return (method === 'GET' && pathname === '/v1/results')
    || (method === 'PUT' && pathname === '/v1/results/ask');
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function plain(message) {
  const error = new Error(message);
  error.safe = true;
  return error;
}

const NOT_FOUND = 'That routine is not on this PC.';
const HERMES_DOWN = 'Hermes is not answering on this PC.';
const HERMES_READ = 'Hermes could not read that routine.';
const HERMES_WRITE = 'Hermes could not change that routine.';
const STORE_FAILED = 'The routine could not be changed on this PC.';

function parseRoutineKey(key) {
  if (typeof key !== 'string' || !key) return null;
  if (key.startsWith('gate:')) {
    const id = key.slice('gate:'.length);
    return isValidRecordId(id) ? { kind: 'gate', id } : null;
  }
  const parts = key.split(':');
  if (parts[0] !== 'backend' || (parts.length !== 3 && parts.length !== 4)) return null;
  if (!parts.slice(1).every((part) => isValidRecordId(part))) return null;
  return parts.length === 4
    ? { kind: 'backend', backendId: parts[1], scopeBotId: parts[2], jobId: parts[3] }
    : { kind: 'backend', backendId: parts[1], scopeBotId: null, jobId: parts[2] };
}

function parseAskBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw fail('Choose routines and on or off.');
  }
  if (!Array.isArray(body.routines) || typeof body.on !== 'boolean') {
    throw fail('Choose routines and on or off.');
  }
  const routines = [];
  const seen = new Set();
  for (const key of body.routines) {
    if (typeof key !== 'string' || !parseRoutineKey(key)) {
      throw fail('Choose routines and on or off.');
    }
    if (seen.has(key)) continue;
    seen.add(key);
    routines.push(key);
  }
  return { routines, on: body.on };
}

async function changeGate(parsed, on, automationStore) {
  if (typeof automationStore?.get !== 'function' || typeof automationStore?.update !== 'function') {
    throw plain(STORE_FAILED);
  }
  let routine;
  try {
    routine = await automationStore.get(parsed.id);
  } catch {
    throw plain(STORE_FAILED);
  }
  if (!routine) throw plain(NOT_FOUND);
  try {
    await automationStore.update(parsed.id, { headline: on });
  } catch (error) {
    throw plain(error?.status === 404 ? NOT_FOUND : STORE_FAILED);
  }
}

async function changeBackend(parsed, on, { manager, listEnvironments }) {
  let entries;
  try {
    entries = await listEnvironments();
  } catch {
    entries = [];
  }
  const entry = Array.isArray(entries)
    ? entries.find((item) => item?.id === parsed.backendId)
    : null;
  // Use the environment's real adapter kind: its configured id is opaque.
  if (!entry || entry.adapterId !== 'hermes') throw plain(NOT_FOUND);
  if (!manager || typeof manager.getIfAnswering !== 'function') throw plain(HERMES_DOWN);
  let backend;
  try {
    backend = await manager.getIfAnswering(parsed.backendId);
  } catch {
    throw plain(HERMES_DOWN);
  }
  if (!backend) throw plain(HERMES_DOWN);

  let scoped = backend;
  if (parsed.scopeBotId !== null) {
    if (typeof backend.forBot !== 'function') throw plain('That routine\u2019s Bot home cannot be addressed.');
    try {
      scoped = await backend.forBot(parsed.scopeBotId);
    } catch {
      throw plain('That routine\u2019s Bot home could not be reached.');
    }
    if (!scoped) throw plain('That routine\u2019s Bot home could not be reached.');
  }
  if (typeof scoped.listJobs !== 'function') throw plain(HERMES_READ);

  let payload;
  try {
    payload = await scoped.listJobs();
  } catch {
    throw plain(HERMES_READ);
  }
  const rows = routineRows(payload);
  if (!rows) throw plain(HERMES_READ);
  const job = rows.find((row) => {
    if (!row || typeof row !== 'object' || row.id == null || String(row.id) !== parsed.jobId) return false;
    if (Object.hasOwn(row, 'scopeBotId')) return (row.scopeBotId ?? null) === parsed.scopeBotId;
    return true;
  });
  if (!job || typeof job.prompt !== 'string') throw plain(NOT_FOUND);

  const next = on ? withAsk(job.prompt) : withoutAsk(job.prompt);
  if (next !== job.prompt) {
    if (typeof scoped.updateJob !== 'function') throw plain(HERMES_WRITE);
    try {
      await scoped.updateJob(String(job.id), { prompt: next });
    } catch {
      throw plain(HERMES_WRITE);
    }
  }
}

async function changeAsks({ routines, on }, dependencies) {
  const changed = [];
  const failed = [];
  for (const key of routines) {
    const parsed = parseRoutineKey(key);
    try {
      if (parsed.kind === 'gate') await changeGate(parsed, on, dependencies.automationStore);
      else await changeBackend(parsed, on, dependencies);
      changed.push(key);
    } catch (error) {
      failed.push({
        routine: key,
        message: error?.safe && typeof error.message === 'string'
          ? error.message
          : 'That routine could not be changed.',
      });
    }
  }
  return { changed, failed };
}

export function createResultsHandler({
  results,
  manager,
  environmentStore,
  listEnvironments,
  automationStore,
  readBody,
} = {}) {
  async function environments() {
    if (typeof listEnvironments === 'function') return listEnvironments();
    if (typeof environmentStore === 'function') return environmentStore();
    if (typeof environmentStore?.list === 'function') return environmentStore.list();
    return [];
  }

  return async function handleResults({ req, res, method, pathname, url }) {
    if (!isResultsRoute(method, pathname)) return false;
    if (method === 'PUT' && pathname === '/v1/results/ask') {
      let input;
      try {
        input = parseAskBody(await readBody(req));
      } catch (error) {
        if (error?.status !== 400) throw error;
        send(res, 400, { error: { message: error.message } });
        return true;
      }
      try {
        const outcome = await changeAsks(input, { manager, listEnvironments: environments, automationStore });
        send(res, 200, outcome);
      } catch {
        send(res, 500, { error: { message: 'Could not change headline settings on this PC.' } });
      }
      return true;
    }
    const rawLimit = url.searchParams.get('limit');
    const rawBefore = url.searchParams.get('before');
    const beforeId = url.searchParams.get('beforeId') ?? undefined;
    const limit = rawLimit === null ? 60 : Number(rawLimit);
    const before = rawBefore === null ? undefined : Number(rawBefore);
    if ((rawLimit !== null && !/^\d+$/.test(rawLimit)) || limit < 1 || limit > 200
      || (rawBefore !== null && (!/^\d+$/.test(rawBefore) || !Number.isSafeInteger(before)))
      || (beforeId !== undefined && (rawBefore === null || !beforeId || beforeId.length > 1000))) {
      send(res, 400, { error: { message: 'Choose a valid result limit and time.' } });
      return true;
    }
    try {
      const page = await results.list({ limit, before, beforeId, routine: url.searchParams.get('routine') ?? undefined });
      send(res, 200, { ...page, results: page.results.map(({ tries: _tries, ...row }) => row) });
    } catch {
      send(res, 500, { error: { message: 'Could not read results on this PC.' } });
    }
    return true;
  };
}
