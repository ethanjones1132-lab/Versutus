import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { parseAntigravityUsage, readAntigravityPlan } from '../core/usage/antigravity-plan.mjs';
import { createWindowsJob } from '../core/cli-environments/windows-job.mjs';

const RECORD = [{ id: 'antigravity-local', tool: 'antigravity', adapterId: 'acp', enabled: true }];

/** Invented `agy usage --json` output in the shape documented for 1.5.22. */
const USAGE = {
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        {
          name: 'Claude and GPT models',
          buckets: [
            { id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0.10, reset_time: '2026-12-27T17:20:00Z' },
            { id: '3p-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.29, reset_time: '2027-01-03T10:00:00Z' },
          ],
        },
        {
          name: 'Gemini Models',
          buckets: [
            { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0, reset_time: '2026-12-27T17:20:00Z' },
            { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.12, reset_time: '1970-01-01T00:00:00Z' },
          ],
        },
      ],
    },
  },
};

function agyChild({ stdout = '', stderr = '', code = 0 } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.pid = 5152;
  child.kills = 0;
  child.kill = () => { child.kills += 1; child.emit('exit', 0); };
  setImmediate(() => {
    if (stderr) child.stderr.emit('data', stderr);
    if (stdout) child.stdout.emit('data', stdout);
    child.emit('close', code);
  });
  return child;
}

function reader({ stdout = JSON.stringify(USAGE), stderr = '', code = 0, records = RECORD, executable = 'C:\\Local\\agy\\bin\\agy.exe' } = {}) {
  let args = null;
  let kills = 0;
  let child = null;
  const jobFactory = () => createWindowsJob({
    platform: 'win32',
    killTree: async () => { kills += 1; child?.emit('exit', 0); },
  });
  return readAntigravityPlan({
    listEnvironments: async () => records,
    findImpl: async () => executable,
    spawnImpl: (command, actualArgs) => {
      args = actualArgs;
      child = agyChild({ stdout, stderr, code });
      return child;
    },
    parentEnv: {},
    platform: 'win32',
    jobFactory,
  }).then((plan) => ({ plan, args, kills }));
}

test('parseAntigravityUsage reads four limits under their model groups', () => {
  const parsed = parseAntigravityUsage(USAGE);
  assert.equal(parsed.id, 'antigravity');
  assert.equal(parsed.state, 'ok');
  assert.deepEqual(parsed.limits.map((limit) => [limit.id, limit.name, limit.percent, limit.minutes, limit.group]), [
    ['3p-5h', '5 hours', 90, 300, 'Claude and GPT models'],
    ['3p-weekly', 'Week', 71, 10080, 'Claude and GPT models'],
    ['gemini-5h', '5 hours', 100, 300, 'Gemini models'],
    ['gemini-weekly', 'Week', 88, 10080, 'Gemini models'],
  ]);
  assert.equal(parsed.limits[0].resetsAt, '2026-12-27T17:20:00Z');
  // The epoch reset means "not started", not a real refill moment.
  assert.equal(parsed.limits[3].resetsAt, undefined);
});

test('an unknown group keeps its own name and one bad row is dropped', () => {
  const payload = structuredClone(USAGE);
  payload.command.data.groups.push({
    name: 'Experimental models',
    buckets: [
      { id: 'exp-5h', window: '5h', remaining_fraction: 0.5 },
      { id: 'bad', window: '5h', remaining_fraction: '0.5' },
    ],
  });
  const parsed = parseAntigravityUsage(payload);
  assert.equal(parsed.state, 'ok');
  assert.equal(parsed.limits.at(-1).group, 'Experimental models');
  assert.equal(parsed.limits.at(-1).percent, 50);
  assert.equal(parsed.limits.some((limit) => limit.id === 'bad'), false);
});

test('all bad rows are unavailable, never a guessed number', () => {
  assert.equal(parseAntigravityUsage({}).state, 'unavailable');
  assert.equal(parseAntigravityUsage({ command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ id: 'x', window: '5h', remaining_fraction: 2 }] }] } } }).state, 'unavailable');
});

test('the reader runs agy usage --json and ends it', async () => {
  const { plan, args, kills } = await reader();
  assert.deepEqual(args, ['usage', '--json']);
  assert.equal(plan.state, 'ok');
  assert.equal(plan.limits.length, 4);
  assert.equal(kills, 1);
});

test('until agy is installed and connected, the plan is left off', async () => {
  assert.equal((await reader({ records: [] })).plan, null);
  assert.equal((await reader({ executable: null })).plan, null);
});

test('a signed-out agy reports signed-out and a bad answer is unavailable', async () => {
  const out = await reader({ stdout: '', stderr: 'Error: please sign in to view account usage', code: 1 });
  assert.equal(out.plan.state, 'signed-out');
  const bad = await reader({ stdout: 'not json', code: 0 });
  assert.equal(bad.plan.state, 'unavailable');
});
