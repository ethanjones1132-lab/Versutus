import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { readJsonFile, writeFileAtomic } from '../atomic-file.mjs';
import { isValidRecordId } from '../record-id.mjs';
import { nextCronRun } from '../scheduler/cron.mjs';

const NAME_MAX = 80;
const PROMPT_MAX = 20_000;
const STEP_MAX = 8;
const CLIENT_ID_MAX = 200;
const FINISHED_KEEP = 50;
const OPEN_STATUS = new Set(['running', 'pausing', 'paused', 'stopping']);

/**
 * Gate-owned routines and their results.
 *
 * `directory` is `<gateHome>/automations`. Definitions live in `routines.json`.
 * Each result is one file under `runs/`. `now` returns epoch milliseconds.
 * A damaged routines.json throws and is never overwritten. A damaged result
 * file is left out, counted, and never overwritten; the rest still read.
 */
export function createAutomationStore({ directory, now = () => Date.now() } = {}) {
  if (!directory) throw new Error('Automation store requires a directory');
  const routinesPath = join(directory, 'routines.json');
  const runsDir = join(directory, 'runs');
  let state = null;
  let loadError = null;
  let runs = null;
  let runsError = null;
  let unreadableRuns = 0;
  const damagedRunIds = new Set();
  let queue = Promise.resolve();

  function exclusive(work) {
    const run = queue.then(work, work);
    queue = run.then(() => {}, () => {});
    return run;
  }

  function refuse(message, status = 400) {
    const error = new Error(message);
    error.status = status;
    return error;
  }

  function stamp() {
    return new Date(now()).toISOString();
  }

  function failList(cause) {
    loadError = new Error('The routine list on this PC could not be read.');
    loadError.cause = cause;
    loadError.status = 500;
    return loadError;
  }

  function failRun(cause) {
    runsError = new Error('A saved result on this PC could not be read.');
    runsError.cause = cause;
    runsError.status = 500;
    return runsError;
  }

  async function load() {
    if (loadError) throw loadError;
    if (state) return;
    await mkdir(directory, { recursive: true });
    const result = await readJsonFile(routinesPath);
    if (result.state === 'corrupt') throw failList(result.error);
    if (result.state === 'missing') {
      state = { routines: [], removedClientIds: [] };
      return;
    }
    const value = result.value;
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.routines)) {
      throw failList(new Error('routines.json has no routine list'));
    }
    state = {
      routines: value.routines.map((routine) => (
        routine && typeof routine === 'object' && !Array.isArray(routine)
          ? { ...routine, headline: typeof routine.headline === 'boolean' ? routine.headline : true }
          : routine
      )),
      removedClientIds: Array.isArray(value.removedClientIds)
        ? value.removedClientIds.filter((id) => typeof id === 'string' && id)
        : [],
    };
  }

  async function persist() {
    if (loadError) throw loadError;
    await mkdir(directory, { recursive: true });
    await writeFileAtomic(routinesPath, `${JSON.stringify({
      routines: state.routines,
      removedClientIds: state.removedClientIds,
    }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  }

  function runPath(id) {
    return join(runsDir, `${id}.json`);
  }

  async function loadRuns() {
    if (runsError) throw runsError;
    if (runs) return;
    let names;
    try {
      names = await readdir(runsDir);
    } catch (error) {
      if (error?.code === 'ENOENT') {
        runs = new Map();
        return;
      }
      throw failRun(error);
    }
    const loaded = new Map();
    const damaged = new Set();
    let unreadable = 0;
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -'.json'.length);
      // A name that is not a result id is not one of ours. Leave it alone.
      if (!isValidRecordId(id)) continue;
      const result = await readJsonFile(join(runsDir, name));
      if (result.state === 'missing') continue;
      const value = result.value;
      const readable = result.state === 'ok'
        && value
        && typeof value === 'object'
        && !Array.isArray(value)
        && value.id === id;
      if (!readable) {
        unreadable += 1;
        damaged.add(id);
        continue;
      }
      loaded.set(id, value);
    }
    runs = loaded;
    unreadableRuns = unreadable;
    damagedRunIds.clear();
    for (const id of damaged) damagedRunIds.add(id);
  }

  function text(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function normalizeName(name) {
    const value = text(name);
    if (!value) throw refuse('Give the routine a name.');
    if (value.length > NAME_MAX) throw refuse('Keep the name to 80 characters.');
    return value;
  }

  function normalizeSteps(steps) {
    if (!Array.isArray(steps) || steps.length === 0) throw refuse('Add at least one step.');
    if (steps.length > STEP_MAX) throw refuse('A routine can have up to 8 steps.');
    const used = new Set();
    return steps.map((step) => {
      if (!step || typeof step !== 'object' || Array.isArray(step)) throw refuse('Write what this step should do.');
      const prompt = text(step.prompt);
      if (!prompt) throw refuse('Write what this step should do.');
      if (prompt.length > PROMPT_MAX) throw refuse('Keep a step to 20,000 characters.');
      let id = text(step.id);
      if (!isValidRecordId(id) || used.has(id)) id = randomUUID();
      used.add(id);
      const next = { id, prompt };
      const botId = text(step.botId);
      const backendId = text(step.backendId);
      if (botId) next.botId = botId;
      if (backendId) next.backendId = backendId;
      return next;
    });
  }

  function normalizeWhen(when) {
    if (!when || typeof when !== 'object' || Array.isArray(when)) throw refuse('Choose when this routine runs.');
    if (when.kind === 'tap') return { kind: 'tap' };
    if (when.kind !== 'cron') throw refuse('Choose when this routine runs.');
    const cron = text(when.cron);
    if (!cron) throw refuse('That schedule is not a valid time.');
    try {
      // Proves the expression has a real occurrence. The stored next time uses `now`.
      nextCronRun(cron, new Date(now()));
    } catch {
      throw refuse('That schedule is not a valid time.');
    }
    return { kind: 'cron', cron };
  }

  function requireBoolean(value, message) {
    if (typeof value !== 'boolean') throw refuse(message);
    return value;
  }

  function normalizeClientId(value, required) {
    if (value === undefined || value === null || value === '') {
      if (required) throw refuse('An imported routine needs an id from this phone.');
      return undefined;
    }
    const id = text(value);
    if (!id || id.length > CLIENT_ID_MAX) throw refuse('An imported routine needs an id from this phone.');
    return id;
  }

  function nextTime(when, paused) {
    if (paused || when.kind !== 'cron') return null;
    return nextCronRun(when.cron, new Date(now())).toISOString();
  }

  function buildRoutine(input, id, clientId) {
    const when = normalizeWhen(input?.when);
    const paused = input?.paused === undefined ? false : requireBoolean(input.paused, 'Say whether the routine is paused.');
    const at = stamp();
    const routine = {
      id,
      name: normalizeName(input?.name),
      steps: normalizeSteps(input?.steps),
      when,
      notify: input?.notify === undefined ? true : requireBoolean(input.notify, 'Say whether to tell you when it finishes.'),
      headline: input?.headline === undefined ? true : requireBoolean(input.headline, 'Say whether to ask for a headline.'),
      paused,
      createdAt: at,
      updatedAt: at,
      nextRunAt: nextTime(when, paused),
      lastRunId: null,
    };
    if (clientId) routine.clientId = clientId;
    return routine;
  }

  function applyPatch(routine, patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw refuse('Say what to change.');
    if (patch.name !== undefined) routine.name = normalizeName(patch.name);
    if (patch.steps !== undefined) routine.steps = normalizeSteps(patch.steps);
    if (patch.when !== undefined) routine.when = normalizeWhen(patch.when);
    if (patch.notify !== undefined) routine.notify = requireBoolean(patch.notify, 'Say whether to tell you when it finishes.');
    if (patch.headline !== undefined) routine.headline = requireBoolean(patch.headline, 'Say whether to ask for a headline.');
    if (patch.paused !== undefined) routine.paused = requireBoolean(patch.paused, 'Say whether the routine is paused.');
    if (patch.when !== undefined || patch.paused !== undefined) routine.nextRunAt = nextTime(routine.when, routine.paused);
    routine.updatedAt = stamp();
  }

  function isOpen(run) {
    return typeof run?.status !== 'string' || OPEN_STATUS.has(run.status);
  }

  function startedAt(run) {
    const value = Date.parse(run?.startedAt ?? '');
    return Number.isFinite(value) ? value : 0;
  }

  async function prune(routineId) {
    const finished = [...runs.values()]
      .filter((run) => (run.routineId ?? null) === routineId && !isOpen(run))
      .sort((a, b) => startedAt(b) - startedAt(a) || String(a.id).localeCompare(String(b.id)));
    for (const run of finished.slice(FINISHED_KEEP)) {
      runs.delete(run.id);
      await rm(runPath(run.id), { force: true });
    }
  }

  async function list() {
    return exclusive(async () => {
      await load();
      return state.routines.map((routine) => structuredClone(routine));
    });
  }

  async function get(id) {
    return exclusive(async () => {
      await load();
      const routine = state.routines.find((item) => item.id === id);
      return routine ? structuredClone(routine) : null;
    });
  }

  async function create(input) {
    return exclusive(async () => {
      await load();
      const clientId = normalizeClientId(input?.clientId, false);
      const routine = buildRoutine(input, randomUUID(), clientId);
      if (clientId) state.removedClientIds = state.removedClientIds.filter((item) => item !== clientId);
      state.routines.push(routine);
      try {
        await persist();
      } catch (error) {
        state.routines.pop();
        throw error;
      }
      return structuredClone(routine);
    });
  }

  async function update(id, patch) {
    return exclusive(async () => {
      await load();
      const index = state.routines.findIndex((item) => item.id === id);
      if (index < 0) throw refuse('That routine is not on this PC.', 404);
      const next = structuredClone(state.routines[index]);
      applyPatch(next, patch);
      const previous = state.routines[index];
      state.routines[index] = next;
      try {
        await persist();
      } catch (error) {
        state.routines[index] = previous;
        throw error;
      }
      return structuredClone(next);
    });
  }

  async function remove(id) {
    return exclusive(async () => {
      await load();
      await loadRuns();
      const index = state.routines.findIndex((item) => item.id === id);
      if (index < 0) throw refuse('That routine is not on this PC.', 404);
      const routine = state.routines[index];
      if ([...runs.values()].some((item) => item.routineId === id && isOpen(item))) throw refuse('Stop it first.', 409);
      const removedBefore = state.removedClientIds.slice();
      state.routines.splice(index, 1);
      if (routine.clientId && !state.removedClientIds.includes(routine.clientId)) {
        state.removedClientIds.push(routine.clientId);
      }
      try {
        await persist();
      } catch (error) {
        state.routines.splice(index, 0, routine);
        state.removedClientIds = removedBefore;
        throw error;
      }
      for (const run of [...runs.values()].filter((item) => item.routineId === routine.id)) {
        runs.delete(run.id);
        await rm(runPath(run.id), { force: true });
      }
      return { removed: true };
    });
  }

  async function importMany(inputs) {
    return exclusive(async () => {
      await load();
      if (!Array.isArray(inputs)) throw refuse('Choose routines to copy.');
      const planned = [];
      for (const input of inputs) {
        const clientId = normalizeClientId(input?.clientId, true);
        if (state.removedClientIds.includes(clientId)) {
          planned.push({ clientId, status: 'removed' });
          continue;
        }
        const existing = state.routines.find((routine) => routine.clientId === clientId);
        const earlier = planned.find((item) => item.routine?.clientId === clientId);
        if (existing || earlier) {
          planned.push({ clientId, status: 'kept', id: existing?.id ?? earlier.routine.id });
          continue;
        }
        // One that cannot be kept is answered by name. The others still move.
        try {
          planned.push({ clientId, status: 'created', routine: buildRoutine(input, randomUUID(), clientId) });
        } catch (error) {
          if (!error?.status) throw error;
          planned.push({ clientId, status: 'refused', message: error.message });
        }
      }
      const before = state.routines.length;
      for (const item of planned) {
        if (item.routine) state.routines.push(item.routine);
      }
      try {
        if (state.routines.length !== before) await persist();
      } catch (error) {
        state.routines.length = before;
        throw error;
      }
      return {
        results: planned.map((item) => {
          const row = { clientId: item.clientId, status: item.status };
          const id = item.id ?? item.routine?.id;
          if (id) row.id = id;
          if (item.message) row.message = item.message;
          return row;
        }),
      };
    });
  }

  async function saveRun(run) {
    return exclusive(async () => {
      await load();
      await loadRuns();
      if (!run || typeof run !== 'object' || !isValidRecordId(run.id)) {
        throw refuse('That result\u2019s id is not one this PC can keep.');
      }
      if (damagedRunIds.has(run.id)) {
        throw refuse('A saved result on this PC could not be read.', 500);
      }
      const stored = structuredClone(run);
      if (stored.routineId === undefined) stored.routineId = null;
      await mkdir(runsDir, { recursive: true });
      await writeFileAtomic(runPath(stored.id), `${JSON.stringify(stored, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      runs.set(stored.id, stored);
      await prune(stored.routineId ?? null);
      if (stored.routineId) {
        const routine = state.routines.find((item) => item.id === stored.routineId);
        if (routine && runs.has(stored.id)) {
          routine.lastRunId = stored.id;
          await persist();
        }
      }
      return structuredClone(runs.get(stored.id) ?? stored);
    });
  }

  async function getRun(id) {
    return exclusive(async () => {
      await loadRuns();
      if (!isValidRecordId(id)) return null;
      const run = runs.get(id);
      return run ? structuredClone(run) : null;
    });
  }

  async function listRuns(options = {}) {
    return exclusive(async () => {
      await loadRuns();
      const chosen = Object.prototype.hasOwnProperty.call(options, 'routineId');
      const rows = [...runs.values()].filter((run) => (!chosen || (run.routineId ?? null) === options.routineId)
        && (options.open !== true || isOpen(run)));
      rows.sort((a, b) => startedAt(b) - startedAt(a) || String(a.id).localeCompare(String(b.id)));
      const limit = options.limit;
      const sliced = Number.isInteger(limit) && limit >= 0 ? rows.slice(0, limit) : rows;
      return sliced.map((run) => structuredClone(run));
    });
  }

  async function unreadableCount() {
    return exclusive(async () => {
      await loadRuns();
      return unreadableRuns;
    });
  }

  async function openRun(routineId) {
    return exclusive(async () => {
      await loadRuns();
      const run = [...runs.values()].find((item) => item.routineId === routineId && isOpen(item));
      return run ? structuredClone(run) : null;
    });
  }

  /** Move a cron routine onto its next time after `now`. A pause or a tap stays unset. */
  async function advance(id) {
    return exclusive(async () => {
      await load();
      const routine = state.routines.find((item) => item.id === id);
      if (!routine || routine.paused || routine.when?.kind !== 'cron') return null;
      routine.nextRunAt = nextTime(routine.when, false);
      await persist();
      return structuredClone(routine);
    });
  }

  return {
    list, get, create, update, remove, importMany,
    saveRun, getRun, listRuns, unreadableCount, openRun, advance,
  };
}
