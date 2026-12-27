import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowsFrom, mergeRows } from '../core/results/rows.mjs';

const start = Date.parse('2026-12-24T12:17:00Z');
const end = start + 60_000;
const job = { id: 'aaa', name: '[bot:reader] Check build' };
const other = { id: 'bbb', name: 'Check weather' };
const execution = { status: 'completed', started_at: start / 1000, finished_at: end / 1000 };
const chat = { id: 'local-abc', source: 'cron', title: `${job.name} · Dec 24 12:18`, started_at: start - 4000, ended_at: end + 4000, end_reason: 'cron_complete' };
const from = (options = {}) => rowsFrom({ backendId: 'hermes', job, execution, sessions: [chat], jobs: [job, other], ...options });

test('a record and its chat are one row', () => {
  const [row, extra] = from();
  assert.equal(extra, undefined);
  assert.equal(row.routine, 'backend:hermes:aaa');
  assert.equal(row.botId, 'reader');
  assert.equal(row.startedAt, start);
  assert.equal(row.endedAt, end);
  assert.deepEqual(row.open, { page: 'own', id: chat.id });
  assert.equal(row.end, 'finished');
});

test('two jobs in one minute: titles decide and no title leaves no open', () => {
  const second = { ...chat, id: 'local-def', title: `${other.name} · Dec 24 12:18` };
  assert.equal(from({ sessions: [second, chat] })[0].open.id, chat.id);
  assert.equal(from({ job: other, sessions: [second, chat] })[0].open.id, second.id);
  const [row] = from({ sessions: [{ ...chat, title: null }] });
  assert.equal(row.open, undefined);
  assert.equal(row.headline, undefined);
});

test('failed with no chat is a row, but claims, ongoing and missed runs are not', () => {
  const [row] = from({ execution: { ...execution, status: 'failed', error: 'empty response' }, sessions: [] });
  assert.equal(row.end, 'failed');
  assert.equal(row.why.text, 'It ended without an answer.');
  assert.ok(row.open.id);
  for (const status of ['claimed', 'running', 'missed']) assert.deepEqual(from({ execution: { ...execution, status }, sessions: [] }), []);
  assert.deepEqual(from({ execution: { ...execution, status: 'failed', error: 'Fire claim lost' }, sessions: [] }), []);
});

test('a chat with title but no record is a row, one with neither is dropped', () => {
  assert.equal(from({ execution: null })[0].open.id, chat.id);
  assert.deepEqual(from({ execution: null, sessions: [{ ...chat, title: null }] }), []);
});

test('a record arriving after its chat replaces it, keeping the headline', () => {
  const saved = [{ ...from({ execution: null })[0], headline: 'The build is ready', from: 'read' }];
  const [row, extra] = mergeRows(saved, from());
  assert.equal(extra, undefined);
  assert.equal(row.id, from()[0].id);
  assert.equal(row.startedAt, start);
  assert.equal(row.headline, saved[0].headline);
  assert.deepEqual(mergeRows([row], from({ execution: null })), [row]);
});

test('unknown status is finished only if the chat ended cron_complete', () => {
  const unknown = { ...execution, status: 'mystery' };
  assert.equal(from({ execution: unknown })[0].end, 'finished');
  assert.equal(from({ execution: unknown, sessions: [{ ...chat, end_reason: null }] })[0].end, 'cut-off');
});

test('compressed chats are skipped and row identity distinguishes homes', () => {
  assert.deepEqual(from({ execution: null, sessions: [{ ...chat, parent_session_id: 'local-parent' }] }), []);
  assert.notEqual(from()[0].id, from({ scopeBotId: 'other' })[0].id);
  assert.equal(from({ scopeBotId: 'other' })[0].routine, 'backend:hermes:other:aaa');
});

test('a record retains its known chat when an older transcript leaves the session list', () => {
  const [saved] = from();
  assert.deepEqual(mergeRows([saved], from({ sessions: [] })), [saved]);
});

test('a record can absorb a chat even if both were already saved independently', () => {
  const oldRecord = from({ sessions: [] })[0];
  const oldChat = { ...from({ execution: null })[0], headline: 'The build is ready', from: 'read' };
  const [row, extra] = mergeRows([oldRecord, oldChat], from());
  assert.equal(extra, undefined);
  assert.equal(row.headline, oldChat.headline);
  assert.equal(row.open.id, chat.id);
});

test('a prior chat is merged once its uniquely matching record arrives after rollover', () => {
  const savedChat = { ...from({ execution: null })[0], headline: 'The build is ready', from: 'read' };
  const rolled = from({ sessions: [] });
  assert.equal(rolled.length, 1);
  assert.equal(rolled[0].open.id, rolled[0].id);
  const merged = mergeRows([savedChat], rolled);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, rolled[0].id);
  assert.deepEqual(merged[0].open, { page: 'own', id: chat.id });
  assert.equal(merged[0].headline, 'The build is ready');
  assert.equal(merged[0].from, 'read');
});

// A run can wait on a lock or on a model before its chat opens, and a delivery
// that fails keeps the record open long after the chat has ended.
test('a chat that opens late, or ends well before its record, is still one row', () => {
  const late = { ...chat, started_at: start + 28_000, ended_at: end - 200 };
  const early = { ...chat, started_at: start + 2_000, ended_at: end - 25_600 };
  for (const session of [late, early]) {
    const rows = mergeRows([], from({ sessions: [session] }));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].open.id, chat.id);
    const saved = from({ execution: null, sessions: [session] });
    assert.equal(mergeRows(saved, from({ sessions: [] })).length, 1);
  }
});

