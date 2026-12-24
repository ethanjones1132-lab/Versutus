import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createPushNotifier } from '../core/push-notifier.mjs';

async function loadAlerts() {
  const { createUsageAlerts } = await import('../core/usage/alerts.mjs');
  return createUsageAlerts;
}

const WEEK = {
  id: 'secondary',
  name: 'Week',
  percent: 92,
  minutes: 10080,
  startsAt: '2026-12-17T16:58:00.000Z',
  resetsAt: '2026-12-24T16:58:00.000Z',
  out: false,
};

function plan(limits, id = 'chatgpt') {
  return { id, state: 'ok', plan: 'Plus', readAt: '2026-12-24T18:00:00.000Z', limits };
}

async function harness(body) {
  const gateHome = await mkdtemp(join(tmpdir(), 'usage-alerts-'));
  const sent = [];
  const timers = [];
  let clock = new Date('2026-12-24T12:00:00.000Z');
  const createUsageAlerts = await loadAlerts();
  const alerts = createUsageAlerts({
    gateHome,
    now: () => clock,
    notify: async (event) => { sent.push(event); return { ok: true, sent: 1 }; },
    readUsage: async () => body,
    setTimer: (fn, ms) => {
      const handle = { fn, ms };
      timers.push(handle);
      return handle;
    },
    clearTimer: (handle) => {
      const index = timers.indexOf(handle);
      if (index >= 0) timers.splice(index, 1);
    },
  });
  return {
    alerts,
    sent,
    timers,
    gateHome,
    setClock(iso) { clock = new Date(iso); },
    async cleanup() { alerts.stop(); await rm(gateHome, { recursive: true, force: true }); },
  };
}

test('alerts default on, on, on, off, and a bad save is a plain sentence', async () => {
  const { alerts, cleanup } = await harness({ readAt: '2026-12-24T18:00:00.000Z', plans: [] });
  try {
    assert.deepEqual(await alerts.get('phone-1'), {
      nearlyOut: true, runsOutEarly: true, refilled: true, newWeek: false,
    });
    assert.deepEqual(await alerts.put('phone-1', {
      nearlyOut: false, runsOutEarly: true, refilled: false, newWeek: true,
    }), { nearlyOut: false, runsOutEarly: true, refilled: false, newWeek: true });
    assert.deepEqual(await alerts.get('phone-1'), {
      nearlyOut: false, runsOutEarly: true, refilled: false, newWeek: true,
    });
    await assert.rejects(
      () => alerts.put('phone-1', { nearlyOut: 'yes' }),
      (error) => error.status === 400 && error.message === 'Choose on or off for each notice.',
    );
  } finally {
    await cleanup();
  }
});

test('a bell that is on reads every 15 minutes and fires once per limit and reset', async () => {
  const first = { readAt: '2026-12-24T18:00:00.000Z', plans: [plan([WEEK])] };
  const { alerts, sent, timers, gateHome, setClock, cleanup } = await harness(first);
  try {
    await alerts.put('phone-1', { nearlyOut: true, runsOutEarly: false, refilled: false, newWeek: false });
    assert.equal(timers.length, 1);
    assert.equal(timers[0].ms, 15 * 60 * 1000);
    await alerts.tick();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].trigger, 'usage');
    assert.equal(sent[0].deviceId, 'phone-1');
    assert.equal(sent[0].planId, 'chatgpt');
    assert.equal(sent[0].limitId, 'secondary');
    assert.equal(sent[0].kind, 'nearlyOut');
    assert.equal(JSON.stringify(sent).includes('accountId'), false);

    sent.length = 0;
    await alerts.tick();
    assert.equal(sent.length, 0, 'the same limit and reset does not speak twice');

    const createUsageAlerts = await loadAlerts();
    const restarted = createUsageAlerts({
      gateHome,
      now: () => new Date('2026-12-24T18:20:00.000Z'),
      notify: async (event) => { sent.push(event); return { ok: true, sent: 1 }; },
      readUsage: async () => first,
      setTimer: () => ({ ms: 0 }),
      clearTimer: () => {},
    });
    await restarted.tick();
    assert.equal(sent.length, 0, 'a restart does not repeat a notice already sent');
    restarted.stop();

    first.plans[0].limits[0] = { ...WEEK, percent: 10, resetsAt: '2026-12-31T16:58:00.000Z' };
    setClock('2026-12-24T19:00:00.000Z');
    await alerts.put('phone-1', { nearlyOut: false, runsOutEarly: false, refilled: true, newWeek: true });
    sent.length = 0;
    await alerts.tick();
    assert.ok(sent.some((event) => event.kind === 'refilled'));
    assert.ok(sent.some((event) => event.kind === 'newWeek'));
  } finally {
    await cleanup();
  }
});

test('runsOutEarly fires at most once a day per plan, and never about a reset already past', async () => {
  const early = {
    ...WEEK,
    percent: 80,
    startsAt: '2026-12-24T00:00:00.000Z',
    resetsAt: '2026-12-31T00:00:00.000Z',
  };
  const body = { readAt: '2026-12-24T18:00:00.000Z', plans: [plan([early])] };
  const { alerts, sent, setClock, cleanup } = await harness(body);
  try {
    await alerts.put('phone-1', { nearlyOut: false, runsOutEarly: true, refilled: false, newWeek: false });
    setClock('2026-12-25T06:00:00.000Z');
    await alerts.tick();
    assert.equal(sent.filter((event) => event.kind === 'runsOutEarly').length, 1);
    await alerts.tick();
    assert.equal(sent.filter((event) => event.kind === 'runsOutEarly').length, 1);
    setClock('2026-12-26T06:00:00.000Z');
    await alerts.tick();
    assert.equal(sent.filter((event) => event.kind === 'runsOutEarly').length, 2);

    sent.length = 0;
    body.plans[0].limits[0] = { ...early, resetsAt: '2026-12-24T01:00:00.000Z' };
    setClock('2026-12-27T12:00:00.000Z');
    await alerts.tick();
    assert.equal(sent.length, 0, 'a reset that is already past is not called early');
  } finally {
    await cleanup();
  }
});

