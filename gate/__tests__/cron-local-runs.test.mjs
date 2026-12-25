import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createGatewayMethods } from '../core/capabilities/gateway-methods.mjs';
import { createHermesBackend } from '../core/cli-environments/backends/hermes.mjs';

// Since 2026-11-08 Hermes names a scheduled run's session `local-<hash>`, which
// says nothing about its job. What still does is the title it writes when the
// run ends: "<job name> · Dec 24 12:18" (hermes-agent cron/scheduler.py,
// _finalize_cron_session). Without it a routine's results stopped at Nov 7.

const at = (day, hour) => new Date(2026, 11, day, hour, 15, 1).getTime();
const run = (id, title, started, extra = {}) => ({
  id, title, source: 'cron', started_at: started, ended_at: started + 60_000, end_reason: 'cron_complete', message_count: 3, ...extra,
});

function setup({ jobs, sessions, listJobs }) {
  const asked = { limits: [], sources: [], messages: [] };
  const backend = {
    listJobs: listJobs ?? (async () => ({ jobs })),
    async listSessions(limit, options) { asked.limits.push(limit); asked.sources.push(options?.source); return sessions; },
    async getSession(id) { return sessions.find((session) => session.id === id) ?? null; },
    async listMessages(id) { asked.messages.push(id); return [{ id: 'm1', role: 'assistant', content: 'done' }]; },
  };
  return { asked, methods: createGatewayMethods({ getBackend: () => backend }) };
}
const ids = (result) => result.data.map((entry) => entry.id);

const afternoon = { id: 'e1321add8e68', name: 'Kalshi Monster — afternoon maintenance (2pm)' };
const morning = { id: '299ebfc416a1', name: 'Kalshi Monster — morning maintenance (10am)' };

test('a run named local-… is found by its routine’s name, among the older ones, newest first', async () => {
  const { methods, asked } = setup({
    jobs: [afternoon, morning],
    sessions: [
      { id: 'cron_e1321add8e68_20261107_121503', source: 'cron', started_at: 1, ended_at: 2, message_count: 1 },
      run('local-aa23', 'Kalshi Monster — afternoon maintenance (2pm) · Dec 23 12:22', at(23, 12)),
      run('local-bb24', 'Kalshi Monster — afternoon maintenance (2pm) · Dec 24 12:18', at(24, 12), { end_reason: 'error' }),
      run('local-cc24', 'Kalshi Monster — morning maintenance (10am) · Dec 24 08:20', at(24, 8)),
    ],
  });
  const result = await methods['cron.runs']({ jobId: afternoon.id });
  assert.deepEqual(ids(result), ['local-bb24', 'local-aa23', 'cron_e1321add8e68_20261107_121503']);
  assert.equal(result.data[0].jobId, afternoon.id);
  assert.equal(result.data[0].at, '20261224_121501');
  assert.equal(result.data[0].status, 'failed');
  assert.equal(result.data[1].status, 'completed');
  assert.deepEqual(asked.sources, ['cron'], 'only scheduled chats are asked for');
});

test('the title is read the way Hermes writes it: spaces closed up, cut at 60, numbered when taken', async () => {
  const long = { id: 'long1', name: `  Weekly   ${'review '.repeat(12)}` };
  const written = long.name.trim().split(/\s+/).join(' ').slice(0, 60).trim();
  const { methods } = setup({
    jobs: [long],
    sessions: [
      run('local-1', `${written} · Dec 20 09:00`, at(20, 9)),
      run('local-2', `${written} · Dec 21 09:00 #2`, at(21, 9)),
      run('local-3', 'cron long1', at(19, 9)),
      run('local-4', 'cron long1 #3', at(18, 9)),
      run('local-5', 'cron long1 ab12cd', at(17, 9)),
      run('local-6', 'cron long12', at(16, 9)),
    ],
  });
  assert.deepEqual(ids(await methods['cron.runs']({ jobId: 'long1' })), ['local-2', 'local-1', 'local-3', 'local-4', 'local-5']);
});

test('a chat the person named like a routine is not one of its results', async () => {
  const { methods } = setup({
    jobs: [afternoon],
    sessions: [
      run('local-1', `${afternoon.name} · Dec 20 09:00`, at(20, 9), { source: 'cli' }),
      run('local-2', `${afternoon.name} notes · Dec 20 09:00`, at(20, 9)),
      run('local-3', null, at(20, 9)),
    ],
  });
  assert.deepEqual(ids(await methods['cron.runs']({ jobId: afternoon.id })), []);
});

test('two routines with one name show neither the other’s results', async () => {
  const { methods } = setup({
    jobs: [{ id: 'a1', name: 'Daily' }, { id: 'b2', name: 'Daily' }],
    sessions: [run('local-1', 'Daily · Dec 20 09:00', at(20, 9)), { id: 'cron_a1_20261107_090000', source: 'cron', started_at: 1, ended_at: 2 }],
  });
  assert.deepEqual(ids(await methods['cron.runs']({ jobId: 'a1' })), ['cron_a1_20261107_090000']);
});

test('older results still show when the routines cannot be read', async () => {
  const { methods } = setup({
    listJobs: async () => { throw new Error('busy'); },
    sessions: [{ id: 'cron_a1_20261107_090000', source: 'cron', started_at: 1, ended_at: 2 }],
  });
  assert.deepEqual(ids(await methods['cron.runs']({ jobId: 'a1' })), ['cron_a1_20261107_090000']);
});

test('a local-… run opens, and a chat that is not a scheduled run stays closed', async () => {
  const { methods, asked } = setup({
    jobs: [afternoon],
    sessions: [run('local-1', `${afternoon.name} · Dec 20 09:00`, at(20, 9)), run('local-2', 'My chat', at(20, 9), { source: 'cli' })],
  });
  const opened = await methods['cron.transcript']({ runId: 'local-1' });
  assert.equal(opened.data[0].text, 'done');
  await assert.rejects(() => methods['cron.transcript']({ runId: 'local-2' }), /is not a cron run id/);
  await assert.rejects(() => methods['cron.transcript']({ runId: 'local-gone' }), /is not a cron run id/);
  assert.deepEqual(asked.messages, ['local-1']);
});

test('Hermes is asked for one kind of chat when a kind is named', async () => {
  const urls = [];
  const backend = createHermesBackend({
    baseUrl: 'http://hermes.test',
    fetchImpl: async (url) => { urls.push(String(url)); return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }); },
  });
  await backend.listSessions(200, { source: 'cron' });
  await backend.listSessions(undefined, { source: 'cron' });
  await backend.listSessions(5);
  assert.deepEqual(urls.map((url) => url.replace('http://hermes.test', '')), ['/api/sessions?limit=200&source=cron', '/api/sessions?source=cron', '/api/sessions?limit=5']);
});
