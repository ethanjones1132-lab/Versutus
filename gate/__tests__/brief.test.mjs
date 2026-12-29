import assert from 'node:assert/strict';
import { test } from 'node:test';

import { briefWords, buildBrief, localParts } from '../core/brief/brief.mjs';

const ZONE = 'America/Chicago';
// Tuesday 2026-12-29, 7:00 in Chicago.
const NOW = Date.parse('2026-12-29T13:00:00Z');
const HOUR = 3_600_000;

const row = (id, startedAt, more = {}) => ({
  id, routine: 'gate:r1', name: 'Nightly check', backendId: 'gate', startedAt, endedAt: startedAt + 60_000,
  end: 'finished', ...more,
});
const inputs = (more = {}) => ({
  now: NOW, timezone: ZONE,
  results: { results: [], unreadable: 0 }, approvals: [], questions: [], hermes: [], routines: {}, automations: [],
  ...more,
});

test('a time is read on the phone’s own clock', () => {
  assert.deepEqual(localParts(NOW, ZONE), { date: '2026-12-29', minutes: 7 * 60 });
  assert.deepEqual(localParts(NOW, 'Asia/Tokyo'), { date: '2026-12-29', minutes: 22 * 60 });
  // A zone the PC does not know falls back to the PC's own clock, not a crash.
  assert.match(localParts(NOW, 'Not/AZone').date, /^2026-12-/);
});

test('overnight is every result since 6 PM yesterday, newest first, with failures counted', () => {
  const brief = buildBrief(inputs({
    results: {
      unreadable: 0,
      results: [
        row('a', NOW - HOUR, { headline: 'All good', tries: 2 }),
        row('b', NOW - 2 * HOUR, { end: 'failed', why: 'The model refused.' }),
        row('c', NOW - 3 * HOUR, { says: 'could-not', headline: 'Could not reach the site' }),
        // 5:59 PM yesterday is last evening's business.
        row('d', NOW - 13 * HOUR - 61_000),
      ],
    },
  }));
  assert.equal(brief.since, NOW - 13 * HOUR);
  assert.deepEqual(brief.overnight.results.map((entry) => entry.id), ['a', 'b', 'c']);
  assert.equal(brief.overnight.total, 3);
  assert.equal(brief.overnight.failed, 2);
  assert.equal('tries' in brief.overnight.results[0], false);
});

test('a long night is cut to twenty rows and still counted whole', () => {
  const brief = buildBrief(inputs({
    results: { unreadable: 0, results: Array.from({ length: 25 }, (_, i) => row(`r${i}`, NOW - i * 60_000 - 120_000)) },
  }));
  assert.equal(brief.overnight.results.length, 20);
  assert.equal(brief.overnight.total, 25);
});

test('what waits for an answer: approvals, questions, Hermes down and routines that have not run', () => {
  const brief = buildBrief(inputs({
    approvals: [{ approvalId: 'ap1', summary: 'Run a command', botId: 'codex' }, { approvalId: 'ap2', operation: 'file.write' }],
    questions: [{ questionId: 'q1', title: 'Which branch?', botId: 'claude-code', sessionId: 's1' }],
    hermes: [{ id: 'hermes-local', label: 'Hermes', down: true, since: NOW - HOUR }, { id: 'other', label: 'Second', down: false }],
    routines: {
      'backend:hermes-local:j1': { name: 'Digest', backendId: 'hermes-local', missedDue: NOW - HOUR, nextRunAt: NOW + HOUR },
      'backend:hermes-local:j2': { name: 'Paused one', backendId: 'hermes-local', missedDue: NOW - HOUR, paused: true },
    },
  }));
  assert.deepEqual(brief.waiting, [
    { kind: 'approval', id: 'ap1', title: 'Run a command', botId: 'codex' },
    { kind: 'approval', id: 'ap2', title: 'An agent wants to file.write' },
    { kind: 'question', id: 'q1', title: 'Which branch?', botId: 'claude-code', sessionId: 's1' },
    { kind: 'hermes', id: 'hermes-local', title: 'Hermes is not answering', since: NOW - HOUR },
    { kind: 'missed', routine: 'backend:hermes-local:j1', title: 'Digest', due: NOW - HOUR },
  ]);
});

