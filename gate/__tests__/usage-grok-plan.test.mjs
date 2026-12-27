import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { GROK_BILLING_METHOD, parseGrokBilling, readGrokPlan } from '../core/usage/grok-plan.mjs';
import { createWindowsJob } from '../core/cli-environments/windows-job.mjs';

const START = '2026-12-24T10:00:00Z';
const END = '2026-12-31T10:00:00Z';
const RECORD = [{ id: 'grok-local', tool: 'grok', adapterId: 'acp', enabled: true }];
const BILLING = {
  config: { creditUsagePercent: 86, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: START, end: END } },
  subscription_tier: 'SuperGrok',
};

/** A fake Grok stdio process that answers initialize and `_x.ai/billing` only. */
function grokChild(answer = {}, { hang = false } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = new EventEmitter();
  child.pid = 5151;
  child.kills = 0;
  child.writes = [];
  child.kill = () => { child.kills += 1; child.emit('exit', 0); };
  let buffer = '';
  child.stdin.write = (chunk) => {
    child.writes.push(String(chunk));
    buffer += String(chunk);
    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      const message = JSON.parse(line);
      setImmediate(() => {
        if (message.method === 'initialize') {
          child.stdout.emit('data', `${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: 1 } })}\n`);
        } else if (message.method === GROK_BILLING_METHOD && !hang) {
          const body = answer.error
            ? { jsonrpc: '2.0', id: message.id, error: { code: answer.error.code ?? -32601, message: answer.error.message } }
            : { jsonrpc: '2.0', id: message.id, result: answer };
          child.stdout.emit('data', `${JSON.stringify(body)}\n`);
        }
      });
    }
    return true;
  };
  return child;
}

function reader(answer, { records = RECORD, executable = 'C:\\Tools\\grok.exe', hang = false, signal } = {}) {
  let child = null;
  let args = null;
  let killed = 0;
  const jobFactory = () => createWindowsJob({
    platform: 'win32',
    killTree: async () => { killed += 1; child?.emit('exit', 0); },
  });
  const work = readGrokPlan({
    listEnvironments: async () => records,
    findImpl: async () => executable,
    signal,
    spawnImpl: (command, actualArgs) => {
      args = actualArgs;
      child = grokChild(answer, { hang });
      return child;
    },
    parentEnv: { PATH: 'C:\\Windows', USERPROFILE: 'C:\\Users\\ethan' },
    platform: 'win32',
    jobFactory,
  });
  return work.then((plan) => ({ plan, child, args, killed, get killedCount() { return killed; } }));
}

test('parseGrokBilling reads the weekly limit, minutes, reset and tier', () => {
  const parsed = parseGrokBilling(BILLING);
  assert.equal(parsed.id, 'grok');
  assert.equal(parsed.state, 'ok');
  assert.equal(parsed.plan, 'SuperGrok');
  assert.deepEqual(parsed.limits, [{
    id: 'grok-week',
    name: 'Week',
    percent: 86,
    minutes: 10080,
    startsAt: START,
    resetsAt: END,
  }]);
});

test('a new billing shape is unavailable, never a guessed number', () => {
  const bad = [
    { error: { code: -32601, message: 'method not found' } },
    {},
    { config: { currentPeriod: BILLING.config.currentPeriod } },
    { config: { creditUsagePercent: '86', currentPeriod: BILLING.config.currentPeriod } },
    { config: { creditUsagePercent: -1, currentPeriod: BILLING.config.currentPeriod } },
    { config: { creditUsagePercent: 101, currentPeriod: BILLING.config.currentPeriod } },
    { config: { creditUsagePercent: 86, currentPeriod: { type: 'USAGE_PERIOD_TYPE_UNKNOWN' } } },
  ];
  for (const answer of bad) {
    const parsed = parseGrokBilling(answer);
    assert.equal(parsed.state, 'unavailable', JSON.stringify(answer));
    assert.deepEqual(parsed.limits, []);
  }
  assert.equal(parseGrokBilling({ error: { code: -32000, message: 'not signed in' } }).state, 'signed-out');
});

test('a percent that falls by more than a point inside the same period is unavailable', () => {
  const previous = { key: START, percent: 86 };
  assert.equal(parseGrokBilling(BILLING, { previous }).state, 'ok');
  assert.equal(parseGrokBilling({ ...BILLING, config: { ...BILLING.config, creditUsagePercent: 85 } }, { previous }).state, 'ok');
  assert.equal(parseGrokBilling({ ...BILLING, config: { ...BILLING.config, creditUsagePercent: 42 } }, { previous }).state, 'unavailable');
});

test('the reader starts Grok once with its exact asking arguments, asks and ends it', async () => {
  const { plan, child, args, killedCount } = await reader(BILLING);
  assert.deepEqual(args, ['--permission-mode', 'default', 'agent', '--no-leader', 'stdio']);
  assert.equal(plan.state, 'ok');
  assert.equal(plan.limits[0].percent, 86);
  assert.equal(killedCount, 1);
  assert.ok(child.kills >= 0);
  assert.equal(child.writes.length, 2);
});

test('method not found is unavailable and -32000 is signed-out', async () => {
  const missing = await reader({ error: { code: -32601, message: 'method not found' } });
  assert.equal(missing.plan.state, 'unavailable');
  assert.equal(missing.killedCount, 1);
  const out = await reader({ error: { code: -32000, message: 'not signed in' } });
  assert.equal(out.plan.state, 'signed-out');
  assert.equal(out.killedCount, 1);
});

test('no program or no connected environment leaves the plan off', async () => {
  assert.equal((await reader(BILLING, { records: [] })).plan, null);
  assert.equal((await reader(BILLING, { executable: null })).plan, null);
});

test('an aborted read ends the child and reports unavailable', async () => {
  const controller = new AbortController();
  const work = reader({}, { hang: true, signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  const { plan, killedCount } = await work;
  assert.equal(plan.state, 'unavailable');
  assert.equal(killedCount, 1);
});

test('the billing method keeps its leading underscore', () => {
  assert.equal(GROK_BILLING_METHOD, '_x.ai/billing');
});
