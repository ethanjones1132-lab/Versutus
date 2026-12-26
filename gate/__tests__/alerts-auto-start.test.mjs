import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAlerts } from '../core/alerts/service.mjs';
import { createAlertStore } from '../core/alerts/store.mjs';
import { newHermes, stepHermes, shouldTry } from '../core/alerts/watch.mjs';

const minute = 60_000;
async function harness(t) {
  const gateHome = await mkdtemp(join(tmpdir(), 'alerts-auto-'));
  const starts = [];
  const sent = [];
  let clock = 0;
  let up = true;
  let succeeds = false;
  const alerts = createAlerts({
    gateHome, listEnvironments: async () => [{ id: 'hermes', adapterId: 'hermes', enabled: true }],
    manager: {
      isAnswering: async () => up, isStarting: () => false,
      start: async () => {
        starts.push(clock / minute);
        if (succeeds) { up = true; return; }
        throw new Error('refused');
      },
    },
    readRoutines: async () => ({ routines: [], backends: [] }),
    phones: { listRegistered: async () => ['phone'], get: async () => ({ enabled: true, timezone: 'UTC' }) },
    notify: async (event) => { sent.push(event); return { ok: true, sent: 1 }; },
    now: () => clock,
  });
  const store = createAlertStore({ gateHome });
  await alerts.tick();
  t.after(async () => { await alerts.stop(); await rm(gateHome, { recursive: true, force: true }); });
  return { alerts, store, starts, sent,
    tick: async (at, answering = false) => { clock = at * minute; up = answering; await alerts.tick(); },
    success: () => { succeeds = true; },
  };
}
test('off, it never starts anything', async (t) => {
  const h = await harness(t);
  for (let i = 1; i <= 15; i++) await h.tick(i);
  assert.deepEqual(h.starts, []);
});
test('on, it tries at 2, 7 and 12 minutes, then says it won’t start, once', async (t) => {
  const h = await harness(t);
  await h.alerts.setAutoStart({ on: true });
  for (let i = 1; i <= 20; i++) await h.tick(i);
  assert.deepEqual(h.starts, [3, 8, 13]);
  assert.equal(h.sent.filter((event) => event.title === 'Hermes won’t start').length, 1);
});
test('a Hermes that starts and dies again still gets 3 tries in an hour', () => {
  let state = { ...newHermes(), downFrom: 0, tries: [2 * minute, 7 * minute] };
  assert.equal(shouldTry(state, 12 * minute), true);
  state = stepHermes({ ...state, tries: [...state.tries, 12 * minute] }, { answering: true, now: 13 * minute });
  state = stepHermes(state, { answering: false, now: 14 * minute });
  assert.equal(shouldTry(state, 16 * minute), false);
});
test('answering, or Start Hermes on the phone, clears won’t start', async (t) => {
  const h = await harness(t);
  await h.alerts.setAutoStart({ on: true });
  for (let i = 1; i <= 15; i++) await h.tick(i);
  assert.equal((await h.store.read()).hermes.hermes.wontStart, true);
  await h.alerts.startHermes('hermes');
  assert.equal((await h.store.read()).hermes.hermes.wontStart, false);
  await h.tick(16, true);
  assert.equal((await h.store.read()).hermes.hermes.wontStart, false);
});
test('a start that works before 5 minutes sends nothing', async (t) => {
  const h = await harness(t);
  h.success();
  await h.alerts.setAutoStart({ on: true });
  for (let i = 1; i <= 3; i++) await h.tick(i);
  await h.tick(4, true);
  assert.deepEqual(h.starts, [3]);
  assert.equal(h.sent.length, 0);
});
test('turning it off takes back won’t start', async (t) => {
  const h = await harness(t);
  await h.alerts.setAutoStart({ on: true });
  for (let i = 1; i <= 15; i++) await h.tick(i);
  await h.alerts.setAutoStart({ on: false });
  await h.tick(16);
  assert.equal((await h.store.read()).hermes.hermes.wontStart, false);
});
