import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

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
      const before = new Map(processes);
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
          parent = before.get(parent)?.ppid;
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
  assert.deepEqual(await os.snapshot(), [{ pid: 100, ppid: 4, started: 'unrelated-2' }]);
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
  assert.deepEqual(os.killed, [100], 'do not target already terminated child PIDs again');
  assert.deepEqual((await os.snapshot()).map(row => row.pid), [999]);
});

test('stops scheduled snapshots after the root exits with no known descendants', async (t) => {
  let snapshots = 0;
  const os = machine([{ pid: 100, ppid: 4, started: 'root' }]);
  const tree = createWindowsProcessTree({
    platform: 'win32',
    snapshot: async () => {
      snapshots += 1;
      return os.snapshot();
    },
    killTree: os.killTree,
    pollMs: 20,
  }).track(100);
  t.after(() => tree.forget());
  await wait(70);
  assert.ok(snapshots >= 2, `an active root is polled (saw ${snapshots} snapshots)`);
  os.exit(100);
  await tree.onExit();
  await wait(30);
  const afterExit = snapshots;
  await wait(80);
  assert.equal(snapshots, afterExit, 'no timer keeps polling after exit when nothing is tracked');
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

test('an exit before the first snapshot cannot claim a recycled root', async () => {
  const os = machine([]);
  const tree = createWindowsProcessTree({
    platform: 'win32', snapshot: os.snapshot, killTree: os.killTree,
  }).track(100);
  await tree.onExit();
  os.spawn(100, 1, 'another-root');
  os.spawn(101, 100, 'unrelated');
  await tree.terminate();
  assert.deepEqual(os.killed, []);
});

test('a failed process lookup or a survivor prevents a confirmed Stop', async () => {
  const os = machine([{ pid: 100, ppid: 4, started: 'root' }]);
  for (const snapshot of [os.snapshot, async () => { throw Error('CIM unavailable'); }]) {
    const tree = createWindowsProcessTree({
      platform: 'win32', snapshot, killTree: async () => {},
    }).track(100);
    assert.equal(await tree.terminate(), false);
  }
});