test('due today is each routine whose next run is later on the phone’s today', () => {
  const brief = buildBrief(inputs({
    routines: {
      'backend:h:late': { name: 'Evening wrap', backendId: 'h', nextRunAt: Date.parse('2026-12-30T05:30:00Z') },
      'backend:h:tomorrow': { name: 'Tomorrow', backendId: 'h', nextRunAt: Date.parse('2026-12-30T06:30:00Z') },
      'backend:h:paused': { name: 'Paused', backendId: 'h', nextRunAt: NOW + HOUR, paused: true },
      'backend:h:missed': { name: 'Missed', backendId: 'h', nextRunAt: NOW + HOUR, missedDue: NOW - HOUR },
      'backend:h:bot:j': { name: 'Soon', backendId: 'h', botId: 'scout', nextRunAt: NOW + 2 * HOUR },
    },
    automations: [
      { id: 'w1', name: 'Workflow', nextRunAt: new Date(NOW + HOUR).toISOString() },
      { id: 'w2', name: 'Stopped', nextRunAt: new Date(NOW + HOUR).toISOString(), paused: true },
      { id: 'w3', name: 'By hand', nextRunAt: null },
    ],
  }));
  assert.deepEqual(brief.today.map((entry) => [entry.routine, entry.name]), [
    ['gate:w1', 'Workflow'],
    ['backend:h:bot:j', 'Soon'],
    ['backend:h:late', 'Evening wrap'],
  ]);
  assert.equal(brief.today[1].botId, 'scout');
});

test('a source that cannot be read is named, never shown as nothing', () => {
  const brief = buildBrief(inputs({ results: null, approvals: null, questions: null, routines: null, automations: null }));
  // The blocks these belong to must not read as empty.
  assert.deepEqual(brief.partial, { waiting: true, today: true });
  assert.deepEqual(brief.notes, [
    'Results on this PC couldn’t be read.',
    'Approvals couldn’t be read.',
    'Questions couldn’t be read.',
    'Today’s routines couldn’t all be read.',
  ]);
  assert.equal(brief.overnight.unreadable, true);
  assert.match(briefWords(brief).text, /^Results couldn’t be read\./);

  const damaged = buildBrief(inputs({ results: { results: [], unreadable: 1 } }));
  assert.equal(damaged.overnight.unreadable, true);
});

test('with Hermes down its times for today are marked as old', () => {
  const brief = buildBrief(inputs({
    hermes: [{ id: 'h', label: 'Hermes', down: true }],
    routines: { 'backend:h:j': { name: 'Soon', backendId: 'h', nextRunAt: NOW + HOUR } },
  }));
  assert.deepEqual(brief.partial, { waiting: false, today: false });
  assert.deepEqual(brief.notes, ['Hermes is not answering, so its times are from before it stopped.']);
});

test('the notice says the counts and leaves out what is empty', () => {
  const full = buildBrief(inputs({
    results: { unreadable: 0, results: [row('a', NOW - HOUR), row('b', NOW - HOUR, { end: 'failed' })] },
    approvals: [{ approvalId: 'ap1', summary: 'Run a command' }],
    routines: { 'backend:h:j': { name: 'Soon', backendId: 'h', nextRunAt: NOW + HOUR } },
  }));
  assert.deepEqual(briefWords(full), {
    title: 'Morning brief', text: '2 ran overnight, 1 failed. 1 waiting for you. 1 due today.',
  });
  assert.equal(briefWords(buildBrief(inputs())).text, 'Nothing ran overnight.');
});
