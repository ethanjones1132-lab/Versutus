import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readJsonFile, writeFileAtomic } from '../atomic-file.mjs';

function validRow(row) {
  return row && typeof row.id === 'string' && typeof row.routine === 'string'
    && typeof row.name === 'string' && Number.isFinite(row.startedAt)
    && ['finished', 'failed', 'cut-off', 'stopped'].includes(row.end);
}

/**
 * The durable list of routine results: `<gateHome>/results/index.json`.
 *
 * A malformed file is never overwritten with an empty state: `read` returns
 * `null` so the caller can report `unreadable: 1` and leave the damaged bytes
 * for the operator to inspect. Every write goes through `writeFileAtomic` and
 * is serialized so two passes cannot interleave a read and a rename.
 */
export function createResultsStore({ gateHome }) {
  const dir = join(gateHome, 'results');
  const path = join(dir, 'index.json');
  let tail = Promise.resolve();

  async function read() {
    const result = await readJsonFile(path);
    if (result.state === 'missing') return { version: 1, homes: {}, rows: [] };
    if (result.state !== 'ok' || result.value?.version !== 1
      || !result.value.homes || typeof result.value.homes !== 'object' || Array.isArray(result.value.homes)
      || !Array.isArray(result.value.rows) || !result.value.rows.every(validRow)) return null;
    return result.value;
  }

  function update(fn) {
    const run = tail.then(async () => {
      const state = await read();
      if (!state) return null;
      const before = JSON.stringify(state);
      const next = (await fn(state)) ?? state;
      const after = JSON.stringify(next);
      // The list is read on every look at Routines, and most looks change nothing.
      if (after === before) return next;
      await mkdir(dir, { recursive: true });
      await writeFileAtomic(path, after, { encoding: 'utf8', mode: 0o600 });
      return next;
    });
    tail = run.then(() => undefined, () => undefined);
    return run;
  }

  return { read, update, path };
}
