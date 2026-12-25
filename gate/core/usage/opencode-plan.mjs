const USAGE_URL = 'https://opencode.ai/inference/go/v1/usage';

const KNOWN = {
  rolling: { name: '5 hours', minutes: 300 },
  weekly: { name: 'Week', minutes: 7 * 24 * 60 },
  monthly: { name: 'Month', calendarMonth: true },
};

function blank(plan) {
  return { id: 'opencode-go', state: plan?.state === 'signed-out' ? 'signed-out' : 'unavailable', limits: [] };
}

function clampPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, value));
}

function titleFromKey(key) {
  const words = String(key).replace(/[_-]+/g, ' ').trim();
  if (!words) return 'Limit';
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The instant one calendar month before `iso`, in UTC.
 * A day the previous month does not have (31 January) lands on that month's last day.
 */
export function oneCalendarMonthBefore(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return undefined;
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() - 1);
  if (date.getUTCDate() !== day) date.setUTCDate(0);
  return date.toISOString();
}

function limitFrom(id, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const percent = clampPercent(raw.percent);
  if (percent == null) return null;
  const known = KNOWN[id];
  const resetsAt = typeof raw.resetsAt === 'string' && !Number.isNaN(Date.parse(raw.resetsAt))
    ? new Date(raw.resetsAt).toISOString()
    : undefined;
  let minutes = known?.minutes;
  let startsAt;
  if (known?.calendarMonth && resetsAt) {
    startsAt = oneCalendarMonthBefore(resetsAt);
    if (startsAt) minutes = Math.round((Date.parse(resetsAt) - Date.parse(startsAt)) / 60_000);
  } else if (resetsAt && minutes != null) {
    startsAt = new Date(Date.parse(resetsAt) - minutes * 60_000).toISOString();
  }
  const out = raw.status === 'rate-limited' || percent >= 100;
  return {
    id,
    name: known?.name ?? titleFromKey(id),
    percent,
    ...(minutes != null ? { minutes } : {}),
    ...(startsAt ? { startsAt } : {}),
    ...(resetsAt ? { resetsAt } : {}),
    out,
  };
}

export function parseOpenCodeUsage(payload) {
  const usage = payload?.usage;
  if (!usage || typeof usage !== 'object') return blank();
  const limits = [];
  for (const [id, raw] of Object.entries(usage)) {
    const limit = limitFrom(id, raw);
    if (limit) limits.push(limit);
  }
  if (limits.length === 0) return blank();
  return { id: 'opencode-go', state: 'ok', limits };
}

/**
 * Read OpenCode Go. No key, and a 403 (this key has no Go plan), leave the
 * plan off. 401 is signed out. Redirects are not followed.
 * The key is sent to opencode.ai and nowhere else.
 */
export async function readOpenCodePlan({ apiKey, fetchImpl = globalThis.fetch, signal } = {}) {
  if (typeof apiKey !== 'string' || apiKey.trim() === '') return null;
  if (signal?.aborted) return blank();
  let response;
  try {
    response = await fetchImpl(USAGE_URL, {
      method: 'GET',
      redirect: 'manual',
      signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
    });
  } catch {
    return blank();
  }
  if (response.status === 401) return blank({ state: 'signed-out' });
  if (response.status === 403) return null;
  if (response.status >= 300 && response.status < 400) return blank();
  if (!response.ok) return blank();
  try {
    return parseOpenCodeUsage(await response.json());
  } catch {
    return blank();
  }
}
