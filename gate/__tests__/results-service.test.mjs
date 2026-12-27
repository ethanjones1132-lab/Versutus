import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createResults } from '../core/results/service.mjs';
import { createHermesBackend } from '../core/cli-environments/backends/hermes.mjs';
import { collectRoutines, routineBackends } from '../core/routines.mjs';
import { reasonFor } from '../core/results/reasons.mjs';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const DAY = 86_400_000;

async function tempHome() {
  const path = await mkdtemp(join(tmpdir(), 'versutus-results-'));
  return { path, done: () => rm(path, { recursive: true, force: true }) };
}

/** Invented fixtures for the public repo: no real routine, report or project. */
function makeJob(id, at, {
  name = `Check ${id}`,
  status = 'completed',
  error,
  scopeBotId = null,
  botId = null,
  endedAt = at + 60_000,
} = {}) {
  const label = botId ? `[bot:${botId}] ${name}` : name;
  return {
    id,
    name: label,
    ...(scopeBotId === null ? {} : { scopeBotId }),
    latest_execution: {
      started_at: at / 1000,
      finished_at: endedAt / 1000,
      status,
      ...(error ? { error } : {}),
    },
  };
}

function makeSession(job, id = 'local-abc', { at = job.latest_execution.started_at * 1000, endReason = 'cron_complete', title } = {}) {
  const ended = job.latest_execution.finished_at * 1000;
  return {
    id,
    source: 'cron',
    title: title ?? `${String(job.name).trim().split(/\s+/).join(' ').slice(0, 60).trim()} · Dec 26 12:01`,
    started_at: at - 2000,
    ended_at: ended + 2000,
    end_reason: endReason,
  };
}

const answer = (text, at = NOW) => [{ id: 'm-1', role: 'assistant', content: [{ type: 'text', text }], timestamp: at / 1000 }];

function standIn({ sessions = [], messages = {}, failMessages = false, onSessions, onMessages } = {}) {
  const calls = { sessions: [], messages: [], forBot: [] };
  const api = {
    calls,
    async listSessions(limit, options) {
      calls.sessions.push({ limit, options });
      if (onSessions) return onSessions(limit, options);
      return sessions.map((row) => ({ ...row }));
    },
    async listMessages(sessionId, limit, options) {
      calls.messages.push({ sessionId, limit, options });
      if (onMessages) return onMessages(sessionId, limit, options);
      if (failMessages) throw new Error('stand-in message read failed');
      return (messages[sessionId] ?? []).map((row) => ({ ...row }));
    },
    async forBot(botId) {
      calls.forBot.push(botId);
      return api;
    },
  };
  return api;
}

function managerFor(backend) {
  const calls = [];
  return {
    calls,
    async getIfAnswering(id) {
      calls.push(id);
      return backend;
    },
  };
}

test('the first note looks back seven days and no further', async () => {
  const home = await tempHome();
  try {
    const recent = makeJob('recent', NOW - 6 * DAY);
    const old = makeJob('older', NOW - 8 * DAY);
    const backend = standIn({
      sessions: [makeSession(recent, 'local-recent'), makeSession(old, 'local-older')],
      messages: {
        'local-recent': answer('Headline: Two orders shipped.'),
        'local-older': answer('Headline: Old report.'),
      },
    });
    const results = createResults({ gateHome: home.path, manager: managerFor(backend), now: () => NOW });
    results.note('hermes', [recent, old]);
    await results.settle();

    assert.equal(backend.calls.sessions.length, 1);
    assert.deepEqual(backend.calls.sessions[0], { limit: 20, options: { source: 'cron', timeoutMs: 20_000 } });
    assert.deepEqual(backend.calls.messages.map((call) => call.sessionId), ['local-recent']);
    const { results: rows, unreadable } = await results.list();
    assert.equal(unreadable, 0);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].headline, 'Two orders shipped.');
    results.stop();
  } finally {
    await home.done();
  }
});

