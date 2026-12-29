import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createAlerts } from '../core/alerts/service.mjs';
import { stepRoutines } from '../core/alerts/routines.mjs';
import { buildBrief } from '../core/brief/brief.mjs';
import { createPushNotifier } from '../core/push-notifier.mjs';

const HOUR = 3_600_000;
const MINUTE = 60_000;
// Tuesday 2026-12-29, 7:00 in Chicago.
const SEVEN = Date.parse('2026-12-29T13:00:00Z');

async function harness(t, { compose = true, enabled = true } = {}) {
  const gateHome = await mkdtemp(join(tmpdir(), 'alerts-brief-'));
  const sent = [];
  const asked = [];
  let clock = SEVEN - HOUR;
  let answer = { ok: true, sent: 1 };
  const row = { enabled, timezone: 'America/Chicago' };
  const alerts = createAlerts({
    gateHome,
    listEnvironments: async () => [],
    manager: { isAnswering: async () => true, isStarting: () => false, start: async () => {} },
    readRoutines: async () => ({ routines: [], backends: [] }),
    phones: { listRegistered: async () => ['phone-a'], get: async () => row },
    notify: async (event) => { sent.push(event); return answer; },
    ...(compose ? {
      composeBrief: async (given) => {
        asked.push(given);
        return buildBrief({ ...given, results: { results: [], unreadable: 0 }, approvals: [{ approvalId: 'x', summary: 'Run it' }], questions: [], automations: [] });
      },
    } : {}),
    now: () => clock,
  });
  t.after(async () => { await alerts.stop(); await rm(gateHome, { recursive: true, force: true }); });
  return {
    alerts, sent, asked,
    at: (value) => { clock = value; },
    answers: (value) => { answer = value; },
    briefs: () => sent.filter((event) => event.open?.kind === 'brief'),
    async tickAt(value) { clock = value; await alerts.tick(); },
  };
}

test('a Gate that cannot write a brief offers no switch for it', async (t) => {
  const h = await harness(t, { compose: false });
  assert.equal('brief' in await h.alerts.get('phone-a'), false);
  await assert.rejects(h.alerts.setBrief('phone-a', { on: true, at: 420 }), { status: 404 });
});

test('the brief is off until chosen, at 7:00 to start', async (t) => {
  const h = await harness(t);
  assert.deepEqual((await h.alerts.get('phone-a')).brief, { on: false, at: 420 });
  await h.tickAt(SEVEN);
  assert.equal(h.briefs().length, 0);
  for (const body of [{}, { on: true }, { on: true, at: 1440 }, { on: true, at: 7.5 }, { on: 'yes', at: 420 }]) {
    await assert.rejects(h.alerts.setBrief('phone-a', body), { status: 400 });
  }
  assert.deepEqual((await h.alerts.setBrief('phone-a', { on: true, at: 420 })).brief, { on: true, at: 420 });
});

test('it is sent once at the chosen time, and again the next day', async (t) => {
  const h = await harness(t);
  await h.alerts.setBrief('phone-a', { on: true, at: 420 });
  await h.tickAt(SEVEN - MINUTE);
  assert.equal(h.briefs().length, 0);
  await h.tickAt(SEVEN);
  assert.deepEqual(h.briefs().map((event) => [event.trigger, event.deviceId, event.noticeId, event.title, event.text]), [
    ['alert', 'phone-a', 'brief:2026-12-29', 'Morning brief', 'Nothing ran overnight. 1 waiting for you.'],
  ]);
  assert.equal(h.asked[0].timezone, 'America/Chicago');
  await h.tickAt(SEVEN + MINUTE);
  assert.equal(h.briefs().length, 1);
  await h.tickAt(SEVEN + 24 * HOUR);
  assert.equal(h.briefs().length, 2);
});

test('a morning the PC slept through is not sent at night', async (t) => {
  const h = await harness(t);
  await h.alerts.setBrief('phone-a', { on: true, at: 420 });
  await h.tickAt(SEVEN + 4 * HOUR);
  assert.equal(h.briefs().length, 0);
  await h.tickAt(SEVEN + 24 * HOUR + 3 * HOUR);
  assert.equal(h.briefs().length, 1);
});

test('turning it on after today’s time starts tomorrow; a later time today still comes today', async (t) => {
  const h = await harness(t);
  h.at(SEVEN + HOUR);
  await h.alerts.setBrief('phone-a', { on: true, at: 420 });
  await h.tickAt(SEVEN + HOUR + MINUTE);
  assert.equal(h.briefs().length, 0);
  await h.alerts.setBrief('phone-a', { on: true, at: 9 * 60 });
  await h.tickAt(SEVEN + 2 * HOUR);
  assert.equal(h.briefs().length, 1);
  // Already sent today: a still later time does not send a second one.
  await h.alerts.setBrief('phone-a', { on: true, at: 10 * 60 });
  await h.tickAt(SEVEN + 3 * HOUR);
  assert.equal(h.briefs().length, 1);
});

test('held by quiet hours or not delivered, it is tried again', async (t) => {
  const h = await harness(t);
  await h.alerts.setBrief('phone-a', { on: true, at: 420 });
  h.answers({ ok: true, sent: 0, held: 'quiet' });
  await h.tickAt(SEVEN);
  h.answers({ ok: false, sent: 0 });
  await h.tickAt(SEVEN + MINUTE);
  h.answers({ ok: true, sent: 1 });
  await h.tickAt(SEVEN + 2 * MINUTE);
  await h.tickAt(SEVEN + 3 * MINUTE);
  assert.equal(h.briefs().length, 3);
});

test('a phone with notifications off is sent nothing', async (t) => {
  const h = await harness(t, { enabled: false });
  await h.alerts.setBrief('phone-a', { on: true, at: 420 });
  await h.tickAt(SEVEN);
  assert.equal(h.briefs().length, 0);
});

test('the relay sends the brief as a notice that opens the brief', async () => {
  const messages = [];
  const row = { enabled: true, expoPushToken: 'token', richBody: true, profileKey: 'pc' };
  const notifier = createPushNotifier({
    tokens: { listEnabled: async () => [row], get: async () => row, removeByToken: async () => {} },
    send: async (batch) => { messages.push(...batch); return { ok: true, tickets: [{ status: 'ok' }] }; },
  });
  const result = await notifier.notify({
    trigger: 'alert', deviceId: 'phone-a', noticeId: 'brief:2026-12-29',
    title: 'Morning brief', text: 'Nothing ran overnight.', open: { kind: 'brief' },
  });
  assert.equal(result.sent, 1);
  assert.equal(messages[0].title, 'Morning brief');
  assert.equal(messages[0].body, 'Nothing ran overnight.');
  assert.deepEqual(messages[0].data, { kind: 'brief', gatewayKey: 'pc' });
});

test('a paused routine is remembered as paused, so it is not called due', () => {
  const next = stepRoutines({}, {
    rows: [{ id: 'j', backendId: 'h', name: 'Digest', paused: true, nextRunAt: new Date(SEVEN + HOUR).toISOString() }],
    coverage: [{ id: 'h', status: 'complete' }], upSince: { h: 0 }, now: SEVEN,
  });
  assert.equal(next['backend:h:j'].paused, true);
});
