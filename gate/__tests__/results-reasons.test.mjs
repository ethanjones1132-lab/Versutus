import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reasonFor } from '../core/results/reasons.mjs';

for (const [error, text] of [
  ["delivery platform 'discord' has no gateway credentials", 'Discord isn’t signed in, so it couldn’t start.'],
  ['429: usage limit reached', 'Its plan ran out of usage.'],
  ['subscription is required', 'Its plan doesn’t cover this model.'],
  ['free tier can only be used for testing', 'Its plan doesn’t cover this model.'],
  ['model is unavailable', 'Its model is no longer available.'],
  ['410: gone', 'Its model is no longer available.'],
  ['404: model missing', 'Its model is no longer available.'],
  ['TERMINAL_CWD lock unavailable', 'Another routine was using the same folder.'],
  ['idle for 5 seconds', 'It stopped responding.'],
  ['TimeoutError', 'It stopped responding.'],
  ['empty response', 'It ended without an answer.'],
  ['response truncated', 'Its answer was too long and got cut.'],
  ['interrupted', 'Cut off before it finished'],
  ['Scheduler restarted', 'Cut off before it finished'],
  ['unexpected crash', 'It failed.'],
  [null, 'It failed.'],
]) test(`reason for ${error}`, () => assert.equal(reasonFor(error).text, text));

test('raw reason strips markers, redacts before shortening, and caps length', () => {
  const reason = reasonFor('[blocked_config:silent] RuntimeError: api_key=secretvalue123 ' + 'x'.repeat(400));
  assert.ok(reason.raw.startsWith('api_key=[redacted]'));
  assert.ok(!reason.raw.includes('secretvalue123'));
  assert.equal(reason.raw.length, 300);
  assert.equal(reasonFor('RuntimeError: oops').raw, 'oops');
  assert.equal(reasonFor(null).raw, undefined);
});

test('raw reason trims leading whitespace before stripping markers', () => {
  assert.equal(reasonFor('  \n[blocked_config:silent]   RuntimeError: oops  ').raw, 'oops');
  assert.equal(reasonFor('\tRuntimeError: oops').raw, 'oops');
  assert.equal(reasonFor('  [blocked_config:silent]  plain  ').raw, 'plain');
});
