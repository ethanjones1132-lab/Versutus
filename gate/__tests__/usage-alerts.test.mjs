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

async function harness(body, extra = {}) {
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
    ...extra,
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

    // 92 to 10 is a real new week, and it was not out, so only the week notice fires.
    first.plans[0].limits[0] = { ...WEEK, percent: 10, resetsAt: '2026-12-31T16:58:00.000Z' };
    setClock('2026-12-24T19:00:00.000Z');
    await alerts.put('phone-1', { nearlyOut: false, runsOutEarly: false, refilled: true, newWeek: true });
    sent.length = 0;
    await alerts.tick();
    assert.equal(sent.some((event) => event.kind === 'refilled'), false);
    assert.ok(sent.some((event) => event.kind === 'newWeek'));
  } finally {
    await cleanup();
  }
});

test('grok and antigravity fire nearlyOut at the same level as the other plans', async () => {
  const body = {
    readAt: '2026-12-24T18:00:00.000Z',
    plans: [
      plan([{ ...WEEK, percent: 92, id: 'grok-week' }], 'grok'),
      plan([{ ...WEEK, percent: 90, id: '3p-5h', group: 'Claude and GPT models' }], 'antigravity'),
    ],
  };
  const { alerts, sent, cleanup } = await harness(body);
  try {
    await alerts.put('phone-1', { nearlyOut: true, runsOutEarly: false, refilled: false, newWeek: false });
    await alerts.tick();
    assert.deepEqual(sent.map((event) => [event.planId, event.kind]), [
      ['grok', 'nearlyOut'],
      ['antigravity', 'nearlyOut'],
    ]);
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
    text: 'Week: 8% left.',
  });
  assert.equal(result.ok, true);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, 'ExponentPushToken[phone]');
  assert.equal(messages[0].title, 'ChatGPT is nearly out');
  assert.equal(messages[0].data.kind, 'usage');
  assert.equal(messages[0].data.planId, 'chatgpt');
});

test('a one second wobble across many ticks is the same window, and an idle window may slide', async () => {
  const week = { ...WEEK, percent: 92 };
  const body = { readAt: '2026-12-24T18:00:00.000Z', plans: [plan([week])] };
  const { alerts, sent, setClock, cleanup } = await harness(body);
  try {
    await alerts.put('phone-1', { nearlyOut: true, runsOutEarly: false, refilled: true, newWeek: true });
    await alerts.tick();
    assert.equal(sent.filter((event) => event.kind === 'nearlyOut').length, 1);
    assert.equal(sent.filter((event) => event.kind === 'newWeek').length, 0);

    for (let step = 1; step <= 12; step += 1) {
      const shift = (step % 2 === 0 ? 1 : -1) * 1000;
      const at = Date.parse(WEEK.resetsAt) + shift;
      body.plans[0].limits[0] = { ...week, percent: 92 - (step % 3), resetsAt: new Date(at).toISOString() };
      setClock(new Date(Date.parse('2026-12-24T12:00:00.000Z') + step * 1000).toISOString());
      await alerts.tick();
    }
    assert.equal(sent.filter((event) => event.kind === 'nearlyOut').length, 1, 'a wobble must not repeat nearly out');
    assert.equal(sent.filter((event) => event.kind === 'newWeek').length, 0, 'a wobble is not a new week');
    assert.equal(sent.filter((event) => event.kind === 'refilled').length, 0, 'a small drop is not a refill');

    sent.length = 0;
    const idle = {
      id: 'primary',
      name: '5 hours',
      percent: 95,
      minutes: 300,
      out: false,
      startsAt: '2026-12-24T07:00:00.000Z',
      resetsAt: '2026-12-24T12:00:00.000Z',
    };
    body.plans[0].limits = [idle];
    await alerts.put('phone-1', { nearlyOut: true, runsOutEarly: false, refilled: true, newWeek: true });
    await alerts.tick();
    assert.equal(sent.filter((event) => event.kind === 'nearlyOut').length, 1);
    for (let step = 1; step <= 10; step += 1) {
      const moved = Date.parse('2026-12-24T12:00:00.000Z') + step * 20 * 60 * 1000;
      body.plans[0].limits[0] = {
        ...idle,
        startsAt: new Date(moved - 300 * 60 * 1000).toISOString(),
        resetsAt: new Date(moved).toISOString(),
      };
      setClock(new Date(Date.parse('2026-12-24T12:00:00.000Z') + step * 20 * 60 * 1000).toISOString());
      await alerts.tick();
    }
    assert.equal(sent.filter((event) => event.kind === 'nearlyOut').length, 1, 'a sliding idle window stays one window');
    assert.equal(sent.filter((event) => event.kind === 'newWeek').length, 0);
    assert.equal(sent.filter((event) => event.kind === 'refilled').length, 0);
  } finally {
    await cleanup();
  }
});