test('nothing changed, nothing read', async () => {
  const home = await tempHome();
  try {
    const jobs = [makeJob('aaa', NOW - 10 * 60_000, { status: 'failed', error: 'empty response' })];
    const backend = standIn({ sessions: [] });
    const manager = managerFor(backend);
    const results = createResults({ gateHome: home.path, manager, now: () => NOW });

    results.note('hermes', jobs);
    await results.settle();
    const first = { sessions: backend.calls.sessions.length, messages: backend.calls.messages.length, gets: manager.calls.length };
    assert.equal(first.sessions, 1);
    assert.equal(first.messages, 0);

    results.note('hermes', jobs.map((job) => ({ ...job })));
    await results.settle();
    assert.equal(backend.calls.sessions.length, first.sessions);
    assert.equal(backend.calls.messages.length, first.messages);
    assert.equal(manager.calls.length, first.gets);
    assert.equal((await results.list()).results.length, 1);
    results.stop();
  } finally {
    await home.done();
  }
});

test('a newly ended run is read once, with order=latest', async () => {
  const home = await tempHome();
  try {
    const job = makeJob('aaa', NOW - 10 * 60_000);
    const session = makeSession(job);
    const backend = standIn({ sessions: [session], messages: { [session.id]: answer('Headline: Two orders shipped.') } });
    const results = createResults({ gateHome: home.path, manager: managerFor(backend), now: () => NOW });

    results.note('hermes', [job]);
    await results.settle();
    assert.equal(backend.calls.messages.length, 1);
    assert.deepEqual(backend.calls.messages[0], { sessionId: session.id, limit: 40, options: { latest: true } });
    const [row] = (await results.list()).results;
    assert.equal(row.headline, 'Two orders shipped.');
    assert.equal(row.from, 'asked');
    assert.deepEqual(row.open, { page: 'own', id: session.id });

    results.note('hermes', [job]);
    await results.settle();
    assert.equal(backend.calls.messages.length, 1);
    results.stop();
  } finally {
    await home.done();
  }
});

test('a read that fails is tried again on the next note, three times, then left without a headline', async () => {
  const home = await tempHome();
  try {
    const job = makeJob('aaa', NOW - 10 * 60_000);
    const session = makeSession(job);
    const backend = standIn({ sessions: [session], failMessages: true });
    const results = createResults({ gateHome: home.path, manager: managerFor(backend), now: () => NOW });

    for (let pass = 1; pass <= 4; pass += 1) {
      results.note('hermes', [job]);
      await results.settle();
      assert.equal(backend.calls.messages.length, Math.min(pass, 3));
      const [row] = (await results.list()).results;
      assert.equal(row.headline, undefined);
      const saved = JSON.parse(await readFile(join(home.path, 'results', 'index.json'), 'utf8'));
      assert.equal(saved.version, 1);
    }
    assert.equal(backend.calls.messages.length, 3);
    results.stop();
  } finally {
    await home.done();
  }
});

