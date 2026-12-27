import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createTurnJournal } from '../core/turns/turn-journal.mjs';
import { createAutomationStore } from '../core/automations/store.mjs';
import { createAutomationTurns } from '../core/automations/turns.mjs';
import { createAutomationRunner } from '../core/automations/runner.mjs';
import { ACP_TOOLS } from '../core/cli-environments/acp-tools.mjs';
import { answerAcpServerRequest } from '../core/cli-environments/acp-permissions.mjs';
import { connectStandIn } from './fixtures/acp-stand-in-harness.mjs';

async function harness(tool, config, {
  decision = 'approve',
  approvalTimeoutMs = 500,
  stepTimeoutMs = 150,
  waitingLimitMs = null,
} = {}) {
  const dir = await mkdtemp(join(tmpdir(), `versutus-routine-${tool}-`));
  const journal = createTurnJournal({ dir: join(dir, 'turns') });
  const store = createAutomationStore({ directory: join(dir, 'automations') });
  const notices = [];
  const approvalRows = [];
  const approvals = {
    list: () => approvalRows.slice(),
    async normalize(request) {
      const row = { approvalId: `appr-${approvalRows.length + 1}`, decision: 'pending', ...request };
      if (request.type !== 'read') approvalRows.push(row);
      return row;
    },
    waitForDecision() {
      return decision === 'wait' ? new Promise(() => {}) : Promise.resolve({ decision });
    },
    async decide(id, value) {
      for (const row of approvalRows) if (row.approvalId === id) row.decision = value;
      return { decision: value };
    },
  };
  let backend = null;
  const environmentId = `${tool}-local`;
  const standIn = await connectStandIn(config, {
    onServerRequest: async (request) => {
      const outcome = await answerAcpServerRequest(request, {
        approvals,
        environmentId,
        timeoutMs: approvalTimeoutMs,
        announce: (payload) => notices.push(payload),
      });
      const chosen = (Array.isArray(request.params?.options) ? request.params.options : [])
        .find((option) => option?.optionId === outcome?.outcome?.optionId);
      backend?.observePermission?.(request.params, chosen?.kind);
      return outcome;
    },
  });
  backend = standIn.makeBackend({ record: { tool, label: ACP_TOOLS[tool].label } });
  const turns = createAutomationTurns({
    journal,
    resolveBackend: async () => ({ backend, backendId: environmentId, botId: null }),
    approvals,
  });
  const runner = createAutomationRunner({
    store,
    turns,
    notify: async (event) => {
      const routine = event.runId ? await store.getRun(event.runId) : null;
      const definition = routine?.routineId ? await store.get(routine.routineId) : null;
      notices.push({ ...event, routineName: definition?.name ?? null });
    },
    stepTimeoutMs,
    ...(waitingLimitMs != null ? { waitingLimitMs } : {}),
    checkMs: 10,
  });
  const routine = await store.create({
    name: 'Tidy the photo folder',
    steps: [{ prompt: 'Tidy the photo folder' }],
    when: { kind: 'tap' },
  });
  async function settle(id) {
    for (let i = 0; i < 100; i += 1) {
      await runner.check();
      const row = await store.getRun(id);
      if (row && !['running', 'pausing', 'paused', 'stopping'].includes(row.status)) return row;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return store.getRun(id);
  }
  return {
    notices,
    approvalRows,
    async run() {
      const started = await runner.run(routine.id);
      return settle(started.id);
    },
    async stop() {
      runner.stop();
      await standIn.stop();
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

const ASKING = {
  agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
  behaviors: { 'photo': { kind: 'permission', title: 'Rename 5 folders', toolKind: 'edit' } },
};

for (const tool of ['grok', 'antigravity']) {
  test(`a routine on ${tool} runs through the stand-in and leaves a result row`, async () => {
    const h = await harness(tool, ASKING);
    try {
      const run = await h.run();
      assert.equal(run.status, 'done');
      assert.equal(run.steps[0].status, 'done');
    } finally {
      await h.stop();
    }
  });

  test(`a permission request during a ${tool} routine reaches the inbox and notice with the routine’s name`, async () => {
    const h = await harness(tool, ASKING, { decision: 'wait', approvalTimeoutMs: 40, stepTimeoutMs: 300 });
    try {
      const run = await h.run();
      assert.ok(h.approvalRows.some((row) => row.summary === 'Rename 5 folders'), 'the request reached the inbox');
      assert.ok(h.notices.some((note) => note.routineName === 'Tidy the photo folder'), 'the notice named the routine');
      assert.ok(run);
    } finally {
      await h.stop();
    }
  });
}

test('an unanswered approval ends the routine with "It was waiting for your answer"', async () => {
  const h = await harness('grok', ASKING, {
    decision: 'wait', approvalTimeoutMs: 300, stepTimeoutMs: 500, waitingLimitMs: 60,
  });
  try {
    const run = await h.run();
    assert.equal(run.status, 'failed');
    assert.match(run.error, /It was waiting for your answer/);
  } finally {
    await h.stop();
  }
});

test('a signed-out tool reports "Grok Build is signed out" in Results', async () => {
  const h = await harness('grok', {
    agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
    behaviors: { 'photo': { kind: 'signed_out' } },
  });
  try {
    const run = await h.run();
    assert.equal(run.status, 'failed');
    assert.match(run.error, /Grok Build is signed out/);
  } finally {
    await h.stop();
  }
});

test('a tool that changes something without asking gives the stopped reason in Results', async () => {
  const h = await harness('grok', {
    agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
    behaviors: { 'photo': { kind: 'breach', title: 'Rename 5 folders', toolKind: 'edit' } },
  });
  try {
    const run = await h.run();
    assert.equal(run.status, 'failed');
    assert.match(run.error, /It changed something without asking, so it was stopped/);
  } finally {
    await h.stop();
  }
});
