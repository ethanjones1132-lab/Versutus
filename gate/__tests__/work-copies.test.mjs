import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createCopies } from '../core/work/copies.mjs';

const DAY = 24 * 60 * 60 * 1000;

test('a copy survives a new Gate on the same home and is dropped after its first turn', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'work-copies-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'work', 'copies.json');
  const now = Date.now();
  const first = createCopies({ file, now: () => now });
  await first.register('copy-1', { from: 'source-1', backendId: 'claude-local', cwd: 'C:\\ws', title: 'Chat (copy)' });
  // A new Gate on the same home reads the same file.
  const second = createCopies({ file, now: () => now });
  assert.deepEqual(await second.get('copy-1'), {
    from: 'source-1', backendId: 'claude-local', cwd: 'C:\\ws', title: 'Chat (copy)', at: now,
  });
  await second.forget('copy-1');
  assert.equal(await createCopies({ file, now: () => now }).get('copy-1'), null);
});

test('copies older than thirty days are pruned', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'work-copies-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'copies.json');
  let clock = Date.now();
  const store = createCopies({ file, now: () => clock });
  await store.register('old', { from: 'a', backendId: 'b', cwd: 'C:\\ws', title: 'Old (copy)' });
  clock += 20 * DAY;
  await store.register('new', { from: 'a', backendId: 'b', cwd: 'C:\\ws', title: 'New (copy)' });
  clock += 11 * DAY;
  assert.deepEqual(Object.keys(await createCopies({ file, now: () => clock }).list()), ['new']);
});
