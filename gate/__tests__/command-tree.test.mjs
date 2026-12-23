import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWindowsProcessTree } from '../core/commands/process-tree.mjs';

function machine(initial) {
  const processes = new Map(initial.map((row) => [row.pid, { ...row }]));
  const killed = [];
  return {
    killed,
    snapshot: async () => [...processes.values()].map((row) => ({ ...row })),
    spawn(pid, ppid, started = `start-${pid}`) {
      processes.set(pid, { pid, ppid, started });
    },
    exit(pid, { recycleAs } = {}) {
      processes.delete(pid);
      if (recycleAs) processes.set(pid, { pid, ppid: recycleAs.ppid, started: recycleAs.started });
    },
    reparent(pid, ppid) {
      const row = processes.get(pid);
      if (row) row.ppid = ppid;
    },
    async killTree(pid) {
      killed.push(pid);
      processes.delete(pid);
      for (const [id, row] of [...processes]) {
        let parent = row.ppid;
        const seen = new Set([id]);
        while (parent && !seen.has(parent)) {
          if (parent === pid) {
            processes.delete(id);
            break;
          }
          seen.add(parent);
          parent = processes.get(parent)?.ppid;
        }
      }
    },
  };
}

test('tracks descendants before the root exits and kills them even after reparenting', async () => {
  const os = machine([
    { pid: 100, ppid: 4, started: 'root-1' },
    { pid: 200, ppid: 100, started: 'child-1' },
  ]);
  const tree = createWindowsProcessTree({
    platform: 'win32', snapshot: os.snapshot, killTree: os.killTree, pollMs: 60000,
  }).track(100);
  await tree.refresh();

  // PowerShell exits with code 0 while the child keeps the pipes; Windows
  // reparents the child and recycles the root pid.
  os.exit(100, { recycleAs: { ppid: 4, started: 'unrelated-2' } });
  os.reparent(200, 1);
  await tree.onExit();

  await tree.terminate();
  assert.ok(os.killed.includes(200), 'the pipe-holding child is killed by its own pid');
  assert.ok(!os.killed.includes(100), 'the recycled root pid is never taskkilled');
  assert.equal(os.snapshot.length, 0);
});

test('keeps watching for late descendants and never touches unrelated processes', async () => {
  const os = machine([
    { pid: 100, ppid: 4, started: 'root-1' },
    { pid: 999, ppid: 4, started: 'other-1' },
  ]);
  const tree = createWindowsProcessTree({
    platform: 'win32', snapshot: os.snapshot, killTree: os.killTree, pollMs: 60000,
  }).track(100);
  await tree.refresh();
  os.spawn(200, 100);
  await tree.refresh();
  os.spawn(300, 200);
  await tree.refresh();

  await tree.terminate();
  assert.deepEqual(os.killed.sort((a, b) => a - b), [100, 200, 300]);
  assert.ok((await os.snapshot()).some((row) => row.pid === 999), 'an unrelated process stays alive');
});

test('off Windows the external tree tracker stays inert', async () => {
  let snapshots = 0;
  let kills = 0;
  const tree = createWindowsProcessTree({
    platform: 'linux',
    snapshot: async () => { snapshots += 1; return []; },
    killTree: async () => { kills += 1; },
  }).track(100);
  await tree.refresh();
  await tree.onExit();
  await tree.terminate();
  tree.forget();
  assert.equal(snapshots, 0);
  assert.equal(kills, 0);
});
