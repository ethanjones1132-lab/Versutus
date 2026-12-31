import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Chats deleted on the phone that their tool still keeps. ACP has no delete,
 * so without this a deleted chat comes back with the tool's next list.
 */

const MAX_CHATS = 2000;

const keyOf = (environmentId, sessionId) => `${environmentId}\u0000${sessionId}`;

export function createRemovedChats({ gateHome }) {
  const file = join(gateHome, 'state', 'removed-chats.json');
  let keys = null;
  let writing = Promise.resolve();

  async function load() {
    if (keys) return keys;
    let parsed = [];
    try {
      parsed = JSON.parse(await readFile(file, 'utf8'));
    } catch {
      // Missing or unreadable: nothing has been removed.
    }
    keys ??= new Set(Array.isArray(parsed) ? parsed.filter((key) => typeof key === 'string') : []);
    return keys;
  }

  return {
    /** Read the list once; `has` answers from it without waiting. */
    ready: () => load(),
    has(environmentId, sessionId) {
      return keys?.has(keyOf(environmentId, sessionId)) ?? false;
    },
    async add(environmentId, sessionId) {
      const set = await load();
      set.add(keyOf(environmentId, sessionId));
      // The oldest go first when the list is full.
      for (const old of [...set].slice(0, Math.max(0, set.size - MAX_CHATS))) set.delete(old);
      writing = writing.then(async () => {
        await mkdir(dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        await writeFile(temp, JSON.stringify([...set]));
        await rename(temp, file);
      }).catch(() => undefined);
      return writing;
    },
  };
}
