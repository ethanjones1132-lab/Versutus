import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { createWindowsJob } from '../core/cli-environments/windows-job.mjs';
import { readCodexPlan, openShortLivedCodex } from '../core/usage/codex-plan.mjs';

// The shape checked on the PC: seconds, not milliseconds, and an account id
// that must never leave the reader.
const LIVE = {
  rateLimits: {
    primary: { usedPercent: 53, windowDurationMins: 300, resetsAt: 1798144911 },
    secondary: { usedPercent: 89, windowDurationMins: 10080, resetsAt: 1798322294 },
    planType: 'plus',
  },
  rateLimitsByLimitId: {
    codex: {
      primary: { usedPercent: 53, windowDurationMins: 300, resetsAt: 1798144911 },
      secondary: { usedPercent: 89, windowDurationMins: 10080, resetsAt: 1798322294 },
      planType: 'plus',
    },
    review: {
      primary: { usedPercent: 12, windowDurationMins: 1440, resetsAt: 1798200000 },
    },
  },
  accountId: 'acct_must_not_leak',
};

function rpcAnswering(result, { fail } = {}) {
  const calls = [];
  return {
    calls,
    request(method, params) {
      calls.push({ method, params });
      if (fail) return Promise.reject(fail);
      if (method === 'account/rateLimits/read') return Promise.resolve(result);
      return Promise.resolve({});
    },
    notify(method, params) {
      calls.push({ method, params, notify: true });
    },
  };
}

test('ChatGPT limits come from account/rateLimits/read and leave the account id behind', async () => {
  const rpc = rpcAnswering(LIVE);
  let opened = false;
  const plan = await readCodexPlan({
    liveRpc: async () => rpc,
    open: async () => { opened = true; throw new Error('should reuse the live connection'); },
  });

  assert.equal(opened, false);
  assert.deepEqual(rpc.calls.map((call) => call.method), ['account/rateLimits/read']);
  assert.equal(plan.id, 'chatgpt');
  assert.equal(plan.state, 'ok');
  assert.equal(plan.plan, 'Plus');
  assert.deepEqual(plan.limits.map((limit) => limit.name), ['5 hours', 'Week', 'Day']);
  assert.equal(plan.limits[0].id, 'primary');
  assert.equal(plan.limits[0].percent, 53);
  assert.equal(plan.limits[0].minutes, 300);
  assert.equal(plan.limits[0].out, false);
  assert.equal(plan.limits[0].resetsAt, new Date(1798144911 * 1000).toISOString());
  assert.equal(plan.limits[0].startsAt, new Date((1798144911 - 300 * 60) * 1000).toISOString());
  assert.equal(plan.limits[1].percent, 89);
  assert.equal(plan.limits[1].id, 'secondary');
  // The matching `codex` bucket is the same limits. `review` is a further one.
  assert.equal(plan.limits[2].id, 'review:primary');
  assert.equal(plan.limits[2].percent, 12);
  assert.equal(plan.limits[2].minutes, 1440);
  const dumped = JSON.stringify(plan);
  assert.equal(dumped.includes('acct_must_not_leak'), false);
  assert.equal(dumped.includes('accountId'), false);
});

test('a limit at 100 percent is out', async () => {
  const rpc = rpcAnswering({
    rateLimits: {
      primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1798144911 },
      planType: 'pro',
    },
  });
  const plan = await readCodexPlan({ liveRpc: async () => rpc, open: async () => { throw new Error('no'); } });
  assert.equal(plan.plan, 'Pro');
  assert.equal(plan.limits[0].out, true);
  assert.equal(plan.limits[0].percent, 100);
});

test('a sign-in refusal is signed out, and the refusal text stays here', async () => {
  const rpc = rpcAnswering(null, { fail: Object.assign(new Error('not logged in: token sk-live'), { rpcCode: 401 }) });
  const plan = await readCodexPlan({ liveRpc: async () => rpc, open: async () => { throw new Error('no'); } });
  assert.equal(plan.state, 'signed-out');
  assert.deepEqual(plan.limits, []);
  assert.equal(JSON.stringify(plan).includes('sk-live'), false);
  assert.equal(JSON.stringify(plan).includes('not logged in'), false);
});

test('a short-lived app-server is initialized, read, and closed with its tree', async () => {
  const killed = [];
  let child;
  const spawnImpl = (command, args, options) => {
    child = answeringAppServer(LIVE);
    child.command = command;
    child.args = args;
    child.env = options.env;
    child.cwd = options.cwd;
    return child;
  };
  const plan = await readCodexPlan({
    liveRpc: async () => null,
    open: () => openShortLivedCodex({
      record: {
        id: 'codex-local',
        executable: { path: 'C:\\codex.exe' },
        workspacePolicy: { defaultRoot: 'C:\\ws' },
      },
      spawnImpl,
      parentEnv: { PATH: 'C:\\Windows', OPENAI_API_KEY: 'sk-parent' },
      platform: 'win32',
      jobFactory: () => createWindowsJob({
        platform: 'win32',
        killTree: async (pid) => { killed.push(pid); },
      }),
    }),
  });

  assert.equal(plan.state, 'ok');
  assert.equal(plan.limits[1].percent, 89);
  assert.deepEqual(child.methods, ['initialize', 'initialized', 'account/rateLimits/read']);
  assert.equal(child.env.PATH, 'C:\\Windows');
  assert.equal(Object.hasOwn(child.env, 'OPENAI_API_KEY'), false);
  assert.equal(child.cwd, 'C:\\ws');
  assert.deepEqual(child.args, ['app-server']);
  assert.deepEqual(killed, [child.pid]);
  assert.equal(child.kills > 0, true);
});

test('a short-lived app-server is closed when the read fails', async () => {
  const killed = [];
  const plan = await readCodexPlan({
    liveRpc: async () => null,
    open: () => openShortLivedCodex({
      record: { id: 'codex-local', executable: { path: 'C:\\codex.exe' } },
      spawnImpl: () => answeringAppServer(null, { exit: true }),
      jobFactory: () => createWindowsJob({
        platform: 'win32',
        killTree: async (pid) => { killed.push(pid); },
      }),
    }),
  });
  assert.equal(plan.state, 'unavailable');
  assert.equal(killed.length, 1);
});

/** An app-server that speaks one JSON object per line and records what it was asked. */
function answeringAppServer(result, { exit = false } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = new EventEmitter();
  child.pid = 4321;
  child.kills = 0;
  child.methods = [];
  child.kill = () => { child.kills += 1; child.emit('exit', 0); };
  child.stdin.write = (line) => {
    const request = JSON.parse(line);
    child.methods.push(request.method);
    if (request.method === 'initialized') return true;
    if (exit) {
      setImmediate(() => child.emit('exit', 1));
      return true;
    }
    const body = request.method === 'account/rateLimits/read'
      ? { result }
      : { result: {} };
    setImmediate(() => child.stdout.emit('data', `${JSON.stringify({ jsonrpc: '2.0', id: request.id, ...body })}\n`));
    return true;
  };
  return child;
}
