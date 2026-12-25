import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readOpenCodePlan } from '../core/usage/opencode-plan.mjs';

const LIVE = {
  usage: {
    rolling: { status: 'ok', percent: 0, resetsAt: '2026-12-24T23:46:16.343Z' },
    weekly: { status: 'ok', percent: 44, resetsAt: '2026-12-28T00:00:00.000Z' },
    monthly: { status: 'rate-limited', percent: 73, resetsAt: '2026-12-24T23:46:16.343Z' },
  },
};

function fetchScripted(status, body, { location } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return {
      status,
      ok: status >= 200 && status < 300,
      headers: { get: (name) => (name.toLowerCase() === 'location' ? location : null) },
      async json() { return body; },
      async text() { return JSON.stringify(body ?? {}); },
    };
  };
  return { fetchImpl, calls };
}

test('OpenCode Go reports rolling, week and month, and a rate limit is out', async () => {
  const { fetchImpl, calls } = fetchScripted(200, LIVE);
  const plan = await readOpenCodePlan({ apiKey: 'go-key-secret', fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://opencode.ai/inference/go/v1/usage');
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[0].options.redirect, 'manual');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer go-key-secret');
  assert.equal(plan.id, 'opencode-go');
  assert.equal(plan.state, 'ok');
  assert.equal(plan.plan, undefined);
  assert.deepEqual(plan.limits.map((limit) => [limit.id, limit.name, limit.percent, limit.out]), [
    ['rolling', '5 hours', 0, false],
    ['weekly', 'Week', 44, false],
    ['monthly', 'Month', 73, true],
  ]);
  assert.equal(plan.limits[0].minutes, 300);
  assert.equal(plan.limits[0].resetsAt, '2026-12-24T23:46:16.343Z');
  assert.equal(plan.limits[0].startsAt, new Date(Date.parse('2026-12-24T23:46:16.343Z') - 300 * 60_000).toISOString());
  assert.equal(plan.limits[1].minutes, 10080);
  // One calendar month before the monthly reset, not thirty days.
  assert.equal(plan.limits[2].startsAt, '2026-11-24T23:46:16.343Z');
  assert.equal(JSON.stringify(plan).includes('go-key-secret'), false);
});

test('no key and a missing Go plan are left off; 401 is signed out', async () => {
  const none = await readOpenCodePlan({ apiKey: '', fetchImpl: async () => { throw new Error('called'); } });
  assert.equal(none, null);
  const missing = await readOpenCodePlan({ apiKey: undefined, fetchImpl: async () => { throw new Error('called'); } });
  assert.equal(missing, null);

  const forbidden = fetchScripted(403, { error: 'no go plan', token: 'leak' });
  assert.equal(await readOpenCodePlan({ apiKey: 'go-key-secret', fetchImpl: forbidden.fetchImpl }), null);

  const denied = fetchScripted(401, { error: 'bad token go-key-secret' });
  const signedOut = await readOpenCodePlan({ apiKey: 'go-key-secret', fetchImpl: denied.fetchImpl });
  assert.equal(signedOut.state, 'signed-out');
  assert.deepEqual(signedOut.limits, []);
  assert.equal(JSON.stringify(signedOut).includes('go-key-secret'), false);
  assert.equal(JSON.stringify(signedOut).includes('bad token'), false);
});

test('a redirect is not followed', async () => {
  const { fetchImpl, calls } = fetchScripted(302, { usage: LIVE.usage }, { location: 'https://evil.example/steal' });
  const plan = await readOpenCodePlan({ apiKey: 'go-key-secret', fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(plan.state, 'unavailable');
  assert.equal(JSON.stringify(plan).includes('evil.example'), false);
  assert.equal(JSON.stringify(plan).includes('go-key-secret'), false);
});

test('a month that starts on the 31st steps back to the last day', async () => {
  const { fetchImpl } = fetchScripted(200, {
    usage: { monthly: { status: 'ok', percent: 10, resetsAt: '2026-03-31T12:00:00.000Z' } },
  });
  const plan = await readOpenCodePlan({ apiKey: 'k', fetchImpl });
  assert.equal(plan.limits[0].startsAt, '2026-02-28T12:00:00.000Z');
});
