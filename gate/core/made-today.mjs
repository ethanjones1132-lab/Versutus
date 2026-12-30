/**
 * Files that changed while a Bot or tool was working, for the Tools page.
 *
 * The Gate cannot see who wrote a file, only when it changed. So at the end of
 * each turn it looks in that turn's folder for files modified since the turn
 * began, and keeps where, who was working and when: never the contents. A Bot
 * reports no folder of its own, so for one it looks in the phone's My folders.
 *
 * Only files the phone could already open through Files are kept or listed.
 */

import { lstat, mkdir, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

import { readJsonFile, writeFileAtomic } from './atomic-file.mjs';

export const MAX_PER_TURN = 50;
export const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_KEPT = 500;
/** A tool may work in a huge folder; the look stops rather than run on. */
const MAX_LOOKED_AT = 20_000;
/** Windows stamps files from a coarser clock than Date.now(). */
const STAMP_SLACK_MS = 100;
/** Build output and plumbing, besides every name that starts with a dot. */
const SKIPPED = new Set([
  'node_modules', '__pycache__', 'venv', 'dist', 'build', 'target', 'coverage', 'obj',
  'appdata', '$recycle.bin', 'system volume information',
]);

/** `path` inside `root`, written with forward slashes; null when it is not inside. */
function inside(root, path) {
  const rel = relative(root, path);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

// Breadth first, so what is near the top is seen before the cap. A link or
// junction is neither a file nor a folder here, so it is never followed.
async function changedSince(folder, since) {
  const found = [];
  const queue = [folder];
  let looked = 0;
  for (let next = 0; next < queue.length && looked < MAX_LOOKED_AT; next += 1) {
    const entries = await readdir(queue[next], { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      looked += 1;
      if (looked > MAX_LOOKED_AT) break;
      const name = entry.name;
      if (name.startsWith('.') || SKIPPED.has(name.toLowerCase())) continue;
      const full = join(queue[next], name);
      if (entry.isDirectory()) queue.push(full);
      else if (entry.isFile()) {
        const info = await lstat(full).catch(() => null);
        if (info && info.mtimeMs >= since - STAMP_SLACK_MS) {
          found.push({ full, name, at: Math.round(info.mtimeMs), size: info.size });
        }
      }
    }
  }
  return found;
}

/**
 * @param {object} options
 * @param {string} options.gateHome
 * @param {Function} options.places  async (environmentId, owner) =>
 *   { label, roots, mine }, each a list of { environmentId, root, path }
 */
export function createMadeToday({ gateHome, places, now = Date.now }) {
  const file = join(gateHome, 'made-today.json');
  let queue = Promise.resolve();

  const kept = async () => {
    const { value } = await readJsonFile(file);
    return (Array.isArray(value) ? value : []).filter((entry) => now() - entry.at < KEEP_MS);
  };

  async function record({ environmentId, botId, owner, workFolder, since }) {
    const { label, roots, mine } = await places(environmentId, owner);
    const openable = [];
    for (const place of [...roots, ...mine]) {
      const real = await realpath(place.path).catch(() => null);
      if (real) openable.push({ ...place, real });
    }
    const changed = [];
    for (const folder of workFolder ? [workFolder] : mine.map((place) => place.path)) {
      const real = await realpath(folder).catch(() => null);
      if (real) changed.push(...(await changedSince(real, since)));
    }
    const who = botId || label || environmentId;
    const entries = [];
    for (const found of changed.sort((a, b) => b.at - a.at)) {
      if (entries.length >= MAX_PER_TURN) break;
      const place = openable.find((candidate) => inside(candidate.real, found.full));
      if (!place) continue;
      entries.push({
        environmentId: place.environmentId, root: place.root, rootPath: place.path,
        path: inside(place.real, found.full), name: found.name, who, at: found.at, size: found.size,
      });
    }
    if (!entries.length) return;
    const key = (entry) => `${entry.environmentId}|${entry.root}|${entry.path}`;
    const fresh = new Set(entries.map(key));
    const all = [...entries, ...(await kept()).filter((entry) => !fresh.has(key(entry)))]
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX_KEPT);
    await mkdir(gateHome, { recursive: true });
    await writeFileAtomic(file, JSON.stringify(all), { mode: 0o600 });
  }

  return {
    /** After a turn. One at a time, and a look that fails costs nothing else. */
    note(turn) {
      queue = queue.then(() => record(turn)).catch(() => {});
      return queue;
    },
    /** @param files  the caller's own Files, which decides what it may see */
    async list(files, limit = 100) {
      await queue;
      const listed = [];
      for (const { rootPath, ...entry } of await kept()) {
        if (listed.length >= limit) break;
        const size = await files.size(entry.environmentId, entry.root, entry.path, rootPath);
        if (size !== null) listed.push({ ...entry, size });
      }
      return listed;
    },
  };
}
