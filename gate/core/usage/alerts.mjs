import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { readJsonFile, writeFileAtomic } from '../atomic-file.mjs';
import { localDay } from './history.mjs';

export const ALERT_INTERVAL_MS = 15 * 60 * 1000;

const PLAN_IDS = new Set(['chatgpt', 'claude', 'opencode-go']);
const PLAN_NAMES = { chatgpt: 'ChatGPT', claude: 'Claude', 'opencode-go': 'OpenCode Go' };
const DEFAULTS = { nearlyOut: true, runsOutEarly: true, refilled: true, newWeek: false };
const KEYS = ['nearlyOut', 'runsOutEarly', 'refilled', 'newWeek'];

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function planName(id) {
  return PLAN_NAMES[id] ?? 'A plan';
}

function emptyState() {
  return { version: 1, devices: {}, tells: {}, fired: {}, seen: {} };
}

/** Straight-line "out before it refills", and never about a reset that has passed. */
export function runsOutBeforeRefill(limit, now) {
  if (!limit || limit.out === true || typeof limit.percent !== 'number' || limit.percent <= 0 || limit.percent >= 100) {
    return false;
  }
  const start = Date.parse(limit.startsAt ?? '');
  const reset = Date.parse(limit.resetsAt ?? '');
  const t = now.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(reset) || reset <= start) return false;
  if (t >= reset || t < start) return false;
  const span = reset - start;
  if (t < start + span / 10) return false;
  const elapsed = t - start;
  const eta = t + ((100 - limit.percent) / limit.percent) * elapsed;
  return eta < reset;
}

function titleFor(kind, planId) {
  const name = planName(planId);
  if (kind === 'nearlyOut') return `${name} is nearly out`;
  if (kind === 'runsOutEarly') return `${name} may run out early`;
  if (kind === 'newWeek') return `${name} has a new week`;
  if (kind === 'tellMe') return `${name} has room again`;
  return `${name} refilled`;
}

function delivered(result) {
  if (result?.ok !== true) return false;
  if (typeof result.sent === 'number') return result.sent > 0;
  return true;
}

/**
 * Per-device bells and "tell me then".
 * A read runs every 15 minutes only while some device has a bell on or is waiting.
 * Each notice is once per limit and reset, and runsOutEarly is once a day per plan.
 */
