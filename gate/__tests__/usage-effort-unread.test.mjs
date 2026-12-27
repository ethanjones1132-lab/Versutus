import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEffortReader, effortForTurn, knownPlanId } from '../core/usage/effort.mjs';

const model = { modelId: 'sonnet' };

test('the effort list is read once, not on every message, and a failed read is tried again', async () => {
  let reads = 0;
  let clock = 0;
  let answer = [];
  const read = createEffortReader(async () => { reads += 1; return answer; }, { now: () => clock });
  assert.deepEqual(await read(), []);
  answer = [{ id: 'sonnet' }];
  assert.deepEqual(await read(), answer);
  await read();
  assert.equal(reads, 2);
  clock = 60 * 60 * 1000;
  await read();
  assert.equal(reads, 3);
});

test('a read that hangs is given up, and its signal says so', async () => {
  let aborted = false;
  const read = createEffortReader(({ signal }) => new Promise(() => {
    signal.addEventListener('abort', () => { aborted = true; });
  }), { timeoutMs: 30 });
  assert.deepEqual(await read(), []);
  assert.equal(aborted, true);
});

test('a message goes without its effort when the list cannot be read', async () => {
  const listModels = async () => [{ modelId: 'sonnet' }];
  assert.equal(await effortForTurn({ listModels, effortsKnown: () => false }, model, 'high'), undefined);
  assert.equal(await effortForTurn({ listModels: async () => { throw new Error('down'); } }, model, 'high'), undefined);
  await assert.rejects(() => effortForTurn({ listModels }, model, 'high'), (error) => error.status === 400);
  assert.equal(await effortForTurn({ listModels: async () => [{ modelId: 'sonnet', efforts: ['high'] }] }, model, 'high'), 'high');
});

test('effort leaves grok and antigravity out when they report no figures', async () => {
  assert.equal(knownPlanId('grok'), '');
  assert.equal(knownPlanId('antigravity'), '');
  assert.equal(knownPlanId('made-up'), '');
  const backend = { listModels: async () => [{ modelId: 'grok-4.7' }] };
  await assert.rejects(
    () => effortForTurn(backend, { modelId: 'grok-4.7' }, 'high'),
    (error) => error.status === 400 && /does not take an effort/.test(error.message),
  );
});
