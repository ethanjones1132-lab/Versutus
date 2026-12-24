import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { join } from 'node:path';

import { readJsonFile, writeFileAtomic } from './atomic-file.mjs';

/**
 * Who this Gate is, as told to paired phones: an id that stays the same over
 * restarts, so a phone can tell that two saved addresses lead to one Gate, and
 * the PC's own name. Told over authenticated routes and the encrypted relay
 * channel only, never in the public manifest.
 */

// Two callers on a fresh home must not each make an id of their own.
const loading = new Map();

async function load(path) {
  const stored = await readJsonFile(path);
  if (/^[0-9a-f]{32}$/.test(stored.value?.gateId)) return stored.value.gateId;
  // A file that could not be read is not a damaged one: keep the id it holds.
  if (stored.error?.code) throw stored.error;
  const gateId = randomBytes(16).toString('hex');
  await writeFileAtomic(path, JSON.stringify({ gateId }, null, 2), { encoding: 'utf8', mode: 0o600 });
  return gateId;
}

/** The PC's own name. */
export const gateHostName = () => hostname();

/** @returns {Promise<{ host: string, gateId: string }>} */
export async function loadGateIdentity(gateHome) {
  const path = join(gateHome, 'gate-id.json');
  if (!loading.has(path)) loading.set(path, load(path).finally(() => loading.delete(path)));
  return { host: gateHostName(), gateId: await loading.get(path) };
}