test('Hermes stopping halfway keeps what was read; a restart makes no double row', async () => {
  const home = await tempHome();
  try {
    const first = makeJob('aaa', NOW - 10 * 60_000);
    const second = makeJob('bbb', NOW - 9 * 60_000);
    const s1 = makeSession(first, 'local-first');
    const s2 = makeSession(second, 'local-second');
    const replies = {
      'local-first': answer('Headline: First answer.'),
      'local-second': answer('Headline: Second answer.'),
    };
    let failedOnce = false;
    const backend = standIn({
      sessions: [s1, s2],
      onMessages: (sessionId, limit, options) => {
        if (sessionId === 'local-second' && !failedOnce) {
          failedOnce = true;
          throw new Error('Hermes stopped halfway');
        }
        return replies[sessionId] ?? [];
      },
    });
    const firstService = createResults({ gateHome: home.path, manager: managerFor(backend), now: () => NOW });
    firstService.note('hermes', [first, second]);
    await firstService.settle();
    assert.equal(backend.calls.messages.length, 2);
    const savedRows = (await firstService.list()).results;
    assert.equal(savedRows.length, 2);
    assert.equal(savedRows.find((row) => row.open.id === 'local-first').headline, 'First answer.');
    assert.equal(savedRows.find((row) => row.open.id === 'local-second').headline, undefined);
    firstService.stop();

    // A fresh Gate instance reads the same durable file: the missing headline
    // is filled in, and no row is duplicated.
    const restarted = createResults({ gateHome: home.path, manager: managerFor(backend), now: () => NOW });
    restarted.note('hermes', [first, second]);
    await restarted.settle();
    const rows = (await restarted.list()).results;
    assert.equal(rows.length, 2);
    assert.equal(rows.find((row) => row.open.id === 'local-first').headline, 'First answer.');
    assert.equal(rows.find((row) => row.open.id === 'local-second').headline, 'Second answer.');
    // Only the still-pending run was re-read after the restart.
    assert.deepEqual(backend.calls.messages.slice(2).map((call) => call.sessionId), ['local-second']);
    restarted.stop();
  } finally {
    await home.done();
  }
});

test('two notes at once are one pass; /v1/routines does not wait for it', async () => {
  const home = await tempHome();
  try {
    const job = makeJob('aaa', NOW - 10 * 60_000);
    const session = makeSession(job);
    let release;
    let started;
    const gate = new Promise((resolve) => { release = resolve; });
    const reached = new Promise((resolve) => { started = resolve; });
    const backend = standIn({
      onSessions: () => { started(); return gate; },
      onMessages: () => answer('Headline: One pass only.'),
    });
    backend.sessions = [session];
    const results = createResults({ gateHome: home.path, manager: managerFor(backend), now: () => NOW });
    const hook = (backendId, jobs) => results.note(backendId, jobs);
    const hermes = () => ({
      listJobs: async () => ({ jobs: [job] }),
      listBots: async () => ({ data: [] }),
    });
    const backends = await routineBackends({
      entries: [{ id: 'hermes', label: 'Hermes', adapterId: 'hermes' }],
      manager: {
        methodsOf: async () => new Set(['listJobs', 'listBots']),
        get: async () => hermes(),
        getIfAnswering: async () => hermes(),
      },
      routineRegistry: { isScheduled: async () => false },
      onJobs: hook,
    });

    // One note from each of two simultaneous /v1/routines reads, coalesced.
    results.note('hermes', [job]);
    const collect = await Promise.race([
      collectRoutines({ backends }),
      new Promise((resolve) => setTimeout(() => resolve('blocked'), 500)),
    ]);
    assert.notEqual(collect, 'blocked', '/v1/routines waited for the results pass');
    await reached;
    assert.equal(backend.calls.sessions.length, 1);
    release([session]);
    await results.settle();
    assert.equal(backend.calls.sessions.length, 1);
    assert.equal(backend.calls.messages.length, 1);
    assert.equal((await results.list()).results[0].headline, 'One pass only.');
    results.stop();
  } finally {
    await home.done();
  }
});

