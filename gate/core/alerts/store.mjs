import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readJsonFile, writeFileAtomic } from '../atomic-file.mjs';

export function emptyState() {
  return { version: 1, autoStart: false, hermes: {}, routines: {}, phones: {} };
}

function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

export function createAlertStore({ gateHome }) {
  const dir = join(gateHome, 'alerts');
  const path = join(dir, 'state.json');
  let tail = Promise.resolve();

  async function read() {
    const result = await readJsonFile(path);
    if (result.state === 'missing') return emptyState();
    const state = result.value;
    if (result.state !== 'ok' || state?.version !== 1 || typeof state.autoStart !== 'boolean'
      || !record(state.hermes) || !record(state.routines) || !record(state.phones)
      || !Object.values(state.phones).every((phone) => record(phone) && record(phone.told)
        && Array.isArray(phone.held) && Array.isArray(phone.finished)
        && (phone.owed === undefined || record(phone.owed)))) return null;
    return state;
  }

  function update(fn) {
    const run = tail.then(async () => {
      const state = await read();
      if (!state) return null;
      const changed = await fn(state);
      const next = changed?.version === 1 ? changed : state;
      await mkdir(dir, { recursive: true });
      await writeFileAtomic(path, JSON.stringify(next), { mode: 0o600, encoding: 'utf8' });
      return next;
    });
    tail = run.then(() => undefined, () => undefined);
    return run;
  }

  return { read, update };
}
