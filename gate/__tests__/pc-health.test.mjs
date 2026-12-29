import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createPcHealth } from '../core/pc-health.mjs';
import { buildManifest } from '../core/manifest.mjs';
import { workbench } from './fixtures/workbench.mjs';

const core = (busy, idle) => ({ times: { user: busy, nice: 0, sys: 0, idle, irq: 0 } });
const task = (name, pid, kilobytes) => `"${name}","${pid}","Console","1","${kilobytes} K"`;
const TASKS = [
  task('chrome.exe', 1, '1,000,000'), task('chrome.exe', 2, '3,000,000'),
  task('llama-server.exe', 3, '18.000.000'), task('node.exe', 4, '1 300 000'),
  task('tiny.exe', 5, '10'),
].join('\r\n');

/** Two readings of two cores: 300 of 500 ticks were busy between them. */
function sampled() {
  let read = 0;
  return () => (read++ % 2 === 0 ? [core(100, 900), core(100, 900)] : [core(200, 1000), core(300, 1000)]);
}

const windows = (run, extra = {}) => createPcHealth({
  cpus: sampled(), totalmem: () => 64, freemem: () => 23,
  platform: 'win32', sleep: async () => {}, now: () => 1000, run, ...extra,
});

test('processor, memory, graphics card and the three biggest programs', async () => {
  const health = windows(async (file) => (file === 'nvidia-smi'
    ? 'NVIDIA GeForce RTX 5080, 87, 14336, 16303\r\nSecond card, 1, 1, 2\r\n' : TASKS));
  assert.deepEqual(await health.read(), {
    at: 1000,
    processor: { percent: 60 },
    memory: { used: 41, total: 64 },
    graphics: { name: 'NVIDIA GeForce RTX 5080', percent: 87, used: 14336 * 1048576, total: 16303 * 1048576 },
    programs: [
      { name: 'llama-server', bytes: 18_000_000 * 1024 },
      { name: 'chrome', bytes: 4_000_000 * 1024 },
      { name: 'node', bytes: 1_300_000 * 1024 },
    ],
  });
});

test('what cannot be read is left out, never guessed', async () => {
  const none = await windows(async () => { throw new Error('not found'); }).read();
  assert.equal(none.graphics, null);
  assert.deepEqual(none.programs, []);
  const unsure = await windows(async (file) => (file === 'nvidia-smi' ? 'Some card, [N/A], 512, 1024' : '')).read();
  assert.equal(unsure.graphics.percent, null);
  assert.equal(unsure.graphics.total, 1024 * 1048576);
});

test('elsewhere the programs come from ps', async () => {
  const health = windows(async (file) => (file === 'ps' ? '  2048 node\n  1024 /usr/bin/node\n 500 zsh\n' : ''), { platform: 'linux' });
  assert.deepEqual((await health.read()).programs, [
    { name: 'node', bytes: 3072 * 1024 }, { name: 'zsh', bytes: 500 * 1024 },
  ]);
});

test('phones asking together, or again within three seconds, share one reading', async () => {
  let clock = 1000;
  let runs = 0;
  const health = windows(async () => { runs += 1; return ''; }, { now: () => clock });
  await Promise.all([health.read(), health.read()]);
  clock += 2000;
  await health.read();
  assert.equal(runs, 2, 'one graphics read and one program read');
  clock += 2000;
  await health.read();
  assert.equal(runs, 4);
});

test('a phone that may open a shell can read it; any other cannot', async (t) => {
  assert.equal(buildManifest({ name: 'test' }).endpoints.systemHealth, '/v1/system/health');
  const reading = { at: 5, processor: { percent: 1 }, memory: { used: 1, total: 2 }, graphics: null, programs: [] };
  const { request } = await workbench(t, { pcHealth: { read: async () => reading } });
  assert.deepEqual(await request('GET', '/v1/system/health'), { status: 200, ...reading });
  assert.equal((await request('GET', '/v1/system/health', undefined, 'reader')).status, 403);
});