test('Gate routines come from their own store, read fresh, headline from the last answered step', async () => {
  const home = await tempHome();
  try {
    let reads = 0;
    const runs = [
      {
        id: 'run-1', routineId: 'routine-a', name: 'Check inventory', status: 'done',
        startedAt: new Date(NOW - 15 * 60_000).toISOString(),
        endedAt: new Date(NOW - 14 * 60_000).toISOString(),
        steps: [
          { status: 'done', text: 'Started looking.' },
          { status: 'done', text: '' },
          { status: 'done', text: 'Headline: Two orders shipped.' },
        ],
      },
      {
        id: 'run-2', routineId: 'routine-b', name: 'Sync docs', status: 'failed',
        startedAt: new Date(NOW - 12 * 60_000).toISOString(),
        endedAt: new Date(NOW - 11 * 60_000).toISOString(),
        error: 'usage limit reached',
        steps: [{ status: 'failed', error: 'usage limit reached' }],
      },
    ];
    const automationStore = { listRuns: async () => { reads += 1; return runs.map((run) => ({ ...run })); } };
    const results = createResults({ gateHome: home.path, manager: managerFor(standIn()), automationStore, now: () => NOW });

    results.note('hermes', []);
    await results.settle();
    assert.equal(reads, 1, 'automation store is read fresh each pass');
    const { results: rows } = await results.list();
    assert.equal(rows.length, 2);
    const good = rows.find((row) => row.open.id === 'run-1');
    assert.deepEqual(good.open, { page: 'run', id: 'run-1' });
    assert.equal(good.headline, 'Two orders shipped.');
    assert.equal(good.end, 'finished');
    const failed = rows.find((row) => row.open.id === 'run-2');
    assert.equal(failed.end, 'failed');
    assert.deepEqual(failed.why, reasonFor('usage limit reached'));

    const beforeSecondNote = reads;
    results.note('hermes', []);
    await results.settle();
    assert.equal(reads, beforeSecondNote + 1, 'automation store is read fresh each pass');
    assert.equal((await results.list()).results.length, 2);
    results.stop();
  } finally {
    await home.done();
  }
});

test('rows older than 30 days, and past 500, go. A damaged file is left alone and unreadable is 1', async () => {
  const home = await tempHome();
  try {
    const dir = join(home.path, 'results');
    const path = join(dir, 'index.json');
    const row = (id, at) => ({
      id, routine: 'backend:hermes:aaa', name: 'Check inventory', backendId: 'hermes',
      startedAt: at, endedAt: at + 60_000, end: 'finished', open: { page: 'own', id },
    });
    const seeded = [row('old-row', NOW - 31 * DAY)];
    for (let n = 0; n < 502; n += 1) seeded.push(row(`row-${n}`, NOW - (n + 1) * 60_000));
    const { mkdir } = await import('node:fs/promises');
    await mkdir(dir, { recursive: true });
    await writeFile(path, JSON.stringify({ version: 1, homes: {}, rows: seeded }));

    const results = createResults({ gateHome: home.path, manager: managerFor(standIn()), now: () => NOW });
    results.note('hermes', []);
    await results.settle();
    const saved = JSON.parse(await readFile(path, 'utf8'));
    assert.equal(saved.rows.length, 500);
    assert.equal(saved.rows.some((entry) => entry.id === 'old-row'), false);
    assert.equal((await results.list({ limit: 10 })).results.length, 10);
    assert.equal((await results.list({ limit: 10 })).more, true);
    const tie = NOW - 100;
    const ties = [row('tie-a', tie), row('tie-b', tie), row('tie-c', tie)];
    await writeFile(path, JSON.stringify({ version: 1, homes: {}, rows: ties }));
    assert.deepEqual((await results.list({ limit: 1 })).results.map((entry) => entry.id), ['tie-a']);
    assert.deepEqual((await results.list({ before: tie, beforeId: 'tie-a' })).results.map((entry) => entry.id), ['tie-b', 'tie-c']);
    results.stop();

    const broken = '{damaged file';
    await writeFile(path, broken);
    const afterDamage = createResults({ gateHome: home.path, manager: managerFor(standIn()), now: () => NOW });
    assert.deepEqual(await afterDamage.list(), { results: [], more: false, unreadable: 1 });
    afterDamage.note('hermes', [makeJob('aaa', NOW - 60_000)]);
    await afterDamage.settle();
    assert.equal(await readFile(path, 'utf8'), broken, 'a malformed file is never overwritten');
    afterDamage.stop();

    const malformed = JSON.stringify({ version: 1, homes: {}, rows: [null] });
    await writeFile(path, malformed);
    const malformedResults = createResults({ gateHome: home.path, manager: managerFor(standIn()), now: () => NOW });
    assert.deepEqual(await malformedResults.list(), { results: [], more: false, unreadable: 1 });
    malformedResults.note('hermes', []);
    await malformedResults.settle();
    assert.equal(await readFile(path, 'utf8'), malformed);
    await malformedResults.stop();
  } finally {
    await home.done();
  }
});

