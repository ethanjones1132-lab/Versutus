import { briefWords, localParts } from '../brief/brief.mjs';
import { isValidRecordId } from '../record-id.mjs';
import { createAlertStore } from './store.mjs';
import { CHECK_MS, GAP_MS, newHermes, stepHermes, recentTries, shouldTry } from './watch.mjs';
import { dueBetween, stepRoutines } from './routines.mjs';
import { phoneFor, suppressNotices, tellPhone } from './notices.mjs';

const ROUTINE_MS = 5 * CHECK_MS;
const SWITCHES = ['hermes', 'failed', 'missed'];
/** The brief's starting time, 7:00, and how late a slept-through one still goes. */
const BRIEF_AT = 7 * 60;
const BRIEF_WINDOW = 4 * 60;

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function briefOf(phone) {
  return { on: phone?.brief?.on === true, at: Number.isInteger(phone?.brief?.at) ? phone.brief.at : BRIEF_AT };
}

export function createAlerts({
  gateHome, listEnvironments, manager, readRoutines, phones, notify,
  composeBrief, now = Date.now, setTimer = setInterval, clearTimer = clearInterval,
}) {
  const store = createAlertStore({ gateHome });
  /** What a phone is told about its choices; the brief only where it can be written. */
  const settings = (state, phone) => ({
    hermes: phone?.hermes ?? true, failed: phone?.failed ?? true, missed: phone?.missed ?? true,
    finished: phone?.finished ?? [], autoStart: state?.autoStart ?? false,
    ...(composeBrief ? { brief: briefOf(phone) } : {}),
  });
  let timer = null;
  let ticking = null;
  let lastTickAt = null;
  let runningSince = null;
  const lastReads = new Map();
  let lastScheduledReadAt = null;
  let cachedNow = null;

  async function hermesEntries() {
    return (await listEnvironments()).filter((entry) => entry.enabled && entry.adapterId === 'hermes');
  }

  async function checking() {
    const at = now();
    const gap = lastTickAt === null || at - lastTickAt > GAP_MS || at < lastTickAt;
    if (gap) runningSince = at;
    const starting = [];
    const state = await store.update(async (state) => {
      const entries = await hermesEntries();
      const only = new Set();
      for (const entry of entries) {
        const previous = state.hermes[entry.id] ?? newHermes();
        const up = await manager.isAnswering(entry.id);
        const next = stepHermes(gap ? { ...previous, lastCheckAt: null } : previous, { answering: up, now: at });
        if (up) {
          if (gap || previous.upSince === null || !lastReads.has(entry.id)
            || at - lastReads.get(entry.id) >= ROUTINE_MS) only.add(entry.id);
          if (previous.stopped) next.backDue = dueBetween(state.routines, entry.id, previous.lastUpAt, at);
        }
        if (state.autoStart && !up && !manager.isStarting(entry.id)) {
          const tries = recentTries(next, at);
          if (shouldTry(next, at)) {
            next.tries = [...tries, at];
            starting.push(entry.id);
          } else if (next.downFrom !== null && at - next.downFrom >= 2 * CHECK_MS && tries.length >= 3) {
            next.wontStart = true;
          }
        }
        state.hermes[entry.id] = next;
      }
      for (const id of Object.keys(state.hermes)) {
        if (!entries.some((entry) => entry.id === id)) {
          delete state.hermes[id];
          lastReads.delete(id);
        }
      }
      const scheduled = gap || lastScheduledReadAt === null || at - lastScheduledReadAt >= ROUTINE_MS;
      if (scheduled || only.size) {
        const result = await readRoutines({ only, scheduled }).catch(() => null);
        if (result) {
          const upSince = {};
          for (const entry of result.backends) {
            const seen = state.hermes[entry.id];
            upSince[entry.id] = seen ? seen.upSince : runningSince;
          }
          const previous = state.routines;
          state.routines = stepRoutines(previous, { rows: result.routines, coverage: result.backends, upSince, now: at });
          // The first sight of a routine is a baseline, including a home that
          // could not be read on the first day.
          for (const phone of Object.values(state.phones)) {
            suppressNotices(state, phone, at, (notice) => notice.key && (
              !Object.hasOwn(previous, notice.key)
              || (notice.kind === 'failed' && previous[notice.key].pausedFailureAt === notice.at)
            ));
          }
          for (const id of only) lastReads.set(id, at);
          if (scheduled) lastScheduledReadAt = at;
        }
      }
    });
    if (!state) return;
    for (const id of starting) {
      void manager.start(id).catch(() => {});
    }
    lastTickAt = at;
    cachedNow = null;
    const ids = await phones.listRegistered();
    for (const id of new Set([...ids, ...Object.keys(state.phones)])) {
      const row = await phones.get(id);
      await store.update((current) => tellPhone(current, id, row, { notify, now: at }));
    }
    await sendBriefs();
  }

  /** The brief as of now, from the routines this service last read. */
  async function brief(phoneId, timezone) {
    if (!composeBrief) fail(404, 'This PC cannot write a brief.');
    const state = await store.read();
    const zone = timezone || (await phones.get(phoneId))?.timezone;
    const { hermes } = await readNow();
    return composeBrief({
      now: now(), timezone: zone, phoneId, routines: state?.routines ?? null,
      hermes: hermes.map((entry) => ({ id: entry.id, label: entry.label, down: entry.state === 'down', since: entry.since })),
    });
  }

  async function sendBriefs() {
    if (!composeBrief) return;
    const state = await store.read();
    for (const [id, phone] of Object.entries(state?.phones ?? {})) {
      if (!phone.brief?.on) continue;
      try {
        const row = await phones.get(id);
        if (row?.enabled !== true) continue;
        const today = localParts(now(), row.timezone);
        const { sent, skip } = phone.brief;
        const late = today.minutes - briefOf(phone).at;
        if (sent === today.date || skip === today.date || late < 0 || late >= BRIEF_WINDOW) continue;
        const result = await notify({
          trigger: 'alert', deviceId: id, noticeId: `brief:${today.date}`,
          ...briefWords(await brief(id, row.timezone)), open: { kind: 'brief' },
        });
        if (result?.ok && result.sent > 0) {
          await store.update((current) => {
            const saved = current.phones[id]?.brief;
            if (saved) saved.sent = today.date;
          });
        }
      } catch { /* held, failed or unreadable: tried again at the next check */ }
    }
  }

  function tick() {
    if (!ticking) ticking = checking().catch(() => {}).finally(() => { ticking = null; });
    return ticking;
  }

  async function readNow() {
    const state = await store.read();
    const entries = await hermesEntries();
    const hermes = await Promise.all(entries.map(async ({ id, label }) => {
      const saved = state?.hermes[id];
      // An ordinary request also counts as starting while it checks a healthy
      // Hermes, so an answer comes first.
      const starting = manager.isStarting(id);
      const status = await manager.isAnswering(id) ? 'up' : starting ? 'starting' : 'down';
      const since = status === 'up' ? saved?.upSince : saved?.lastUpAt;
      return { id, label, state: status, ...(since != null ? { since } : {}),
        due: since != null && status !== 'up' ? dueBetween(state.routines, id, since, now()) : 0,
        wontStart: saved?.wontStart ?? false };
    }));
    const missed = Object.entries(state?.routines ?? {}).filter(([, row]) => row.missedDue != null)
      .map(([key, row]) => ({ key, due: row.missedDue }));
    // A file that cannot be read stops every check: said here, or nothing says it.
    return { hermes, missed, ...(state ? {} : { unreadable: true }) };
  }

  async function savedChange(fn) {
    const state = await store.update(fn);
    if (!state) fail(500, 'Could not save alerts');
    return state;
  }

  return {
    brief,
    async setBrief(id, body) {
      if (!composeBrief) fail(404, 'This PC cannot write a brief.');
      const { on, at } = body ?? {};
      if (typeof on !== 'boolean' || !Number.isInteger(at) || at < 0 || at >= 24 * 60) fail(400, 'Choose on or off and a time.');
      const today = localParts(now(), (await phones.get(id))?.timezone);
      const state = await savedChange((state) => {
        const phone = phoneFor(state, id, now());
        phone.brief = {
          on, at,
          ...(phone.brief?.sent ? { sent: phone.brief.sent } : {}),
          // Chosen after today's time: the first one is tomorrow's.
          ...(today.minutes >= at ? { skip: today.date } : {}),
        };
      });
      return settings(state, state.phones[id]);
    },
    start() {
      if (timer !== null) return;
      timer = setTimer(() => { void tick(); }, CHECK_MS);
      timer?.unref?.();
    },
    async stop() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      await ticking;
    },
    tick,
    now() {
      const at = now();
      if (!cachedNow || at - cachedNow.at >= 2_000 || at < cachedNow.at) {
        cachedNow = { at, result: readNow() };
      }
      return cachedNow.result;
    },
    async get(id) {
      const state = await store.read();
      // The defaults would claim switches nobody set, on alerts that are stopped.
      if (!state) fail(500, 'Could not read alerts');
      return settings(state, state.phones[id]);
    },
    async put(id, body) {
      if (!SWITCHES.every((key) => typeof body?.[key] === 'boolean')) fail(400, 'Choose on or off for each notice.');
      const state = await savedChange((state) => {
        const phone = phoneFor(state, id, now());
        for (const key of SWITCHES) {
          if (phone[key] !== body[key]) suppressNotices(state, phone, now(), (notice) => key === 'hermes' ? !notice.key : notice.kind === key);
          phone[key] = body[key];
        }
      });
      return settings(state, state.phones[id]);
    },
    async setFinished(id, body) {
      const { key, on } = body ?? {};
      const parts = typeof key === 'string' ? key.split(':') : [];
      if (parts[0] !== 'backend' || ![3, 4].includes(parts.length) || !parts.slice(1).every(isValidRecordId)
        || typeof on !== 'boolean') fail(400, 'Choose a routine and on or off.');
      const state = await savedChange((state) => {
        const phone = phoneFor(state, id, now());
        if (phone.finished.includes(key) !== on) suppressNotices(state, phone, now(), (notice) => notice.kind === 'finished' && notice.key === key);
        phone.finished = on ? [...new Set([...phone.finished, key])] : phone.finished.filter((item) => item !== key);
      });
      return settings(state, state.phones[id]);
    },
    async setAutoStart(body) {
      const on = body?.on;
      if (typeof on !== 'boolean') fail(400, 'Choose on or off.');
      const state = await savedChange((state) => {
        state.autoStart = on;
        // "Won't start" is about the Gate's own tries; with those off it says nothing true.
        if (!on) for (const hermes of Object.values(state.hermes)) hermes.wontStart = false;
      });
      return { autoStart: state.autoStart };
    },
    async startHermes(id) {
      if (!(await hermesEntries()).some((entry) => entry.id === id)) fail(404, 'That Hermes is not on this PC.');
      cachedNow = null;
      void manager.start(id).catch(() => {});
      const cleared = store.update((state) => {
        if (Object.hasOwn(state.hermes, id)) state.hermes[id].wontStart = false;
      });
      if (ticking) void cleared.catch(() => {});
      else await cleared.catch(() => {});
    },
  };
}
