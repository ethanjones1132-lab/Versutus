import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newHermes, stepHermes } from '../core/alerts/watch.mjs';

const minute = 60_000;
const up = (state, at) => stepHermes(state, { answering: true, now: at * minute });
const down = (state, at) => stepHermes(state, { answering: false, now: at * minute });
const first = () => up(newHermes(), 1);
function stopped() {
  let state = first();
  for (let at = 2; at <= 7; at++) state = down(state, at);
  return state;
}

test('one minute without an answer says nothing', () => {
  assert.equal(down(down(first(), 2), 3).stopped, false);
});
test('four minutes, then an answer, says nothing', () => {
  let state = first();
  for (let at = 2; at <= 6; at++) state = down(state, at);
  assert.equal(up(state, 7).backAt, null);
});
test('five minutes without an answer is stopped, once', () => {
  const state = stopped();
  assert.equal(state.stopped, true);
  assert.equal(down(state, 8).downFrom, state.downFrom);
});
test('the count begins again after the PC slept', () => {
  let state = first();
  for (let at = 2; at <= 6; at++) state = down(state, at);
  state = down(state, 486);
  assert.equal(state.stopped, false);
  for (let at = 487; at <= 490; at++) state = down(state, at);
  assert.equal(state.stopped, false);
  assert.equal(down(state, 491).stopped, true);
});
test('lastUpAt is when it last answered, not when the count began', () => {
  assert.equal(stopped().lastUpAt, minute);
});
test('a Hermes that never answered is never called stopped', () => {
  let state = newHermes();
  for (let at = 1; at <= 10; at++) state = down(state, at);
  assert.equal(state.stopped, false);
});
test('coming back after stopped names the whole time it was down', () => {
  const state = up(stopped(), 8);
  assert.equal(state.stopped, false);
  assert.equal(state.wasDownFrom, minute);
  assert.equal(state.backAt, 8 * minute);
});
test('coming back without stopped leaves backAt null', () => {
  assert.equal(up(down(first(), 2), 3).backAt, null);
});
test('upSince begins again after a gap', () => {
  assert.equal(up(up(first(), 2), 6).upSince, 6 * minute);
});