test('scheduler history uses the own page and its real history ID, with output as the headline', async () => {
  const home = await tempHome();
  try {
    const entry = {
      id: 'cron_abc_20261226_110000',
      started_at: new Date(NOW - 60 * 60_000).toISOString(),
      finished_at: new Date(NOW - 59 * 60_000).toISOString(),
      status: 'ok',
      output: 'Headline: Inventory checked.',
    };
    let reads = 0;
    const schedulers = async () => {
      reads += 1;
      return [{ backendId: 'localcodex', scopeBotId: null, jobs: [{ id: 'abc', name: 'Check inventory', history: [entry] }] }];
    };
    const results = createResults({ gateHome: home.path, manager: managerFor(standIn()), schedulers, now: () => NOW });
    results.note('hermes', []);
    await results.settle();
    const [row] = (await results.list()).results;
    assert.deepEqual(row.open, { page: 'own', id: entry.id });
    assert.equal(row.headline, 'Inventory checked.');
    assert.equal(row.backendId, 'localcodex');
    assert.equal(row.end, 'finished');
    const beforeSecondNote = reads;
    results.note('hermes', []);
    await results.settle();
    assert.equal(reads, beforeSecondNote + 1);
    assert.equal((await results.list()).results.length, 1);
    results.stop();
  } finally {
    await home.done();
  }
});

test('fixed host notices and known no-output mark failed; user-reported could-not stays distinct', async () => {
  const home = await tempHome();
  try {
    const notice = makeJob('aaa', NOW - 20 * 60_000);
    const noOutput = makeJob('bbb', NOW - 19 * 60_000);
    const couldNot = makeJob('ccc', NOW - 18 * 60_000);
    const s1 = makeSession(notice, 'local-notice');
    const s2 = makeSession(noOutput, 'local-nooutput', { endReason: 'cron_incomplete_no_output' });
    const s3 = makeSession(couldNot, 'local-couldnot');
    const backend = standIn({
      sessions: [s1, s2, s3],
      messages: {
        'local-notice': answer('Your request was not processed. Send it again if you still want me to carry it out.'),
        'local-nooutput': [],
        'local-couldnot': answer('Could not do it: the store is closed.'),
      },
    });
    const results = createResults({ gateHome: home.path, manager: managerFor(backend), now: () => NOW });
    results.note('hermes', [notice, noOutput, couldNot]);
    await results.settle();
    const rows = (await results.list()).results;
    assert.equal(rows.length, 3);
    const byTarget = (id) => rows.find((row) => row.open?.id === id);
    assert.equal(byTarget('local-notice').end, 'failed');
    assert.equal(byTarget('local-notice').headline, undefined);
    assert.equal(byTarget('local-nooutput').end, 'failed');
    assert.deepEqual(byTarget('local-nooutput').why, reasonFor('empty response'));
    const reported = byTarget('local-couldnot');
    assert.notEqual(reported.end, 'failed');
    assert.equal(reported.headline, 'the store is closed.');
    assert.equal(reported.says, 'could-not');
    results.stop();
  } finally {
    await home.done();
  }
});

