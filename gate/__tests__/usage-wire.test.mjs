import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { createWindowsJob } from '../core/cli-environments/windows-job.mjs';
import { createGateUsageService } from '../core/usage/wire.mjs';

const LIVE = {
  rateLimits: {
    primary: { usedPercent: 53, windowDurationMins: 300, resetsAt: 1798144911 },
    secondary: { usedPercent: 89, windowDurationMins: 10080, resetsAt: 1798322294 },
    planType: 'plus',
  },
};

function appServer(result) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = new EventEmitter();
  child.pid = 4400;
  child.kills = 0;
  child.kill = () => { child.kills += 1; child.emit('exit', 0); };
  child.stdin.write = (line) => {
    const request = JSON.parse(line);
    if (!request.id) return true;
    const body = request.method === 'account/rateLimits/read' ? result : {};
    setImmediate(() => child.stdout.emit('data', `${JSON.stringify({ jsonrpc: '2.0', id: request.id, result: body })}\n`));
    return true;
  };
  return child;
}

function claudeProcess(payload) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = new EventEmitter();
  child.pid = 4401;
  child.kills = 0;
  child.kill = () => { child.kills += 1; child.emit('exit', 0); };
  let buffer = '';
  child.stdin.write = (chunk) => {
    buffer += String(chunk);
    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      const message = JSON.parse(line);
      const response = message.request.subtype === 'get_usage' ? payload : {};
      setImmediate(() => child.stdout.emit('data', `${JSON.stringify({
        type: 'control_response',
        response: { subtype: 'success', request_id: message.request_id, response },
      })}\n`));
    }
    return true;
  };
  return child;
}

test('a linked Codex that is already up is read on that connection', async () => {
  const calls = [];
  let spawned = 0;
  const service = createGateUsageService({
    gateHome: 'unused',
    parentEnv: {},
    listEnvironments: async () => [{ id: 'codex-local', adapterId: 'codex', enabled: true, executable: { path: 'C:\\codex.exe' } }],
    liveCodexRpc: () => ({
      request(method) {
        calls.push(method);
        return Promise.resolve(LIVE);
      },
      notify() {},
    }),
    spawnImpl: () => { spawned += 1; throw new Error('spawned'); },
    history: { async record() {}, async days() { return undefined; } },
  });
  const body = await service.read();
  assert.deepEqual(calls, ['account/rateLimits/read']);
  assert.equal(spawned, 0);
  assert.equal(body.plans[0].id, 'chatgpt');
  assert.equal(body.plans[0].limits[1].percent, 89);
  assert.equal(JSON.stringify(body).includes('accountId'), false);
});

test('a Codex that is not up gets a short-lived app-server that is closed', async () => {
  const killed = [];
  let child;
  const service = createGateUsageService({
    gateHome: 'unused',
    parentEnv: { PATH: 'C:\\Windows', OPENAI_API_KEY: 'sk-no' },
    platform: 'win32',
    listEnvironments: async () => [{
      id: 'codex-local', adapterId: 'codex', enabled: true,
      executable: { path: 'C:\\codex.exe' },
      workspacePolicy: { defaultRoot: 'C:\\ws' },
    }],
    liveCodexRpc: () => null,
    spawnImpl: (command, args, options) => {
      child = appServer(LIVE);
      child.command = command;
      child.args = args;
      child.env = options.env;
      return child;
    },
    jobFactory: () => createWindowsJob({
      platform: 'win32',
      killTree: async (pid) => { killed.push(pid); },
    }),
    history: { async record() {}, async days() { return undefined; } },
  });
  const body = await service.read();
  assert.equal(body.plans[0].state, 'ok');
  assert.deepEqual(child.args, ['app-server']);
  assert.equal(Object.hasOwn(child.env, 'OPENAI_API_KEY'), false);
  assert.deepEqual(killed, [4400]);
});

test('OpenCode uses the Gate key, then the environment key, and Claude uses its executable', async () => {
  const fetches = [];
  let claude;
  const records = [
    { id: 'claude-local', adapterId: 'claude-code', enabled: true, executable: { path: 'C:\\claude.exe' } },
    { id: 'oc-local', adapterId: 'opencode', enabled: true, executable: { path: 'C:\\opencode.exe' } },
  ];
  const service = createGateUsageService({
    gateHome: 'unused',
    parentEnv: { PATH: 'C:\\Windows', OPENCODE_API_KEY: 'go-from-gate' },
    platform: 'win32',
    listEnvironments: async () => records,
    liveCodexRpc: () => null,
    credentialsFor: async () => ({ OPENCODE_API_KEY: 'go-from-binding' }),
    fetchImpl: async (url, options) => {
      fetches.push({ url, authorization: options.headers.Authorization });
      return {
        status: 200,
        ok: true,
        async json() {
          return { usage: { weekly: { status: 'ok', percent: 44, resetsAt: '2026-12-28T00:00:00.000Z' } } };
        },
      };
    },
    spawnImpl: (command, args) => {
      claude = claudeProcess({
        subscription_type: null,
        rate_limits_available: false,
        rate_limits: null,
      });
      claude.command = command;
      claude.args = args;
      return claude;
    },
    jobFactory: () => createWindowsJob({ platform: 'linux' }),
    history: { async record() {}, async days() { return undefined; } },
  });
  const body = await service.read();
  assert.equal(fetches[0].url, 'https://opencode.ai/inference/go/v1/usage');
  assert.equal(fetches[0].authorization, 'Bearer go-from-gate');
  assert.equal(JSON.stringify(body).includes('go-from-gate'), false);
  assert.equal(body.plans.find((plan) => plan.id === 'opencode-go').limits[0].percent, 44);
  assert.equal(body.plans.find((plan) => plan.id === 'claude').state, 'signed-out');
  assert.equal(claude.command, 'C:\\claude.exe');
  assert.equal(claude.kills > 0, true);
});

test('with no Gate key, OpenCode uses the bound key; a forbidden Go plan is left off', async () => {
  const service = createGateUsageService({
    gateHome: 'unused',
    parentEnv: { PATH: 'C:\\Windows' },
    listEnvironments: async () => [{ id: 'oc-local', adapterId: 'opencode', enabled: true }],
    credentialsFor: async () => ({ OPENCODE_API_KEY: 'go-from-binding' }),
    fetchImpl: async (_url, options) => {
      assert.equal(options.headers.Authorization, 'Bearer go-from-binding');
      return { status: 403, ok: false, async json() { return { error: 'no go' }; } };
    },
    history: { async record() {}, async days() { return undefined; } },
  });
  const body = await service.read();
  assert.deepEqual(body.plans, []);
  assert.equal(JSON.stringify(body).includes('go-from-binding'), false);
});
