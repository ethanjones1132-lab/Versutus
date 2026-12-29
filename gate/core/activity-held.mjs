/**
 * Hermes chat lists for `/v1/activity`, answered from the Gate's own copy of
 * them (session-index.mjs). Asking Hermes costs 3-38 s a Bot against a large
 * `state.db`, and the page waited for every Bot.
 *
 * A copy older than `staleMs` is still the answer: the newer rows are read
 * behind it and the answer says so. A copy that does not reach back to `since`
 * is not used, because it would pass part of the day off as all of it.
 */
import { sessionActivityAt } from './activity.mjs';
import { readBotScopedRows } from './bot-scoped-read.mjs';
import { sessionIndexKey } from './session-index.mjs';

/** Background reads open at once, so a large roster does not pile onto Hermes. */
const AT_ONCE = 4;

export function createHeldActivity({ index, staleMs, refreshTimeoutMs }) {
  const queued = new Set();
  const failed = new Set();
  const turns = [];
  let running = 0;

  async function inTurn(work) {
    while (running >= AT_ONCE) await new Promise((resolve) => turns.push(resolve));
    running += 1;
    try {
      return await work();
    } finally {
      running -= 1;
      turns.shift()?.();
    }
  }

  async function rowsFor({ target, key, since, limit, report }) {
    const held = await index.get(key);
    // `fetchedLimit` 0 is a copy no list ever filled.
    const covered = held?.fetchedLimit > 0
      && (held.sessions.length < held.fetchedLimit
        || held.sessions.some((row) => sessionActivityAt(row) < since));
    const refresh = () => index.refresh(
      key,
      (asked) => target.listSessions(asked, { timeoutMs: refreshTimeoutMs }),
      { limit: covered ? held.fetchedLimit : Math.min(limit, index.maxRows) },
    ).then(
      (filled) => { failed.delete(key); return filled; },
      (error) => { failed.add(key); throw error; },
    );
    if (!covered) return (await refresh()).sessions;
    if (Date.now() - held.refreshedAt > staleMs) {
      // After a failure the next read still tries, but claims no read in hand.
      if (failed.has(key)) report.behind = true;
      else report.reading = true;
      if (!queued.has(key)) {
        queued.add(key);
        void inTurn(refresh).catch(() => undefined).finally(() => queued.delete(key));
      }
    }
    return held.sessions;
  }

  /** The backend as `readBotScopedRows` sees it, with each list read from the copy. */
  function throughCopy(backend, shared, botId) {
    const { environmentId } = shared;
    return {
      ...(typeof backend.listBots === 'function' ? { listBots: () => backend.listBots() } : {}),
      ...(typeof backend.forBot === 'function'
        ? { forBot: async (id) => throughCopy(await backend.forBot(id), shared, id) }
        : {}),
      listSessions: (limit) => rowsFor({
        ...shared, target: backend, key: sessionIndexKey(environmentId, botId), limit,
      }),
    };
  }

  return {
    async read({ backend, environmentId, since, limit }) {
      const report = { reading: false, behind: false };
      const result = await readBotScopedRows({
        backend: throughCopy(backend, { environmentId, since, report }),
        method: 'listSessions',
        limit,
      });
      return {
        rows: result.rows,
        errors: report.behind ? [...result.errors, 'Newer chats could not be read'] : result.errors,
        ...(report.reading ? { reading: true } : {}),
      };
    },
  };
}