test('a full plan refills only when the previous reading was out', async () => {
  const body = { readAt: '2026-12-24T18:00:00.000Z', plans: [plan([{ ...WEEK, percent: 92, out: false }])] };
  const { alerts, sent, cleanup } = await harness(body);
  try {
    await alerts.put('phone-1', { nearlyOut: false, runsOutEarly: false, refilled: true, newWeek: false });
    await alerts.tick();
    body.plans[0].limits[0] = { ...WEEK, percent: 40, out: false, resetsAt: '2026-12-31T16:58:00.000Z' };
    await alerts.tick();
    assert.equal(sent.filter((event) => event.kind === 'refilled').length, 0);

    body.plans[0].limits[0] = { ...WEEK, percent: 100, out: true, resetsAt: '2026-12-31T16:58:00.000Z' };
    await alerts.tick();
    body.plans[0].limits[0] = { ...WEEK, percent: 8, out: false, resetsAt: '2027-01-07T16:58:00.000Z' };
    await alerts.tick();
    assert.equal(sent.filter((event) => event.kind === 'refilled').length, 1);
  } finally {
    await cleanup();
  }
});

test('a plan that was out and now names no refill time has refilled, and its next window is a new one', async () => {
  const five = { id: 'five_hour', name: '5 hours', minutes: 300 };
  const body = { readAt: '2026-12-24T12:00:00.000Z', plans: [plan([{ ...five, percent: 100, out: true, resetsAt: '2026-12-24T12:10:00.000Z' }], 'claude')] };
  const { alerts, sent, cleanup } = await harness(body);
  const kinds = () => sent.map((event) => event.kind);
  try {
    await alerts.put('phone-1', { nearlyOut: true, runsOutEarly: false, refilled: true, newWeek: false });
    body.plans[0].limits[0] = { ...five, percent: 95, out: false, resetsAt: '2026-12-24T12:10:00.000Z' };
    await alerts.tick();
    body.plans[0].limits[0] = { ...five, percent: 100, out: true, resetsAt: '2026-12-24T12:10:00.000Z' };
    await alerts.tick();
    body.plans[0].limits[0] = { ...five, percent: 0, out: false };
    await alerts.tick();
    await alerts.tick();
    assert.deepEqual(kinds(), ['nearlyOut', 'refilled']);
    body.plans[0].limits[0] = { ...five, percent: 93, out: false, resetsAt: '2026-12-24T20:00:00.000Z' };
    await alerts.tick();
    assert.deepEqual(kinds(), ['nearlyOut', 'refilled', 'nearlyOut']);
  } finally {
    await cleanup();
  }
});

test('a phone that registers after the Gate started is watched, and opening the app again does not put the read off', async () => {
  const devices = [];
  const { alerts, timers, cleanup } = await harness({ plans: [] }, { listPushDevices: async () => devices });
  try {
    await alerts.start();
    assert.equal(timers.length, 0);
    devices.push('phone-1');
    await alerts.start();
    assert.equal(timers.length, 1);
    const [first] = timers;
    await alerts.start();
    assert.deepEqual(timers, [first]);
  } finally {
    await cleanup();
  }
});

test('a tell added while a tick is reading survives the save', async () => {
  const body = { readAt: '2026-12-24T18:00:00.000Z', plans: [plan([{ ...WEEK, percent: 100, out: true }])] };
  let release = () => {};
  let started;
  const reading = new Promise((resolve) => { started = resolve; });
  const gateHome = await mkdtemp(join(tmpdir(), 'usage-alerts-'));
  const createUsageAlerts = await loadAlerts();
  const alerts = createUsageAlerts({
    gateHome,
    now: () => new Date('2026-12-24T18:00:00.000Z'),
    notify: async () => ({ ok: true, sent: 1 }),
    readUsage: () => {
      started();
      return new Promise((resolve) => { release = () => resolve(body); });
    },
    setTimer: () => ({ ms: 0 }),
    clearTimer: () => {},
  });
  try {
    await alerts.put('phone-1', { nearlyOut: true, runsOutEarly: false, refilled: false, newWeek: false });
    const pending = alerts.tick();
    await reading;
    await alerts.tellMe('phone-2', { planId: 'claude', limitId: 'week' });
    release();
    await pending;
    const { readFile } = await import('node:fs/promises');
    const saved = JSON.parse(await readFile(join(gateHome, 'usage', 'alerts.json'), 'utf8'));
    assert.deepEqual(saved.tells['phone-2'], [{ planId: 'claude', limitId: 'week' }]);
  } finally {
    alerts.stop();
    await rm(gateHome, { recursive: true, force: true });
  }
});

