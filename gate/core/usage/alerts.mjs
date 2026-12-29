import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { readJsonFile, writeFileAtomic } from '../atomic-file.mjs';
import { requireDevice } from '../push-rpc.mjs';
import { localDay, longestLimit } from './history.mjs';
import { sameRefill } from './window.mjs';

const RETAIN_MS = 35 * 24 * 60 * 60 * 1000;
// A refill that fell in quiet hours is still worth saying the next morning.
const OWED_MS = 24 * 60 * 60 * 1000;

/**
 * The id the push store files this phone under.
 * A paired grant is that id. A bootstrap caller is `bootstrap:` plus the same
 * id `notifications.register` stores, never the bare word `bootstrap-token`.
 */
export function alertsDeviceId(deviceGrant, supplied) {
  return requireDevice(
    { deviceId: deviceGrant?.deviceId ?? null, bootstrap: !deviceGrant },
    { deviceId: typeof supplied === 'string' ? supplied : undefined },
  );
}

export const ALERT_INTERVAL_MS = 15 * 60 * 1000;

const PLAN_IDS = new Set(['chatgpt', 'claude', 'opencode-go', 'grok', 'antigravity']);
const PLAN_NAMES = { chatgpt: 'ChatGPT', claude: 'Claude', 'opencode-go': 'OpenCode Go', grok: 'Grok', antigravity: 'Antigravity' };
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

/**
 * Percent per millisecond over the last two full days and today, or null unless
 * the three days before today are all on record: the third only anchors the
 * count, or the second would hold whatever was used before it. The phone's
 * `forecast.ts` holds the same rule.
 */
