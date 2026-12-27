import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

import { readJsonFile, writeFileAtomic } from '../atomic-file.mjs';

const COPY_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Copies waiting for their first message.
 *
 * Claude Code's fork happens on the first turn, not when the copy is offered,
 * so the link from copy id to source id must survive a Gate restart. A row is
 * dropped once the copy has its own transcript, or after 30 days.
 */
export function createCopies({ file, now = Date.now } = {}) {
  const memory = new Map();
  const load = async () => {
    if (!file) return [...memory.entries()];
    const { state, value } = await readJsonFile(file);
    if (state !== 'ok' || !value || typeof value !== 'object' || Array.isArray(value)) return [];
    const rows = Object.entries(value).filter(([, row]) => row && typeof row.from === 'string');
    memory.clear();
    for (const [id, row] of rows) memory.set(id, row);
    return rows;
  };
  const save = async (rows) => {
    if (!file) return;
    await mkdir(dirname(file), { recursive: true });
    const object = Object.fromEntries(rows);
    await writeFileAtomic(file, JSON.stringify(object), { mode: 0o600 });
  };
  const live = (rows) => {
    const at = typeof now === 'function' ? now() : now;
    return rows.filter(([, row]) => at - (row.at ?? at) <= COPY_TTL_MS);
  };

  return {
    /** Synchronous look-up from the hydrated in-memory copy, used before spawn. */
    peek(copyId) {
      return memory.get(copyId) ?? null;
    },
    async register(copyId, row) {
      const rows = live(await load()).filter(([id]) => id !== copyId);
      rows.push([copyId, { ...row, at: typeof now === 'function' ? now() : now }]);
      await save(rows);
      memory.set(copyId, rows.at(-1)[1]);
      return rows.at(-1)[1];
    },
    async get(copyId) {
      const found = await load();
      return live(found).find(([id]) => id === copyId)?.[1] ?? null;
    },
    async list() {
      return Object.fromEntries(live(await load()));
    },
    async forget(copyId) {
      const rows = (await load()).filter(([id]) => id !== copyId);
      await save(rows);
      memory.delete(copyId);
    },
  };
}