test('tell me fires once when that limit has room again, and a quiet device does not read', async () => {
  const out = { ...WEEK, percent: 100, out: true };
  const body = { readAt: '2026-12-24T18:00:00.000Z', plans: [plan([out])] };
  let reads = 0;
  const gateHome = await mkdtemp(join(tmpdir(), 'usage-alerts-'));
  const sent = [];
  const timers = [];
  const createUsageAlerts = await loadAlerts();
  const alerts = createUsageAlerts({
    gateHome,
    now: () => new Date('2026-12-24T18:00:00.000Z'),
    notify: async (event) => { sent.push(event); return { ok: true, sent: 1 }; },
    readUsage: async () => { reads += 1; return body; },
    setTimer: (fn, ms) => { const handle = { fn, ms }; timers.push(handle); return handle; },
    clearTimer: (handle) => {
      const index = timers.indexOf(handle);
      if (index >= 0) timers.splice(index, 1);
    },
  });
  try {
    await alerts.tick();
    assert.equal(reads, 0);
    assert.equal(timers.length, 0);

    await alerts.tellMe('phone-1', { planId: 'chatgpt', limitId: 'secondary' });
    assert.equal(timers.length, 1);
    await alerts.tick();
    assert.equal(sent.length, 0, 'still out, so there is nothing to say yet');
    body.plans[0].limits[0] = { ...WEEK, percent: 4, out: false, resetsAt: '2026-12-31T16:58:00.000Z' };
    await alerts.tick();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].kind, 'tellMe');
    await alerts.tick();
    assert.equal(sent.length, 1);

    await assert.rejects(
      () => alerts.tellMe('phone-1', { planId: 'nope', limitId: 'secondary' }),
      (error) => error.status === 400 && /plan/i.test(error.message),
    );
  } finally {
    alerts.stop();
    await rm(gateHome, { recursive: true, force: true });
  }
});

test('the saved alerts file is mode 0600 and holds no key', async () => {
  const gateHome = await mkdtemp(join(tmpdir(), 'usage-alerts-'));
  const writes = [];
  const { writeFileAtomic } = await import('../core/atomic-file.mjs');
  const createUsageAlerts = await loadAlerts();
  const alerts = createUsageAlerts({
    gateHome,
    notify: async () => ({ ok: true, sent: 0 }),
    readUsage: async () => ({ plans: [] }),
    setTimer: () => ({ ms: 0 }),
    clearTimer: () => {},
    write: async (path, data, options) => {
      writes.push(options);
      await writeFileAtomic(path, data, options);
    },
  });
  try {
    await alerts.put('phone-1', { nearlyOut: true, runsOutEarly: false, refilled: false, newWeek: false });
    assert.equal(writes.length > 0, true);
    assert.equal(writes.every((options) => options.mode === 0o600), true);
    const file = join(gateHome, 'usage', 'alerts.json');
    // Windows reports a writable file as 0666. The requested mode is what the
    // Gate asks for; a Unix host still has to land it.
    if (process.platform !== 'win32') {
      const info = await stat(file);
      assert.equal(info.mode & 0o777, 0o600);
    }
    const { readFile } = await import('node:fs/promises');
    const text = await readFile(file, 'utf8');
    assert.equal(text.includes('sk-'), false);
    assert.equal(text.includes('accountId'), false);
  } finally {
    alerts.stop();
    await rm(gateHome, { recursive: true, force: true });
  }
});

test('a usage notice goes out through the push notifier to that device only', async () => {
  const messages = [];
  const notifier = createPushNotifier({
    tokens: {
      async get(deviceId) {
        return deviceId === 'phone-1'
          ? { deviceId, enabled: true, expoPushToken: 'ExponentPushToken[phone]' }
          : null;
      },
      async listEnabled() {
        return [
          { deviceId: 'phone-1', enabled: true, expoPushToken: 'ExponentPushToken[phone]' },
          { deviceId: 'phone-2', enabled: true, expoPushToken: 'ExponentPushToken[other]' },
        ];
      },
      async removeByToken() {},
    },
    send: async (batch) => {
      messages.push(...batch);
      return { ok: true, tickets: [] };
    },
  });
  const result = await notifier.notify({
    trigger: 'usage',
    deviceId: 'phone-1',
    planId: 'chatgpt',
    limitId: 'secondary',
    kind: 'nearlyOut',
    resetsAt: WEEK.resetsAt,
    title: 'ChatGPT is nearly out',
    text: 'Week is at 92 percent.',
  });
  assert.equal(result.ok, true);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, 'ExponentPushToken[phone]');
  assert.equal(messages[0].title, 'ChatGPT is nearly out');
  assert.equal(messages[0].data.kind, 'usage');
  assert.equal(messages[0].data.planId, 'chatgpt');
});