export function createUsageAlerts({
  gateHome,
  now = () => new Date(),
  notify = async () => ({ ok: false, sent: 0 }),
  readUsage = async () => ({ plans: [] }),
  setTimer = (fn, ms) => setInterval(fn, ms),
  clearTimer = (handle) => clearInterval(handle),
  write = writeFileAtomic,
  read = readJsonFile,
} = {}) {
  const path = join(gateHome, 'usage', 'alerts.json');
  let timer = null;
  let ticking = null;

  async function load() {
    const result = await read(path);
    if (!result || result.state === 'corrupt') return result?.state === 'corrupt' ? null : emptyState();
    if (result.state === 'missing') return emptyState();
    const value = result.state === 'ok' ? result.value : null;
    if (!value || value.version !== 1) return emptyState();
    return {
      version: 1,
      devices: value.devices && typeof value.devices === 'object' ? value.devices : {},
      tells: value.tells && typeof value.tells === 'object' ? value.tells : {},
      fired: value.fired && typeof value.fired === 'object' ? value.fired : {},
      seen: value.seen && typeof value.seen === 'object' ? value.seen : {},
    };
  }

  async function save(state) {
    await mkdir(join(gateHome, 'usage'), { recursive: true });
    await write(path, JSON.stringify(state), { mode: 0o600, encoding: 'utf8' });
  }

  function watching(state) {
    const bells = Object.values(state.devices).some((row) => row && KEYS.some((key) => row[key] === true));
    const tells = Object.values(state.tells).some((rows) => Array.isArray(rows) && rows.length > 0);
    return bells || tells;
  }

  function arm(state) {
    if (timer) {
      clearTimer(timer);
      timer = null;
    }
    if (!state || !watching(state)) return;
    timer = setTimer(() => { void tick(); }, ALERT_INTERVAL_MS);
    timer?.unref?.();
  }

  async function speak(state, event) {
    if (state.fired[event.key]) return false;
    state.fired[event.key] = true;
    try {
      const result = await notify({
        trigger: 'usage',
        deviceId: event.deviceId,
        planId: event.planId,
        limitId: event.limitId,
        kind: event.kind,
        ...(event.resetsAt ? { resetsAt: event.resetsAt } : {}),
        title: titleFor(event.kind, event.planId),
        text: event.text,
        state: event.resetsAt ?? '',
      });
      if (!delivered(result)) {
        delete state.fired[event.key];
        return false;
      }
      return true;
    } catch {
      delete state.fired[event.key];
      return false;
    }
  }

  async function tick() {
    if (ticking) return ticking;
    ticking = (async () => {
      const state = await load();
      if (!state || !watching(state)) return;
      const body = await readUsage({ fresh: true });
      const plans = Array.isArray(body?.plans) ? body.plans : [];
      const current = now();
      const day = localDay(current.toISOString());
      for (const plan of plans) {
        if (!plan || plan.state !== 'ok' || !PLAN_IDS.has(plan.id) || !Array.isArray(plan.limits)) continue;
        for (const limit of plan.limits) {
          if (!limit || typeof limit.id !== 'string' || typeof limit.percent !== 'number') continue;
          const seenKey = `${plan.id}:${limit.id}`;
          const previous = state.seen[seenKey];
          const resetAt = Date.parse(limit.resetsAt ?? '');
          const resetPast = Number.isFinite(resetAt) && resetAt <= current.getTime();
          const room = limit.out !== true && limit.percent < 100;
          for (const [deviceId, settings] of Object.entries(state.devices)) {
            if (!settings || typeof settings !== 'object') continue;
            if (settings.nearlyOut === true && room && limit.percent >= 90 && !resetPast) {
              await speak(state, {
                key: `${deviceId}:nearlyOut:${plan.id}:${limit.id}:${limit.resetsAt ?? ''}`,
                deviceId,
                planId: plan.id,
                limitId: limit.id,
                kind: 'nearlyOut',
                resetsAt: limit.resetsAt,
                text: `${limit.name ?? 'Limit'} is at ${Math.round(limit.percent)} percent.`,
              });
            }
            if (settings.runsOutEarly === true && runsOutBeforeRefill(limit, current)) {
              await speak(state, {
                key: `${deviceId}:runsOutEarly:${plan.id}:${day}`,
                deviceId,
                planId: plan.id,
                limitId: limit.id,
                kind: 'runsOutEarly',
                resetsAt: limit.resetsAt,
                text: `${planName(plan.id)} may run out before it refills.`,
              });
            }
            if (
              settings.refilled === true
              && previous
              && previous.resetsAt
              && previous.resetsAt !== limit.resetsAt
              && typeof previous.percent === 'number'
              && limit.percent < previous.percent
            ) {
              await speak(state, {
                key: `${deviceId}:refilled:${plan.id}:${limit.id}:${limit.resetsAt ?? ''}`,
                deviceId,
                planId: plan.id,
                limitId: limit.id,
                kind: 'refilled',
                resetsAt: limit.resetsAt,
                text: `${planName(plan.id)} refilled.`,
              });
            }
            const week = limit.minutes === 10080 || limit.name === 'Week';
            if (settings.newWeek === true && week && previous?.resetsAt && previous.resetsAt !== limit.resetsAt) {
              await speak(state, {
                key: `${deviceId}:newWeek:${plan.id}:${limit.id}:${limit.resetsAt ?? ''}`,
                deviceId,
                planId: plan.id,
                limitId: limit.id,
                kind: 'newWeek',
                resetsAt: limit.resetsAt,
                text: `${planName(plan.id)} has a new week.`,
              });
            }
          }
          for (const [deviceId, rows] of Object.entries(state.tells)) {
            if (!Array.isArray(rows)) continue;
            const next = [];
            for (const row of rows) {
              if (row?.planId !== plan.id || row?.limitId !== limit.id) {
                next.push(row);
                continue;
              }
              if (!room) {
                next.push(row);
                continue;
              }
              const spoke = await speak(state, {
                key: `${deviceId}:tellMe:${plan.id}:${limit.id}:${limit.resetsAt ?? ''}`,
                deviceId,
                planId: plan.id,
                limitId: limit.id,
                kind: 'tellMe',
                resetsAt: limit.resetsAt,
                text: `${planName(plan.id)} has room again.`,
              });
              if (!spoke) next.push(row);
            }
            state.tells[deviceId] = next;
          }
          state.seen[seenKey] = {
            percent: limit.percent,
            resetsAt: typeof limit.resetsAt === 'string' ? limit.resetsAt : null,
            out: limit.out === true,
          };
        }
      }
      await save(state);
      arm(state);
    })().finally(() => { ticking = null; });
    return ticking;
  }

  return {
    async get(deviceId) {
      const state = await load();
      const stored = state?.devices?.[deviceId];
      return { ...DEFAULTS, ...(stored && typeof stored === 'object' ? pick(stored) : {}) };
    },
    async put(deviceId, body) {
      const settings = clean(body);
      const state = await load();
      if (!state) fail(500, 'Could not save usage alerts');
      state.devices[deviceId] = settings;
      await save(state);
      arm(state);
      return settings;
    },
    async tellMe(deviceId, body) {
      const planId = body?.planId;
      const limitId = typeof body?.limitId === 'string' ? body.limitId.trim() : '';
      if (!PLAN_IDS.has(planId) || !limitId) fail(400, 'Pick a plan to be told about.');
      const state = await load();
      if (!state) fail(500, 'Could not save usage alerts');
      const rows = Array.isArray(state.tells[deviceId]) ? state.tells[deviceId] : [];
      if (!rows.some((row) => row.planId === planId && row.limitId === limitId)) {
        rows.push({ planId, limitId });
      }
      state.tells[deviceId] = rows;
      await save(state);
      arm(state);
      return { ok: true };
    },
    tick,
    async start() {
      const state = await load().catch(() => null);
      if (state) arm(state);
    },
    stop() {
      if (timer) clearTimer(timer);
      timer = null;
    },
  };
}

function pick(stored) {
  const next = {};
  for (const key of KEYS) {
    if (typeof stored[key] === 'boolean') next[key] = stored[key];
  }
  return next;
}

function clean(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Choose on or off for each notice.');
  const next = {};
  for (const key of KEYS) {
    if (typeof body[key] !== 'boolean') fail(400, 'Choose on or off for each notice.');
    next[key] = body[key];
  }
  return next;
}
