const ORDER = ['chatgpt', 'claude', 'opencode-go', 'grok', 'antigravity'];

function clampPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, value));
}

/** A limit the phone may see. Anything else on the reader result is dropped. */
function publicLimit(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const percent = clampPercent(raw.percent);
  if (typeof raw.id !== 'string' || typeof raw.name !== 'string' || percent == null) return null;
  const limit = {
    id: raw.id,
    name: raw.name,
    percent,
    out: raw.out === true || percent >= 100,
  };
  if (typeof raw.minutes === 'number' && Number.isFinite(raw.minutes)) limit.minutes = raw.minutes;
  if (typeof raw.startsAt === 'string') limit.startsAt = raw.startsAt;
  if (typeof raw.resetsAt === 'string') limit.resetsAt = raw.resetsAt;
  if (typeof raw.group === 'string' && raw.group.trim()) limit.group = raw.group.trim();
  return limit;
}

function publicDays(days) {
  if (!Array.isArray(days) || days.length === 0) return undefined;
  const clean = [];
  for (const day of days) {
    if (!day || typeof day.date !== 'string' || typeof day.percent !== 'number' || !Number.isFinite(day.percent)) continue;
    clean.push({ date: day.date, percent: day.percent });
  }
  return clean.length > 0 ? clean : undefined;
}

function publicPlan(raw, readAt) {
  if (!raw || typeof raw.id !== 'string') return null;
  if (raw.state !== 'ok' && raw.state !== 'signed-out' && raw.state !== 'unavailable') return null;
  const limits = raw.state === 'ok' && Array.isArray(raw.limits)
    ? raw.limits.map(publicLimit).filter(Boolean)
    : [];
  const plan = { id: raw.id, state: raw.state, readAt, limits };
  if (raw.state === 'ok' && typeof raw.plan === 'string' && raw.plan.trim()) plan.plan = raw.plan.trim();
  return plan;
}

/**
 * Read every linked plan.
 *
 * One read at a time per plan, shared by callers. The answer is reused for
 * `cacheMs`. `fresh` skips that, and itself at most once per `freshMinMs`.
 * A reader that throws or times out keeps that plan's last good numbers and
 * their own `readAt`. A plan the reader leaves off (`null`) is omitted.
 * Nothing but the public fields is returned, logged or stored.
 */
export function createUsageService({
  readers = {},
  history = null,
  now = () => new Date(),
  timeoutMs = 15_000,
  cacheMs = 60_000,
  freshMinMs = 10_000,
} = {}) {
  const lastGood = new Map();
  const inflight = new Map();
  let cache = null;
  let pending = null;
  let lastFreshAt = 0;

  function readAt() {
    return now().toISOString();
  }

  function readOne(id) {
    const existing = inflight.get(id);
    if (existing) return existing;
    const controller = new AbortController();
    let timer;
    let work;
    work = (async () => {
      const reader = readers[id];
      if (typeof reader !== 'function') return null;
      try {
        const result = await Promise.race([
          Promise.resolve().then(() => reader({ signal: controller.signal })),
          new Promise((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(Object.assign(new Error('usage read timed out'), { code: 'usage_timeout' }));
            }, timeoutMs);
            timer.unref?.();
          }),
        ]);
        if (result == null) {
          lastGood.delete(id);
          return null;
        }
        const stamped = readAt();
        if (result.state === 'ok') {
          const plan = publicPlan(result, stamped);
          if (!plan || plan.limits.length === 0) {
            const kept = lastGood.get(id);
            return kept ?? publicPlan({ id, state: 'unavailable', limits: [] }, stamped);
          }
          lastGood.set(id, plan);
          await history?.record?.(plan).catch(() => undefined);
          const days = publicDays(await history?.days?.(plan).catch(() => undefined));
          if (days) plan.days = days;
          return plan;
        }
        if (result.state === 'signed-out') {
          lastGood.delete(id);
          return publicPlan({ id, state: 'signed-out', limits: [] }, stamped);
        }
        const kept = lastGood.get(id);
        if (kept) return kept;
        return publicPlan({ id, state: 'unavailable', limits: [] }, stamped);
      } catch {
        const kept = lastGood.get(id);
        if (kept) return kept;
        return publicPlan({ id, state: 'unavailable', limits: [] }, readAt());
      } finally {
        clearTimeout(timer);
      }
    })().finally(() => {
      if (inflight.get(id) === work) inflight.delete(id);
    });
    inflight.set(id, work);
    return work;
  }

  function collect() {
    const at = readAt();
    return Promise.all(ORDER.map((id) => readOne(id))).then((results) => ({
      readAt: at,
      plans: results.filter(Boolean),
    }));
  }

  function read({ fresh = false } = {}) {
    const t = now().getTime();
    const freshAllowed = fresh === true && t - lastFreshAt >= freshMinMs;
    if (cache && t - cache.at < cacheMs && !freshAllowed) return cache.body;
    if (pending) return pending;
    if (freshAllowed) lastFreshAt = t;
    const started = t;
    pending = collect().then((body) => {
      cache = { at: started, body };
      return body;
    }).finally(() => {
      pending = null;
    });
    return pending;
  }

  return {
    read,
    /** The last shared answer, or null. Does not start a read. */
    peek() {
      return cache?.body ?? null;
    },
  };
}