function recentRate(days, start, now) {
  if (!Array.isArray(days)) return null;
  const by = new Map(days.map((day) => [day.date, day.percent]));
  const back = (n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
  const key = (n) => localDay(back(n).toISOString());
  if (![1, 2, 3].every((n) => by.has(key(n)))) return null;
  const since = back(2).getTime();
  if (start > since) return null;
  const used = [0, 1, 2].reduce((sum, n) => sum + (by.get(key(n)) ?? 0), 0);
  return used / (now.getTime() - since);
}

/** "Out before it refills" at the recent pace, and never about a reset that has passed. */
export function runsOutBeforeRefill(limit, now, days) {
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
  const rate = recentRate(days, start, now) ?? limit.percent / (t - start);
  return rate > 0 && t + (100 - limit.percent) / rate < reset;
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
  listPushDevices = async () => [],
  setTimer = (fn, ms) => setInterval(fn, ms),
  clearTimer = (handle) => clearInterval(handle),
  write = writeFileAtomic,
  read = readJsonFile,
} = {}) {
  const path = join(gateHome, 'usage', 'alerts.json');
  let timer = null;
  let ticking = null;
  let tail = Promise.resolve();

  function exclusive(task) {
    const run = tail.then(task, task);
    tail = run.then(() => undefined, () => undefined);
    return run;
  }

  async function pushIdsOf() {
    try {
      const ids = await listPushDevices();
      return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && id) : [];
    } catch {
      return [];
    }
  }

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

  function settingsFor(state, deviceId, pushSet) {
    const stored = state.devices[deviceId];
    if (stored && typeof stored === 'object') return { ...DEFAULTS, ...pick(stored) };
    if (pushSet.has(deviceId)) return { ...DEFAULTS };
    return null;
  }

  function bellsOn(settings) {
    return KEYS.some((key) => settings[key] === true);
  }

  function watching(state, pushIds) {
    const pushSet = new Set(pushIds);
    const ids = new Set([...Object.keys(state.devices), ...pushIds]);
    for (const id of ids) {
      const settings = settingsFor(state, id, pushSet);
      if (settings && bellsOn(settings)) return true;
    }
    return Object.values(state.tells).some((rows) => Array.isArray(rows) && rows.length > 0);
  }

  function arm(state, pushIds) {
    if (!state || !watching(state, pushIds)) {
      if (timer) clearTimer(timer);
      timer = null;
      return;
    }
    // A clock already running keeps its beat: a phone registers each time its
    // app opens, and starting over then could put the next read off for ever.
    if (timer) return;
    timer = setTimer(() => { void tick(); }, ALERT_INTERVAL_MS);
    timer?.unref?.();
  }

  function newWindow(previous, limit) {
    if (!previous?.resetsAt || typeof limit.resetsAt !== 'string') return false;
    return !sameRefill(previous.resetsAt, limit.resetsAt, limit.minutes);
  }

  function anchorFor(previous, limit) {
    const next = typeof limit.resetsAt === 'string' ? limit.resetsAt : '';
    if (previous && !newWindow(previous, limit)) return previous.anchor || previous.resetsAt || next;
    return next;
  }

  function passed(iso, nowMs) {
    const at = Date.parse(iso);
    return Number.isFinite(at) && nowMs - at > RETAIN_MS;
  }

  function prune(state, nowMs) {
    for (const [key, value] of Object.entries(state.seen)) {
      if (value && typeof value.resetsAt === 'string' && passed(value.resetsAt, nowMs)) {
        delete state.seen[key];
      }
    }
    for (const key of Object.keys(state.fired)) {
      const iso = key.match(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)$/);
      if (iso && passed(iso[1], nowMs)) {
        delete state.fired[key];
        continue;
      }
      const day = key.match(/:(\d{4}-\d{2}-\d{2})$/);
      if (day && passed(`${day[1]}T00:00:00.000Z`, nowMs)) delete state.fired[key];
    }
  }

  function keptCount(state) {
    return Object.keys(state.fired).length + Object.keys(state.seen).length;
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

  async function apply(state, body, pushIds) {
    const plans = Array.isArray(body?.plans) ? body.plans : [];
    const current = now();
    const day = localDay(current.toISOString());
    const pushSet = new Set(pushIds);
    const deviceIds = [...new Set([...Object.keys(state.devices), ...pushIds])];
    for (const plan of plans) {
      if (!plan || plan.state !== 'ok' || !PLAN_IDS.has(plan.id) || !Array.isArray(plan.limits)) continue;
      const counted = longestLimit(plan.limits);
      for (const limit of plan.limits) {
        if (!limit || typeof limit.id !== 'string' || typeof limit.percent !== 'number') continue;
        const seenKey = `${plan.id}:${limit.id}`;
        const previous = state.seen[seenKey];
        const anchor = anchorFor(previous, limit);
        const room = limit.out !== true && limit.percent < 100;
        const moved = newWindow(previous, limit);
        const owed = previous?.owed && current.getTime() - previous.owed.at < OWED_MS ? previous.owed : null;
        const stillOwed = [];
        for (const deviceId of deviceIds) {
          const settings = settingsFor(state, deviceId, pushSet);
          if (!settings) continue;
          // A rolling window's stamp sits a few seconds behind the clock on
          // every read. "Nearly out" follows the percent, not that stamp.
          if (settings.nearlyOut === true && room && limit.percent >= 90) {
            await speak(state, {
              key: `${deviceId}:nearlyOut:${plan.id}:${limit.id}:${anchor}`,
              deviceId,
              planId: plan.id,
              limitId: limit.id,
              kind: 'nearlyOut',
              resetsAt: limit.resetsAt,
              text: `${limit.name ?? 'Limit'}: ${Math.max(1, 100 - Math.round(limit.percent))}% left.`,
            });
          }
          if (settings.runsOutEarly === true && runsOutBeforeRefill(limit, current, limit === counted ? plan.days : undefined)) {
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
            && (previous?.out === true || owed?.devices.includes(deviceId))
            && room
          ) {
            const key = `${deviceId}:refilled:${plan.id}:${limit.id}:${anchor}`;
            const told = await speak(state, {
              key,
              deviceId,
              planId: plan.id,
              limitId: limit.id,
              kind: 'refilled',
              resetsAt: limit.resetsAt,
              text: `${planName(plan.id)} refilled.`,
            });
            if (!told && !state.fired[key]) stillOwed.push(deviceId);
          }
          const week = limit.minutes === 10080 || limit.name === 'Week';
          if (settings.newWeek === true && week && moved) {
            await speak(state, {
              key: `${deviceId}:newWeek:${plan.id}:${limit.id}:${anchor}`,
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
              key: `${deviceId}:tellMe:${plan.id}:${limit.id}:${anchor}`,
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
          // An idle limit can name no refill. The last one it named still tells
          // the next window from this one.
          resetsAt: typeof limit.resetsAt === 'string' ? limit.resetsAt : previous?.resetsAt ?? null,
          out: limit.out === true || limit.percent >= 100,
          anchor,
          ...(stillOwed.length > 0 ? { owed: { at: owed?.at ?? current.getTime(), devices: stillOwed } } : {}),
        };
      }
    }
  }

  async function tick() {
    if (ticking) return ticking;
    ticking = (async () => {
      const preview = await load();
      if (!preview) return;
      const pushIds = await pushIdsOf();
      if (!watching(preview, pushIds)) {
        await exclusive(async () => {
          const state = await load();
          if (!state) return;
          const before = keptCount(state);
          prune(state, now().getTime());
          if (keptCount(state) !== before) {
            await save(state);
            arm(state, await pushIdsOf());
          }
        });
        return;
      }
      const body = await readUsage({ fresh: true });
      await exclusive(async () => {
        const state = await load();
        if (!state) return;
        const ids = await pushIdsOf();
        prune(state, now().getTime());
        if (watching(state, ids)) await apply(state, body, ids);
        await save(state);
        arm(state, ids);
      });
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
      return exclusive(async () => {
        const state = await load();
        if (!state) fail(500, 'Could not save usage alerts');
        state.devices[deviceId] = settings;
        prune(state, now().getTime());
        await save(state);
        arm(state, await pushIdsOf());
        return settings;
      });
    },
    async tellMe(deviceId, body) {
      const planId = body?.planId;
      const limitId = typeof body?.limitId === 'string' ? body.limitId.trim() : '';
      if (!PLAN_IDS.has(planId) || !limitId) fail(400, 'Pick a plan to be told about.');
      return exclusive(async () => {
        const state = await load();
        if (!state) fail(500, 'Could not save usage alerts');
        const rows = Array.isArray(state.tells[deviceId]) ? state.tells[deviceId] : [];
        if (!rows.some((row) => row.planId === planId && row.limitId === limitId)) {
          rows.push({ planId, limitId });
        }
        state.tells[deviceId] = rows;
        prune(state, now().getTime());
        await save(state);
        arm(state, await pushIdsOf());
        return { ok: true };
      });
    },
    tick,
    async start() {
      const state = await load().catch(() => null);
      if (state) arm(state, await pushIdsOf());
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
