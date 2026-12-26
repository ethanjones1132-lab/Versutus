import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../core/alerts/store.mjs';
import { tellPhone, phoneFor, suppressNotices } from '../core/alerts/notices.mjs';

const now = Date.parse('2026-12-26T12:00Z');
const key = (name) => 'backend:hermes:' + name;
function routine(state, name, kind = 'failed', botId = 'ada') {
  state.routines[key(name)] = { name, botId, backendId: 'hermes', [kind === 'failed' ? 'failedAt' : kind === 'missed' ? 'missedDue' : 'finishedAt']: now - 60_000 };
}
function harness() {
  const state = emptyState();
  const sent = [];
  const row = { enabled: true, timezone: 'UTC' };
  let result = { ok: true, sent: 1 };
  const tell = (id = 'phone') => tellPhone(state, id, row, {
    now, notify: async (event) => { sent.push(event); return result; },
  });
  phoneFor(state, 'phone', now);
  return { state, sent, row, tell, result: (value) => { result = value; } };
}

test('what was already wrong when a phone is added is never told', async () => {
  const h = harness();
  for (let i = 0; i < 10; i++) routine(h.state, String(i));
  await h.tell('new');
  assert.equal(h.sent.length, 0);
});
test('the same when a switch is turned on', async () => {
  const h = harness();
  h.state.phones.phone.failed = false;
  routine(h.state, 'Job');
  suppressNotices(h.state, h.state.phones.phone, now, (notice) => notice.kind === 'failed');
  h.state.phones.phone.failed = true;
  await h.tell();
  assert.equal(h.sent.length, 0);
});
test('a refused send is tried again and told once', async () => {
  const h = harness();
  routine(h.state, 'Job');
  h.result({ ok: false, sent: 0 });
  await h.tell();
  h.result({ ok: true, sent: 1 });
  await h.tell();
  await h.tell();
  assert.equal(h.sent.length, 2);
});
test('two failures are two notices and three are one', async () => {
  const h = harness();
  routine(h.state, 'A'); routine(h.state, 'B');
  await h.tell();
  assert.equal(h.sent.length, 2);
  routine(h.state, 'C'); routine(h.state, 'D'); routine(h.state, 'E');
  await h.tell();
  assert.equal(h.sent.length, 3);
  assert.equal(h.sent[2].title, '3 routines failed');
});
test('three of both kinds need a look', async () => {
  const h = harness();
  routine(h.state, 'A'); routine(h.state, 'B', 'missed'); routine(h.state, 'C');
  await h.tell();
  assert.equal(h.sent[0].title, '3 routines need a look');
});
test('quiet hours hold, then one notice says what is still wrong', async () => {
  const h = harness();
  routine(h.state, 'A'); routine(h.state, 'B');
  h.result({ ok: true, sent: 0, held: 'quiet' });
  await h.tell();
  delete h.state.routines[key('A')].failedAt;
  h.sent.length = 0;
  h.result({ ok: true, sent: 1 });
  await h.tell();
  assert.deepEqual(h.sent.map((event) => event.title), ['B failed']);
});
test('everything mended overnight says nothing', async () => {
  const h = harness();
  routine(h.state, 'A');
  h.result({ ok: true, sent: 0, held: 'quiet' });
  await h.tell();
  delete h.state.routines[key('A')];
  h.sent.length = 0;
  await h.tell();
  assert.equal(h.sent.length, 0);
});
test('back is told only to a phone that was told stopped', async () => {
  const h = harness();
  const hermes = { stopped: true, lastUpAt: now - 600_000 };
  h.state.hermes.hermes = hermes;
  await h.tell();
  phoneFor(h.state, 'new', now);
  Object.assign(hermes, { stopped: false, backAt: now, wasDownFrom: hermes.lastUpAt });
  h.result({ ok: true, sent: 0, held: 'quiet' });
  await h.tell();
  await h.tell('new');
  h.sent.length = 0;
  h.result({ ok: true, sent: 1 });
  await h.tell();
  assert.deepEqual(h.sent.map((event) => event.title), ['Hermes is back']);
});
test('a finished run held overnight is told in the morning', async () => {
  const h = harness();
  h.state.phones.phone.finished = [key('A')];
  routine(h.state, 'A', 'finished');
  h.result({ ok: true, sent: 0, held: 'quiet' });
  await h.tell();
  h.sent.length = 0;
  h.result({ ok: true, sent: 1 });
  await h.tell();
  assert.deepEqual(h.sent.map((event) => event.title), ['A finished']);
});
test('the Bot filter hides that Bot’s routines, also inside a joined notice, and never Hermes', async () => {
  const h = harness();
  h.row.botIds = ['ada'];
  routine(h.state, 'A'); routine(h.state, 'B', 'failed', 'other');
  routine(h.state, 'C'); routine(h.state, 'D');
  h.state.hermes.hermes = { stopped: true, lastUpAt: now - 600_000 };
  await h.tell();
  assert.deepEqual(h.sent.map((event) => event.title), ['Hermes stopped', '3 routines failed']);
});
test('a phone with notifications off is marked told, so turning them on is quiet', async () => {
  const h = harness();
  routine(h.state, 'A');
  h.row.enabled = false;
  await h.tell();
  h.row.enabled = true;
  await h.tell();
  assert.equal(h.sent.length, 0);
});
test('told entries older than 35 days are dropped unless still open', async () => {
  const h = harness();
  routine(h.state, 'A');
  await h.tell();
  const phone = h.state.phones.phone;
  const open = Object.keys(phone.told)[0];
  phone.told[open] = 1;
  phone.told.old = 1;
  await h.tell();
  assert.deepEqual(Object.keys(phone.told), [open]);
});
test('a finished run held overnight is told even if its routine was deleted', async () => {
  const h = harness();
  h.state.phones.phone.finished = [key('A')];
  routine(h.state, 'A', 'finished');
  h.result({ ok: true, sent: 0, held: 'quiet' });
  await h.tell();
  delete h.state.routines[key('A')];
  h.sent.length = 0;
  h.result({ ok: true, sent: 1 });
  await h.tell();
  assert.deepEqual(h.sent.map((event) => event.title), ['A finished']);
});