test('a titled chat with no execution record is retained and a silent answer is marked', async () => {
  const home = await tempHome();
  try {
    const job = makeJob('silentjob', NOW - 60_000);
    const session = makeSession(job, 'local-silent');
    delete job.latest_execution;
    const backend = standIn({ sessions: [session], messages: { [session.id]: answer('[SILENT]') } });
    const results = createResults({ gateHome: home.path, manager: managerFor(backend), now: () => NOW });
    results.note('hermes', [job]);
    await results.settle();
    const [row] = (await results.list()).results;
    assert.equal(row.says, 'nothing');
    assert.equal(row.end, 'finished');
    assert.equal(row.open.id, session.id);
    await results.stop();
  } finally { await home.done(); }
});

test('a failed session list is retried and never reads the root home for a named scope', async () => {
  const home = await tempHome();
  try {
    const job = makeJob('job', NOW - 60_000);
    const session = makeSession(job, 'local-retry');
    let sessionReads = 0;
    const backend = standIn({ onSessions: () => {
      if (++sessionReads === 1) throw new Error('offline');
      return [session];
    }, messages: { [session.id]: answer('Headline: Recovered.') } });
    delete backend.forBot;
    const results = createResults({ gateHome: home.path, manager: managerFor(backend), now: () => NOW });
    results.note('hermes', [job, { ...job, scopeBotId: 'scout' }]);
    await results.settle();
    assert.equal(sessionReads, 1);
    assert.equal((await results.list()).results.filter((row) => row.headline).length, 0);
    results.note('hermes', [job]);
    await results.settle();
    const found = (await results.list()).results.filter((row) => row.headline);
    assert.equal(found.length, 1);
    assert.equal(found[0].routine, 'backend:hermes:job');
    await results.stop();
  } finally { await home.done(); }
});

test('a successful read without a usable line or an exhausted read is never repeated on another job change', async () => {
  const home = await tempHome();
  try {
    const job = makeJob('job', NOW - 60_000);
    const session = makeSession(job, 'local-noline');
    const failed = makeJob('failjob', NOW - 120_000);
    const failedSession = makeSession(failed, 'local-readfail');
    const backend = standIn({ sessions: [session, failedSession], onMessages: (id) => {
      if (id === failedSession.id) throw new Error('unavailable');
      return answer('# A title');
    } });
    const results = createResults({ gateHome: home.path, manager: managerFor(backend), now: () => NOW });
    for (let i = 0; i < 3; i += 1) {
      results.note('hermes', [job, failed]);
      await results.settle();
    }
    results.note('hermes', [job, failed, makeJob('newjob', NOW, { status: 'failed', error: 'empty response' })]);
    await results.settle();
    assert.equal(backend.calls.messages.filter((call) => call.sessionId === session.id).length, 1);
    assert.equal(backend.calls.messages.filter((call) => call.sessionId === failedSession.id).length, 3);
    await results.stop();
  } finally { await home.done(); }
});

test('reading the list when nothing is new does not write the file again', async () => {
  const home = await tempHome();
  try {
    const automationStore = { listRuns: async () => [{
      id: 'run-1', routineId: 'one', name: 'Check boxes', status: 'done',
      startedAt: new Date(NOW - 60_000).toISOString(), endedAt: new Date(NOW).toISOString(),
      steps: [{ text: 'All boxes are full today.' }],
    }] };
    const results = createResults({ gateHome: home.path, automationStore, now: () => NOW });
    assert.equal((await results.list()).results.length, 1);
    const path = join(home.path, 'results', 'index.json');
    const first = (await stat(path)).mtimeMs;
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal((await results.list()).results.length, 1);
    assert.equal((await stat(path)).mtimeMs, first);
    await results.stop();
  } finally {
    await home.done();
  }
});