test('merge needs the same routine and a chat inside its record, give or take five seconds', () => {
  const savedChat = { ...from({ execution: null })[0], headline: 'Keep me', from: 'read' };
  const rolled = from({ sessions: [] });
  assert.equal(mergeRows([{ ...savedChat, startedAt: start - 5001 }], rolled).length, 2);
  assert.equal(mergeRows([{ ...savedChat, endedAt: end + 5001 }], rolled).length, 2);
  assert.equal(mergeRows([{ ...savedChat, startedAt: start - 5000, endedAt: end + 5000 }], rolled).length, 1);
  assert.equal(mergeRows([{ ...savedChat, routine: 'backend:hermes:bbb' }], rolled).length, 2);
});

test('merge does not guess when a time is missing or several chats match', () => {
  const savedChat = { ...from({ execution: null })[0], headline: 'The build is ready', from: 'read' };
  const openEndedRecord = from({ execution: { ...execution, finished_at: null, ended_at: null }, sessions: [] })[0];
  assert.equal(openEndedRecord.endedAt, undefined);
  assert.equal(mergeRows([savedChat], [openEndedRecord]).length, 2);
  const secondChat = { ...savedChat, id: 'backend:hermes:aaa:chat:local-other', open: { page: 'own', id: 'local-other' } };
  const ambiguous = mergeRows([savedChat, secondChat], from({ sessions: [] }));
  assert.equal(ambiguous.length, 3);
  const record = ambiguous.find((row) => row.id.includes(':record:'));
  assert.equal(record.headline, undefined);
  assert.equal(record.from, undefined);
});

test('an ambiguous record update clears transcript fields from its saved row', () => {
  const saved = mergeRows([{ ...from({ execution: null })[0], headline: 'The build is ready', from: 'read' }], from());
  assert.equal(saved[0].headline, 'The build is ready');
  const [ambiguousRecord] = from({ execution, sessions: [chat, { ...chat, id: 'local-def' }] });
  assert.equal(ambiguousRecord.open, undefined);
  const merged = mergeRows(saved, [ambiguousRecord]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].open, undefined);
  assert.equal(merged[0].headline, undefined);
  assert.equal(merged[0].from, undefined);
});

test('merge deterministically keeps the actual chat target and content over record-only rows', () => {
  const recordOnly = from({ sessions: [] })[0];
  const chatRow = { ...from({ execution: null })[0], headline: 'The build is ready', from: 'read' };
  const chatUpdate = { ...chatRow, headline: 'The build finished', from: 'read' };
  for (const saved of [[chatRow, recordOnly], [recordOnly, chatRow]]) {
    const once = mergeRows(saved, [chatUpdate]);
    assert.equal(once.length, 1);
    assert.equal(once[0].id, recordOnly.id);
    assert.deepEqual(once[0].open, { page: 'own', id: chat.id });
    assert.equal(once[0].headline, 'The build finished');
    assert.equal(once[0].from, 'read');
  }
});

test('a failed record still absorbs its uniquely matching chat and keeps its content', () => {
  const failedRecord = from({
    execution: { ...execution, status: 'failed', error: 'empty response' },
    sessions: [],
  })[0];
  assert.equal(failedRecord.end, 'failed');
  assert.equal(failedRecord.open.id, failedRecord.id);
  const chatRow = { ...from({ execution: null })[0], headline: 'The build is ready', from: 'read' };
  const merged = mergeRows([failedRecord], [chatRow]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, failedRecord.id);
  assert.equal(merged[0].end, 'failed');
  assert.equal(merged[0].why.text, 'It ended without an answer.');
  assert.deepEqual(merged[0].open, { page: 'own', id: chat.id });
  assert.equal(merged[0].headline, 'The build is ready');
});

test('numeric-string timestamps resolve like their numeric forms', () => {
  const [row, extra] = rowsFrom({
    backendId: 'hermes',
    job,
    jobs: [job, other],
    execution: { status: 'completed', started_at: String(start / 1000), finished_at: String(end / 1000) },
    sessions: [{ ...chat, started_at: String(chat.started_at), ended_at: String(chat.ended_at) }],
  });
  assert.equal(extra, undefined);
  assert.equal(row.startedAt, start);
  assert.equal(row.endedAt, end);
  assert.deepEqual(row.open, { page: 'own', id: chat.id });
  const [millis] = rowsFrom({
    backendId: 'hermes',
    job,
    execution: { status: 'completed', started_at: String(start), finished_at: String(end) },
    sessions: [],
  });
  assert.equal(millis.startedAt, start);
  assert.equal(millis.endedAt, end);
});

test('backend routine rows open the own page regardless of configured backend ID', () => {
  assert.deepEqual(from({ execution: null })[0].open, { page: 'own', id: chat.id });
  const [recordOnly] = from({ sessions: [] });
  assert.deepEqual(recordOnly.open, { page: 'own', id: recordOnly.id });
  const [gateRow] = rowsFrom({ backendId: 'my-hermes-home', job, execution, sessions: [], jobs: [job] });
  assert.deepEqual(gateRow.open, { page: 'own', id: gateRow.id });
});
