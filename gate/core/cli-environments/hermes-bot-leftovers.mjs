// Clearing up after a Bot that failed halfway (hermes.mjs createBot). Deleting
// something that is not ours is the danger here, so a folder is removed only
// when the create that asked saw nothing under that name beforehand, and it is
// still a real folder directly inside profilesHome/profiles.

import { lstat, readdir, realpath, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

const RETRY_DELAYS_MS = [200, 500, 1_000, 2_000];
/** Past this, what is under the name is too likely to be someone's by now. */
const REMEMBERED_MS = 5 * 60_000;

/** One create per name at a time, across every backend instance. */
const queues = new Map();
/** Folders a failed create could not remove, for this Gate run: path -> { identity, since, failedAt }. */
const leftovers = new Map();

const keyOf = (profilesHome, id) => join(resolve(profilesHome), 'profiles', id).toLowerCase();

export function oneAtATime(profilesHome, id, work) {
  const key = keyOf(profilesHome, id);
  const run = (queues.get(key) ?? Promise.resolve()).then(work);
  const tail = run.catch(() => undefined).then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  queues.set(key, tail);
  return run;
}

/** null when nothing is there; anything else, or unreadable, counts as something. */
async function identify(path) {
  try {
    const stats = await lstat(path, { bigint: true });
    // The file id too: NTFS hands a folder remade within seconds the old
    // one's creation time.
    return `${stats.ino}:${stats.birthtimeNs}`;
  } catch (error) {
    return error?.code === 'ENOENT' ? null : 'unreadable';
  }
}

/** Whether anything at or under path was made or written after `time`. Unreadable counts. */
async function touchedSince(path, time) {
  try {
    const stats = await lstat(path);
    if (stats.mtimeMs > time || stats.birthtimeMs > time) return true;
    if (!stats.isDirectory()) return false;
    for (const name of await readdir(path)) {
      if (await touchedSince(join(path, name), time)) return true;
    }
    return false;
  } catch (error) {
    return error?.code !== 'ENOENT';
  }
}

export async function nothingThere(profilesHome, id) {
  return (await identify(join(profilesHome, 'profiles', id))) === null;
}

/** A real folder, not a link or junction, whose parent is profiles itself. */
async function isOwnFolder(profilesHome, id) {
  const root = join(profilesHome, 'profiles');
  const path = join(root, id);
  if (!(await lstat(path)).isDirectory()) return false;
  const [realRoot, real] = await Promise.all([realpath(root), realpath(path)]);
  return dirname(real) === realRoot && basename(real).toLowerCase() === id.toLowerCase();
}

/**
 * Remove the folder of a failed create, trying again while Windows still holds
 * a file open. One that stays is remembered for the next create of that name.
 */
export async function removeLeftover(profilesHome, id, { rmImpl = rm, delaysMs = RETRY_DELAYS_MS, now = Date.now, since } = {}) {
  const path = join(profilesHome, 'profiles', id);
  const key = keyOf(profilesHome, id);
  for (let attempt = 0; ; attempt += 1) {
    try {
      if (!(await isOwnFolder(profilesHome, id))) break;
      await rmImpl(path, { recursive: true, force: true });
      break;
    } catch (error) {
      if (error?.code === 'ENOENT') break;
      if (attempt >= delaysMs.length) {
        const identity = await identify(path);
        // `since` keeps the first failure's age across later tries.
        const failedAt = now();
        if (identity) leftovers.set(key, { identity, since: since ?? failedAt, failedAt });
        return;
      }
      await new Promise((done) => setTimeout(done, delaysMs[attempt]));
    }
  }
  leftovers.delete(key);
}

/** Before a create: clear what an earlier one left, if it is still that folder. */
export async function clearRememberedLeftover(profilesHome, id, options) {
  const key = keyOf(profilesHome, id);
  const remembered = leftovers.get(key);
  if (!remembered) return;
  const path = join(profilesHome, 'profiles', id);
  const now = options?.now ?? Date.now;
  if (now() - remembered.since > REMEMBERED_MS
    || (await identify(path)) !== remembered.identity
    || (await touchedSince(path, remembered.failedAt))) {
    leftovers.delete(key);
    return;
  }
  await removeLeftover(profilesHome, id, { ...options, since: remembered.since });
}
