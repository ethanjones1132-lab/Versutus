import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { readJsonFile, writeFileAtomic } from '../atomic-file.mjs';
import { sameRefill } from './window.mjs';

const HOUR_MS = 60 * 60 * 1000;
const RETAIN_MS = 35 * 24 * HOUR_MS;

/** The PC's local calendar day, which is the day the bars are for. */
export function localDay(iso) {
  const date = new Date(iso);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * How much of a limit was added on each local day.
 * The first reading is a baseline. A drop, or a later reset time, is a refill:
 * the new percent is use since that refill, not a negative.
 */
export function percentAddedByDay(samples) {
  const sorted = [...samples].filter((sample) => sample && typeof sample.at === 'string')
    .sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
  const byDay = new Map();
  let previous = null;
  for (const sample of sorted) {
    const date = localDay(sample.at);
    let added = 0;
    if (previous) {
      const minutes = sample.minutes ?? previous.minutes;
      const moved = sample.resetsAt && previous.resetsAt
        && !sameRefill(sample.resetsAt, previous.resetsAt, minutes);
      const reset = moved || sample.percent < previous.percent;
      added = reset ? sample.percent : Math.max(0, sample.percent - previous.percent);
    }
    byDay.set(date, (byDay.get(date) ?? 0) + added);
    previous = sample;
  }
  return [...byDay.entries()].map(([date, percent]) => ({
    date,
    percent: Math.round(percent * 10) / 10,
  }));
}

/** The limit the days are counted on. */
export function longestLimit(limits) {
  const sized = (limits ?? []).filter((limit) => Number.isFinite(limit?.minutes));
  if (sized.length === 0) return undefined;
  return sized.reduce((best, limit) => {
    if (limit.minutes > best.minutes) return limit;
    if (limit.minutes < best.minutes) return best;
    return Date.parse(limit.resetsAt ?? 0) > Date.parse(best.resetsAt ?? 0) ? limit : best;
  });
}

/**
 * One reading an hour per limit, kept 35 days, under `<gateHome>/usage/`.
 * The file is mode 0600 and written atomically. It holds percents and reset
 * times only.
 */
export function createUsageHistory({
  gateHome,
  now = () => new Date(),
  write = writeFileAtomic,
  read = readJsonFile,
} = {}) {
  const path = join(gateHome, 'usage', 'readings.json');

  async function load() {
    const result = await read(path);
    // A damaged file is left as it is. Treating it as empty would erase it
    // on the next reading.
    if (result.state === 'corrupt') return null;
    const limits = result.state === 'ok' && result.value?.limits && typeof result.value.limits === 'object'
      ? result.value.limits
      : {};
    return { version: 1, limits };
  }

  async function save(data) {
    await mkdir(join(gateHome, 'usage'), { recursive: true });
    await write(path, JSON.stringify(data), { mode: 0o600, encoding: 'utf8' });
  }

  return {
    async record(plan) {
      if (!plan || plan.state !== 'ok' || !Array.isArray(plan.limits)) return;
      const data = await load();
      if (!data) return;
      const at = now().toISOString();
      const atMs = Date.parse(at);
      let changed = false;
      for (const limit of plan.limits) {
        if (typeof limit?.id !== 'string' || typeof limit.percent !== 'number') continue;
        const key = `${plan.id}:${limit.id}`;
        const list = Array.isArray(data.limits[key]) ? data.limits[key] : [];
        const kept = list.filter((sample) => Number.isFinite(Date.parse(sample?.at)) && atMs - Date.parse(sample.at) <= RETAIN_MS);
        const last = kept[kept.length - 1];
        const due = !last || atMs - Date.parse(last.at) >= HOUR_MS;
        if (due) {
          kept.push({
            at,
            percent: limit.percent,
            ...(typeof limit.resetsAt === 'string' ? { resetsAt: limit.resetsAt } : {}),
            ...(Number.isFinite(limit.minutes) ? { minutes: limit.minutes } : {}),
          });
          changed = true;
        } else if (kept.length !== list.length) {
          changed = true;
        }
        data.limits[key] = kept;
      }
      if (changed) await save(data);
    },

    /** Share added per local day for this plan's longest limit. Absent until a reading exists. */
    async days(plan) {
      const limit = longestLimit(plan?.limits);
      if (!limit || !plan?.id) return undefined;
      const data = await load();
      if (!data) return undefined;
      const samples = data.limits[`${plan.id}:${limit.id}`];
      if (!Array.isArray(samples) || samples.length === 0) return undefined;
      return percentAddedByDay(samples);
    },
  };
}