test('a later finish does not replace an earlier refused one', async () => {
  const h = harness();
  h.state.phones.phone.finished = [key('A')];
  routine(h.state, 'A', 'finished');
  h.result({ ok: false, sent: 0 });
  await h.tell();
  h.state.routines[key('A')].finishedAt = now;
  h.result({ ok: true, sent: 1 });
  h.sent.length = 0;
  await h.tell();
  assert.equal(h.sent.length, 2);
  await h.tell();
  assert.equal(h.sent.length, 2);
});

async function morning(h) {
  h.result({ ok: true, sent: 0, held: 'quiet' });
  await h.tell();
  h.sent.length = 0;
  h.result({ ok: true, sent: 1 });
  await h.tell();
  return h.sent.map(({ title, text, open }) => ({ title, text, open }));
}
test('one routine that finished all night is one finished routine', async () => {
  const h = harness();
  h.state.phones.phone.finished = [key('A')];
  h.result({ ok: true, sent: 0, held: 'quiet' });
  for (let i = 9; i > 0; i--) {
    routine(h.state, 'A', 'finished');
    h.state.routines[key('A')].finishedAt = now - i * 60_000;
    await h.tell();
  }
  assert.deepEqual(await morning(h), [
    { title: 'A finished', text: 'Ada. Tap to see the result.', open: { kind: 'routine-alert', routine: key('A') } },
  ]);
});
test('three good runs finished and do not need a look', async () => {
  const h = harness();
  h.state.phones.phone.finished = ['A', 'B', 'C'].map(key);
  for (const name of ['A', 'B', 'C']) routine(h.state, name, 'finished');
  assert.deepEqual(await morning(h), [{ title: '3 routines finished', text: 'Tap to see them.', open: { kind: 'routines' } }]);
});
test('a failure among good runs is what the notice names', async () => {
  const h = harness();
  h.state.phones.phone.finished = ['B', 'C'].map(key);
  routine(h.state, 'A'); routine(h.state, 'B', 'finished'); routine(h.state, 'C', 'finished');
  assert.deepEqual(await morning(h), [{ title: 'A failed', text: '2 others finished. Tap to see them.', open: { kind: 'routines' } }]);
});
test('good runs beside a stopped Hermes do not need a look', async () => {
  const h = harness();
  h.state.phones.phone.finished = [key('A')];
  h.state.hermes.hermes = { stopped: true, lastUpAt: now - 600_000 };
  routine(h.state, 'A', 'finished');
  assert.deepEqual((await morning(h)).map(({ title, text }) => ({ title, text })), [
    { title: 'Hermes stopped', text: 'No answer since 11:50 AM. Its routines wait until it is back.' },
    { title: 'A finished', text: 'Ada. Tap to see the result.' },
  ]);
});
test('one missed check does not lose Hermes is back', async () => {
  const h = harness();
  const hermes = { stopped: true, lastUpAt: now - 600_000 };
  h.state.hermes.hermes = hermes;
  await h.tell();
  Object.assign(hermes, { stopped: false, backAt: now, wasDownFrom: hermes.lastUpAt, downFrom: null });
  h.result({ ok: true, sent: 0, held: 'quiet' });
  await h.tell();
  hermes.downFrom = now;
  h.result({ ok: true, sent: 1 });
  h.sent.length = 0;
  await h.tell();
  assert.equal(h.sent.length, 0);
  hermes.downFrom = null;
  await h.tell();
  assert.deepEqual(h.sent.map((event) => event.title), ['Hermes is back']);
});
test('a long outage is told in hours', async () => {
  const h = harness();
  const from = now - 724 * 60_000;
  const hermes = { stopped: true, lastUpAt: from };
  h.state.hermes.hermes = hermes;
  await h.tell();
  Object.assign(hermes, { stopped: false, backAt: now, wasDownFrom: from });
  await h.tell();
  assert.equal(h.sent[1].text, 'It was down for 12 hours 4 minutes. No routines were due.');
});
test('stopped and won’t start held overnight are one notice, and back still follows', async () => {
  const h = harness();
  const hermes = { stopped: true, lastUpAt: now - 3_600_000, wontStart: true, tries: [now - 60_000] };
  h.state.hermes.hermes = hermes;
  assert.deepEqual((await morning(h)).map(({ title }) => title), ['Hermes won’t start']);
  Object.assign(hermes, { stopped: false, wontStart: false, backAt: now, wasDownFrom: hermes.lastUpAt });
  h.sent.length = 0;
  await h.tell();
  assert.deepEqual(h.sent.map((event) => event.title), ['Hermes is back']);
});
