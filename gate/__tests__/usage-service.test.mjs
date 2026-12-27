import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createUsageService } from '../core/usage/service.mjs';

function ok(id, percent, extra = {}) {
  return {
    id,
    state: 'ok',
    limits: [{ id: 'primary', name: 'Week', percent, minutes: 10080, out: percent >= 100, resetsAt: '2026-12-28T00:00:00.000Z' }],
    ...extra,
  };
}

function harness({ readers, timeoutMs = 50, cacheMs = 60_000, freshMinMs = 10_000 } = {}) {
  let clock = Date.parse('2026-12-24T18:46:00.000Z');
  const recorded = [];
  const history = {
    async record(plan) { recorded.push({ id: plan.id, percent: plan.limits[0]?.percent, at: new Date(clock).toISOString() }); },
    async days(plan) {
      return plan.id === 'chatgpt' ? [{ date: '2026-12-24', percent: 4 }] : undefined;
    },
  };
  const service = createUsageService({
    readers,
    history,
    now: () => new Date(clock),
    timeoutMs,
    cacheMs,
    freshMinMs,
  });
  return {
    service,
    recorded,
    advance(ms) { clock += ms; },
    at() { return new Date(clock).toISOString(); },
  };
}

test('a slow plan does not hold the others, and a failure keeps the last good read', async () => {
  let chatgptCalls = 0;
  const readers = {
    chatgpt: () => {
      chatgptCalls += 1;
      if (chatgptCalls === 1) return ok('chatgpt', 89, { plan: 'Plus', accountId: 'acct_no' });
      return new Promise(() => {});
    },
    claude: async () => ({ id: 'claude', state: 'signed-out', limits: [], detail: 'token sk-live' }),
    'opencode-go': async () => null,
  };
  const { service, recorded, advance, at } = harness({ readers, timeoutMs: 30 });
  const first = await service.read();
  assert.equal(first.readAt, at());
  assert.deepEqual(first.plans.map((plan) => plan.id), ['chatgpt', 'claude']);
  assert.equal(first.plans[0].plan, 'Plus');
  assert.equal(first.plans[0].limits[0].percent, 89);
  assert.deepEqual(first.plans[0].days, [{ date: '2026-12-24', percent: 4 }]);
  assert.equal(first.plans[1].state, 'signed-out');
  assert.equal(JSON.stringify(first).includes('acct_no'), false);
  assert.equal(JSON.stringify(first).includes('sk-live'), false);
  assert.equal(JSON.stringify(first).includes('detail'), false);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].id, 'chatgpt');

  advance(61_000);
  const second = await service.read();
  assert.equal(second.plans[0].state, 'ok');
  assert.equal(second.plans[0].limits[0].percent, 89);
  assert.equal(second.plans[0].readAt, first.plans[0].readAt);
  assert.equal(second.plans[1].state, 'signed-out');
  assert.equal(second.readAt, at());
});

test('callers share one answer for 60 seconds, and fresh skips it at most every 10', async () => {
  let calls = 0;
  const readers = {
    chatgpt: async () => { calls += 1; return ok('chatgpt', calls); },
    claude: async () => null,
    'opencode-go': async () => null,
  };
  const { service, advance } = harness({ readers });
  const first = service.read();
  const second = service.read();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(a, b);
  assert.equal(a.plans[0].limits[0].percent, 1);

  advance(30_000);
  const cached = await service.read();
  assert.equal(calls, 1);
  assert.equal(cached.plans[0].limits[0].percent, 1);

  const fresh = await service.read({ fresh: true });
  assert.equal(calls, 2);
  assert.equal(fresh.plans[0].limits[0].percent, 2);

  advance(5_000);
  const tooSoon = await service.read({ fresh: true });
  assert.equal(calls, 2);
  assert.equal(tooSoon.plans[0].limits[0].percent, 2);

  advance(6_000);
  const again = await service.read({ fresh: true });
  assert.equal(calls, 3);
  assert.equal(again.plans[0].limits[0].percent, 3);
});

test('one plan is read once even when two callers ask together', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const readers = {
    chatgpt: () => {
      calls += 1;
      return gate.then(() => ok('chatgpt', 10));
    },
    claude: async () => ok('claude', 3),
    'opencode-go': async () => ok('opencode-go', 1),
  };
  const { service } = harness({ readers, cacheMs: 0 });
  const pending = Promise.all([service.read(), service.read()]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  release();
  const [left, right] = await pending;
  assert.equal(left.plans.length, 3);
  assert.equal(right.plans[0].limits[0].percent, 10);
});

test('five plans keep a fixed order and a limit carries its group', async () => {
  const readers = {
    antigravity: async () => ({
      id: 'antigravity', state: 'ok',
      limits: [
        { id: '3p-5h', name: '5 hours', percent: 90, group: 'Claude and GPT models' },
        { id: 'gemini-5h', name: '5 hours', percent: 100, group: 'Gemini models' },
      ],
    }),
    grok: async () => ok('grok', 86, { plan: 'SuperGrok' }),
    'opencode-go': async () => ok('opencode-go', 27),
    claude: async () => ok('claude', 62),
    chatgpt: async () => ok('chatgpt', 32),
  };
  const { service } = harness({ readers });
  const body = await service.read();
  assert.deepEqual(body.plans.map((plan) => plan.id), ['chatgpt', 'claude', 'opencode-go', 'grok', 'antigravity']);
  assert.equal(body.plans[3].plan, 'SuperGrok');
  assert.deepEqual(body.plans[4].limits.map((limit) => limit.group), ['Claude and GPT models', 'Gemini models']);
});