test('a push token with no saved choice gets the defaults, on the push store id', async () => {
  const body = { readAt: '2026-12-24T18:00:00.000Z', plans: [plan([WEEK])] };
  const pushId = 'bootstrap:a1b2c3d4e5f60718';
  const { alerts, sent, timers, cleanup } = await harness(body, {
    listPushDevices: async () => [pushId],
  });
  try {
    assert.deepEqual(await alerts.get('never-saved'), {
      nearlyOut: true, runsOutEarly: true, refilled: true, newWeek: false,
    });
    await alerts.tick();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].deviceId, pushId);
    assert.equal(sent[0].kind, 'nearlyOut');
    assert.equal(timers.length, 1, 'defaults that are really on keep the read running');
    await alerts.tick();
    assert.equal(sent.length, 1);
  } finally {
    await cleanup();
  }
});

test('the device id alerts use is the one the push store uses', async () => {
  const { alertsDeviceId } = await import('../core/usage/alerts.mjs');
  assert.equal(alertsDeviceId({ deviceId: 'phone-1' }, 'a1b2c3d4e5f60718'), 'phone-1');
  assert.equal(alertsDeviceId(null, 'a1b2c3d4e5f60718'), 'bootstrap:a1b2c3d4e5f60718');
  // requireDevice throws. assert.rejects only waits on a promise, so a
  // synchronous 403 escaped it.
  assert.throws(
    () => alertsDeviceId(null, 'nope'),
    (error) => error.status === 403,
  );
});

test('fired and seen drop a refill that passed more than 35 days ago', async () => {
  const body = { readAt: '2026-12-24T18:00:00.000Z', plans: [plan([WEEK])] };
  const gateHome = await mkdtemp(join(tmpdir(), 'usage-alerts-'));
  const oldReset = '2026-10-01T00:00:00.000Z';
  const createUsageAlerts = await loadAlerts();
  const alerts = createUsageAlerts({
    gateHome,
    now: () => new Date('2026-12-24T18:00:00.000Z'),
    notify: async () => ({ ok: true, sent: 1 }),
    readUsage: async () => body,
    setTimer: () => ({ ms: 0 }),
    clearTimer: () => {},
    read: async () => ({
      state: 'ok',
      value: {
        version: 1,
        devices: { 'phone-1': { nearlyOut: false, runsOutEarly: false, refilled: false, newWeek: false } },
        tells: {},
        fired: {
          [`phone-1:nearlyOut:chatgpt:secondary:${oldReset}`]: true,
          [`phone-1:nearlyOut:chatgpt:secondary:${WEEK.resetsAt}`]: true,
          'phone-1:runsOutEarly:chatgpt:2026-10-01': true,
        },
        seen: {
          'chatgpt:secondary': { percent: 10, resetsAt: oldReset, out: false },
          'chatgpt:primary': { percent: 4, resetsAt: WEEK.resetsAt, out: false },
        },
      },
    }),
  });
  try {
    await alerts.tick();
    const { readFile } = await import('node:fs/promises');
    const saved = JSON.parse(await readFile(join(gateHome, 'usage', 'alerts.json'), 'utf8'));
    const fired = Object.keys(saved.fired);
    assert.equal(fired.some((key) => key.includes(oldReset)), false);
    assert.equal(fired.some((key) => key.endsWith('2026-10-01')), false);
    assert.equal(fired.some((key) => key.includes(WEEK.resetsAt)), true);
    assert.equal(saved.seen['chatgpt:secondary'], undefined);
    assert.equal(saved.seen['chatgpt:primary'].resetsAt, WEEK.resetsAt);
  } finally {
    alerts.stop();
    await rm(gateHome, { recursive: true, force: true });
  }
});

test('a refill nobody could be told about is told later, and once', async () => {
  const body = { plans: [plan([{ ...WEEK, percent: 100, out: true }])] };
  let quiet = true;
  const told = [];
  const { alerts, setClock, cleanup } = await harness(body, {
    notify: async (event) => { if (quiet) return { ok: true, sent: 0 }; told.push(event.kind); return { ok: true, sent: 1 }; },
  });
  try {
    await alerts.put('phone-1', { nearlyOut: false, runsOutEarly: false, refilled: true, newWeek: false });
    await alerts.tick();
    body.plans[0].limits[0] = { ...WEEK, percent: 1, resetsAt: '2026-12-31T16:58:00.000Z' };
    await alerts.tick();
    assert.deepEqual(told, []);
    quiet = false;
    setClock('2026-12-24T20:00:00.000Z');
    await alerts.tick();
    await alerts.tick();
    assert.deepEqual(told, ['refilled']);
  } finally {
    await cleanup();
  }
});
