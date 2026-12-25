import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { createWindowsJob } from '../core/cli-environments/windows-job.mjs';
import { readClaudePlan } from '../core/usage/claude-plan.mjs';

const SIGNED_OUT = { subscription_type: null, rate_limits_available: false, rate_limits: null };

const SIGNED_IN = {
  subscription_type: 'pro',
  rate_limits_available: true,
  rate_limits: {
    five_hour: { used_percentage: 22, resets_at: 1798144911 },
    seven_day: { used_percentage: 38, resets_at: 1798322294 },
    seven_day_oauth_apps: { utilization: 90, resets_at: 1798322294 },
    seven_day_opus: { utilization: 40, resets_at: 1798322294 },
    seven_day_sonnet: { utilization: 15, resets_at: 1798322294 },
    seven_day_extra: { utilization: 9, resets_at: 1798322294 },
    model_scoped: [
      { display_name: 'Haiku', utilization: 12, resets_at: '2026-12-31T18:00:00.000Z' },
      { display_name: 'Fable', utilization: null, resets_at: '2026-12-31T18:00:00.000Z' },
    ],
    idle_week: { utilization: null, resets_at: '2026-12-31T18:00:00.000Z' },
  },
};

/**
 * A Claude process that answers control requests and records how it was started.
 * `usage` is the get_usage payload. `hang` never answers get_usage.
 */
function claudeChild(usage, { hang = false } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = new EventEmitter();
  child.pid = 5150;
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
      const subtype = message?.request?.subtype;
      if (subtype === 'get_usage' && hang) return true;
      const response = subtype === 'get_usage' ? usage : { commands: [] };
      setImmediate(() => child.stdout.emit('data', `${JSON.stringify({
        type: 'control_response',
        response: { subtype: 'success', request_id: message.request_id, response },
      })}\n`));
    }
    return true;
  };
  return child;
}

function run(usage, extra = {}) {
  const killed = [];
  let child;
  const spawnImpl = (command, args, options) => {
    child = claudeChild(usage, extra);
    child.command = command;
    child.args = args;
    child.env = options.env;
    return child;
  };
  const jobFactory = () => createWindowsJob({
    platform: 'win32',
    killTree: async (pid) => { killed.push(pid); },
  });
  const promise = readClaudePlan({
    executable: 'C:\\claude.exe',
    spawnImpl,
    parentEnv: { PATH: 'C:\\Windows', ANTHROPIC_API_KEY: 'sk-ant-secret', USERPROFILE: 'C:\\Users\\ethan' },
    platform: 'win32',
    jobFactory,
  });
  return promise.then((plan) => ({ plan, child, killed }));
}

test('Claude is asked with initialize then get_usage and no message', async () => {
  const { plan, child, killed } = await run(SIGNED_IN);
  assert.equal(child.command, 'C:\\claude.exe');
  assert.deepEqual(child.args, [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--no-session-persistence',
  ]);
  const sent = child.writes.join('').trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(sent.map((message) => message.request.subtype), ['initialize', 'get_usage']);
  assert.equal(sent.every((message) => message.type === 'control_request'), true);
  assert.equal(child.writes.join('').includes('"type":"user"'), false);
  assert.equal(child.env.PATH, 'C:\\Windows');
  assert.equal(child.env.USERPROFILE, 'C:\\Users\\ethan');
  assert.equal(Object.hasOwn(child.env, 'ANTHROPIC_API_KEY'), false);
  assert.deepEqual(killed, [5150]);

  assert.equal(plan.id, 'claude');
  assert.equal(plan.state, 'ok');
  assert.equal(plan.plan, 'Pro');
  assert.deepEqual(plan.limits.map((limit) => [limit.id, limit.name, limit.percent, limit.minutes]), [
    ['five_hour', '5 hours', 22, 300],
    ['seven_day', 'Week', 38, 10080],
    ['seven_day_opus', 'Week, Opus', 40, 10080],
    ['seven_day_sonnet', 'Week, Sonnet', 15, 10080],
    ['seven_day_extra', 'Seven day extra', 9, undefined],
    ['model:haiku', 'Week, Haiku', 12, 10080],
  ]);
  const names = plan.limits.map((limit) => limit.name);
  assert.equal(names.includes('Week, OAuth apps') || names.some((name) => /oauth/i.test(name)), false);
  assert.equal(names.includes('Week, Fable'), false);
  assert.equal(plan.limits[0].resetsAt, new Date(1798144911 * 1000).toISOString());
  assert.equal(plan.limits[0].startsAt, new Date((1798144911 - 300 * 60) * 1000).toISOString());
  assert.equal(plan.limits[0].out, false);
  assert.equal(JSON.stringify(plan).includes('sk-ant'), false);
});

test('a signed-out Claude answers signed out and keeps no raw payload', async () => {
  const { plan } = await run(SIGNED_OUT);
  assert.equal(plan.state, 'signed-out');
  assert.deepEqual(plan.limits, []);
  assert.equal(Object.hasOwn(plan, 'plan'), false);
});

test('a shape with no documented percent is unavailable', async () => {
  const { plan } = await run({ subscription_type: 'pro', rate_limits: { five_hour: { tokens: 12 } } });
  assert.equal(plan.state, 'unavailable');
  assert.deepEqual(plan.limits, []);
  assert.equal(JSON.stringify(plan).includes('tokens'), false);
});

test('utilization is a percent from 0 to 100, not the header fraction', async () => {
  const { plan } = await run({
    subscription_type: 'pro',
    rate_limits_available: true,
    rate_limits: { five_hour: { utilization: 0.15, resets_at: '2026-12-24T18:00:00.000Z' } },
  });
  // get_usage utilization is "Percentage of the window used, 0-100".
  // 0.15 stays 0.15. It is not the 0-1 response header, so it is not 15.
  assert.equal(plan.state, 'ok');
  assert.equal(plan.limits[0].percent, 0.15);
  assert.equal(plan.limits[0].resetsAt, '2026-12-24T18:00:00.000Z');
});

test('used_percentage is 0 to 100 even when the number is small', async () => {
  const { plan } = await run({
    subscription_type: 'max',
    rate_limits_available: true,
    rate_limits: { five_hour: { used_percentage: 0.4, resets_at: 1798144911 } },
  });
  // Documented scale is 0 to 100. 0.4 stays 0.4; it is not read as 40.
  assert.equal(plan.state, 'ok');
  assert.equal(plan.limits[0].percent, 0.4);
  assert.equal(plan.plan, 'Max');
});

test('the process tree is killed when the read is aborted', async () => {
  const killed = [];
  const controller = new AbortController();
  let child;
  const pending = readClaudePlan({
    executable: 'C:\\claude.exe',
    signal: controller.signal,
    spawnImpl: () => {
      child = claudeChild(SIGNED_IN, { hang: true });
      return child;
    },
    parentEnv: { PATH: 'C:\\Windows' },
    platform: 'win32',
    jobFactory: () => createWindowsJob({
      platform: 'win32',
      killTree: async (pid) => { killed.push(pid); },
    }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  const plan = await pending;
  assert.equal(plan.state, 'unavailable');
  assert.deepEqual(killed, [5150]);
  assert.equal(child.kills > 0, true);
});