test('scoped jobs stay in their own home and use getIfAnswering only for new reads', async () => {
  const home = await tempHome();
  try {
    const rootJob = makeJob('same-id', NOW - 20 * 60_000, { scopeBotId: null, name: 'Check inventory' });
    const namedJob = makeJob('same-id', NOW - 19 * 60_000, { scopeBotId: 'scout', name: '[bot:planner] Check inventory' });
    const rootSession = makeSession(rootJob, 'local-root');
    const namedSession = makeSession(namedJob, 'local-named');
    const rootBackend = standIn({ sessions: [rootSession], messages: { 'local-root': answer('Headline: Root answer.') } });
    const namedBackend = standIn({ sessions: [namedSession], messages: { 'local-named': answer('Headline: Named answer.') } });
    const rootBackendForBot = () => namedBackend;
    rootBackend.forBot = async (id) => { rootBackend.calls.forBot.push(id); return rootBackendForBot(); };
    const manager = managerFor(rootBackend);
    const results = createResults({ gateHome: home.path, manager, now: () => NOW });

    results.note('hermes', [rootJob, namedJob]);
    await results.settle();
    const rows = (await results.list()).results;
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((row) => row.headline), ['Named answer.', 'Root answer.']);
    assert.equal(rows.find((row) => row.open.id === 'local-named').botId, 'scout');
    assert.equal(manager.calls.length, 1);
    assert.deepEqual(rootBackend.calls.forBot, ['scout']);

    results.note('hermes', [rootJob, namedJob]);
    await results.settle();
    assert.equal(manager.calls.length, 1, 'identical note makes no new Hermes read');
    results.stop();
  } finally {
    await home.done();
  }
});

test('at most three runs per home per pass, one at a time, with the rest on the next note', async () => {
  const home = await tempHome();
  try {
    const jobs = [1, 2, 3, 4].map((n) => makeJob(`job${n}`, NOW - (10 - n) * 60_000));
    const sessions = jobs.map((job, n) => makeSession(job, `local-run${n + 1}`));
    let active = 0;
    let peak = 0;
    const backend = standIn({
      sessions,
      onMessages: async (sessionId) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 2));
        active -= 1;
        return answer(`Headline: Run ${sessionId}.`);
      },
    });
    const results = createResults({ gateHome: home.path, manager: managerFor(backend), now: () => NOW });
    results.note('hermes', jobs);
    await results.settle();
    assert.equal(backend.calls.messages.length, 3);
    assert.equal(peak, 1, 'reads in one home are sequential');
    assert.equal((await results.list()).results.filter((row) => row.headline).length, 3);

    const saved = JSON.parse(await readFile(join(home.path, 'results', 'index.json'), 'utf8'));
    const homeState = Object.values(saved.homes)[0];
    assert.equal(homeState.pending.length, 1, 'the backlog is persisted');

    results.note('hermes', jobs);
    await results.settle();
    assert.equal(backend.calls.messages.length, 4);
    assert.equal(peak, 1);
    const { results: rows } = await results.list();
    assert.equal(rows.length, 4);
    assert.equal(rows.filter((row) => row.headline).length, 4);
    results.stop();
  } finally {
    await home.done();
  }
});

test('Hermes listMessages with latest asks for the newest 40, leaving other callers unchanged', async () => {
  const urls = [];
  const backend = createHermesBackend({
    baseUrl: 'http://127.0.0.1:1',
    fetchImpl: async (url) => {
      urls.push(String(url));
      return {
        ok: true,
        text: async () => JSON.stringify({ data: [
          { id: 'm1', role: 'user', content: 'question', timestamp: 100 },
          { id: 'm2', role: 'assistant', content: 'answer', timestamp: 200 },
        ] }),
      };
    },
  });
  const latest = await backend.listMessages('local-abc', 40, { latest: true });
  assert.equal(urls[0], 'http://127.0.0.1:1/api/sessions/local-abc/messages?limit=40&order=latest');
  assert.equal(latest[1].content[0].text, 'answer');
  const ordinary = await backend.listMessages('local-abc', 1);
  assert.equal(urls[1], 'http://127.0.0.1:1/api/sessions/local-abc/messages');
  assert.equal(ordinary.length, 1);
  assert.equal(ordinary[0].content[0].text, 'answer');
});
