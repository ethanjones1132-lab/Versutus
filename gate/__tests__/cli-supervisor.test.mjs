import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CliEnvironmentStore } from '../core/cli-environments/store.mjs';
import { CliAdapterRegistry } from '../core/cli-environments/adapter-registry.mjs';
import { CliEnvironmentService } from '../core/cli-environments/supervisor.mjs';
import { probeVersion } from '../core/cli-environments/adapters/shared.mjs';
import { fakeRunner } from './fixtures/cli-protocols/fake-runner.mjs';
import { validEnvironment } from './fixtures/cli-environment.mjs';

async function collectEvents(service, runId, decision) {
  const events = [];
  for await (const event of service.events(runId)) {
    events.push(event);
    if (decision && event.type === 'approval.required') {
      // Answer the card mid-stream, exactly like the phone's launcher does.
      await service.approve(runId, event.payload.approvalId, decision);
    }
  }
  return events;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('a transient version-probe spawn failure is retried instead of reported as not installed', async () => {
  let attempts = 0;
  const probe = await probeVersion(process.execPath, {
    min: '0.142.0',
    maxExclusiveMajor: 1,
    protocol: 'jsonl',
    handshakeArgs: ['exec', '--help'],
    handshakeExpect: /--json/,
    runCliImpl: async (_path, args) => {
      attempts += 1;
      if (attempts === 1) {
        const error = new Error('resource temporarily unavailable');
        error.code = 'EAGAIN';
        throw error;
      }
      return args[0] === '--version'
        ? { code: 0, stdout: 'codex 0.142.1', stderr: '' }
        : { code: 0, stdout: '--json', stderr: '' };
    },
  });

  assert.equal(attempts, 3, 'the version probe is retried before the protocol handshake');
  assert.notEqual(probe.state, 'not_installed');
  assert.equal(probe.state, 'ready');
});

test('a spawn failure that survives the retry is degraded, never a missing install', async () => {
  let attempts = 0;
  const probe = await probeVersion(process.execPath, {
    min: '0.142.0',
    maxExclusiveMajor: 1,
    protocol: 'jsonl',
    handshakeArgs: ['exec', '--help'],
    handshakeExpect: /--json/,
    runCliImpl: async () => {
      attempts += 1;
      const error = new Error('resource temporarily unavailable');
      error.code = 'EAGAIN';
      throw error;
    },
  });

  assert.equal(attempts, 2, 'one retry, then the probe answers');
  assert.equal(probe.state, 'degraded', 'a present CLI that will not launch is degraded');
  assert.match(probe.message, /EAGAIN/, 'the spawn code is named for the operator');
});

async function makeService(recordOverrides = {}, serviceOverrides = {}) {
  const gateHome = await mkdtemp(join(tmpdir(), 'gate-cli-sup-'));
  const store = new CliEnvironmentStore(gateHome);
  const executable = await fakeRunner('0.142.1');
  const record = validEnvironment({
    id: 'codex-local',
    adapterId: 'codex',
    executable: { path: executable },
    workspacePolicy: {
      roots: [gateHome],
      defaultRoot: gateHome,
      defaultSandbox: 'read_only',
      allowAdditionalRoots: false,
    },
    ...recordOverrides,
  });
  await store.put(record);
  const jobs = [];
  const children = [];
  const service = new CliEnvironmentService({
    store,
    registry: new CliAdapterRegistry(),
    jobFactory: () => {
      const job = {
        terminated: false,
        children: [],
        add(child) { job.children.push(child); },
        async terminate() {
          job.terminated = true;
          for (const child of job.children) child.kill();
        },
      };
      jobs.push(job);
      return job;
    },
    spawnImpl: (command, args, options) => {
      // The real spawn, observed so tests can hold a handle to the child.
      // execute() spawns synchronously inside startRun, so by the time
      // startRun resolves the handle is here.
      const child = spawn(command, args, options);
      children.push(child);
      return child;
    },
    ...serviceOverrides,
  });
  return {
    service,
    gateHome,
    jobs,
    children,
    cleanup: () => {
      const exits = children.map((child) => new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode) resolve();
        else {
          child.once('exit', () => resolve());
          // A kill can lag on Windows; never let a test hang on it.
          setTimeout(resolve, 2000).unref?.();
        }
      }));
      for (const child of children) {
        try { child.kill(); } catch { /* already gone */ }
      }
      // The spawned child holds its cwd (the temp workspace), so Windows
      // reports EBUSY if the rmdir races the process dying.
      return Promise.all(exits)
        .then(() => rm(gateHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
    },
  };
}

test('a status run really executes the CLI and completes once', async () => {
  const { service, children, cleanup } = await makeService();
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: {},
    });
    // A read-only operation auto-approves, but the spawn resolves just
    // behind that decision — the completed stream is what proves it ran.
    const events = await collectEvents(service, handle.runId);
    assert.equal(children.length, 1, 'even a status run spawns the executable');
    assert.equal(events.filter((event) => event.type === 'approval.required').length, 0, 'read-only runs never ask');
    assert.equal(events[0].type, 'run.started');
    assert.equal(events.filter((event) => /completed|failed|cancelled/.test(event.type)).length, 1);
    assert.deepEqual(events.map((event, index) => event.sequence), events.map((_, index) => index + 1));
    const terminal = events.at(-1);
    assert.equal(terminal.type, 'run.completed');
    assert.equal(terminal.payload.exitCode, 0);
  } finally {
    await cleanup();
  }
});

test('a prompt run streams the reply as run.output events before completing', async () => {
  const { service, cleanup } = await makeService();
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'say hello world back' },
    });
    const events = await collectEvents(service, handle.runId, 'approve');
    const card = events.find((event) => event.type === 'approval.required');
    assert.ok(card, 'a workspace-writing run asks before it starts');
    const firstOutput = events.findIndex((event) => event.type === 'run.output');
    assert.ok(firstOutput > events.indexOf(card), 'the card must precede any output');
    assert.equal(card.payload.risk, 'workspace_write');
    assert.equal(typeof card.payload.summary, 'string');
    const outputs = events.filter((event) => event.type === 'run.output');
    assert.ok(outputs.length > 0, 'the reply must arrive as streamed output, not only a terminal event');
    const joined = outputs.map((event) => event.payload.text).join('');
    assert.ok(joined.includes('hello world back'), `output should carry the reply, got: ${joined}`);
    const terminalIndex = events.findIndex((event) => /completed|failed|cancelled/.test(event.type));
    for (const output of outputs) {
      assert.ok(events.indexOf(output) < terminalIndex, 'output must precede the terminal event');
    }
    assert.equal(events.at(-1).type, 'run.completed');
  } finally {
    await cleanup();
  }
});

test('a nonzero exit surfaces as run.failed with the code and stderr text', async () => {
  const { service, cleanup } = await makeService();
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'please FAIL loudly' },
    });
    const events = await collectEvents(service, handle.runId, 'approve');
    const terminal = events.at(-1);
    assert.equal(terminal.type, 'run.failed');
    assert.equal(terminal.payload.exitCode, 3);
    const stderrText = events
      .filter((event) => event.type === 'run.output' && event.payload.stream === 'stderr')
      .map((event) => event.payload.text)
      .join('');
    assert.ok(stderrText.includes('runner refused'), 'stderr must reach the operator, not vanish');
  } finally {
    await cleanup();
  }
});

test('an operation with no non-interactive invocation fails honestly, not with an empty success', async () => {
  const { service, children, cleanup } = await makeService();
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'interactive',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { command: 'vim' },
    });
    const events = await collectEvents(service, handle.runId);
    const terminal = events.at(-1);
    assert.equal(terminal.type, 'run.failed');
    assert.match(terminal.payload.message, /interactive/);
    assert.equal(events.filter((event) => event.type === 'run.completed').length, 0);
    assert.equal(children.length, 0, 'nothing is spawned when there is no invocation contract');
  } finally {
    await cleanup();
  }
});

test('cancel kills the spawned child and emits run.cancelled once', async () => {
  const { service, jobs, children, cleanup } = await makeService();
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'SLEEP:30000' },
    });
    const drained = collectEvents(service, handle.runId, 'approve');
    for (let waited = 0; waited < 2000 && children.length === 0; waited += 10) {
      await sleep(10);
    }
    assert.equal(children.length, 1, 'a prompt run must spawn a real child process once approved');
    const result = await service.cancel(handle.runId);
    assert.equal(result.cancelled, true);
    const events = await drained;
    assert.equal(events.filter((event) => event.type === 'run.cancelled').length, 1);
    assert.equal(jobs[0].terminated, true);
  } finally {
    await cleanup();
  }
});

test('a workspace-writing run waits for an explicit approval before spawning', async () => {
  const { service, children, cleanup } = await makeService();
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'say hi after the gate' },
    });
    // startRun returns at once — the phone needs the runId to open the
    // stream that carries the card — while the spawn waits on the decision.
    await sleep(100);
    assert.equal(children.length, 0, 'nothing spawns while the approval is pending');
    const events = await collectEvents(service, handle.runId, 'approve');
    assert.equal(children.length, 1, 'the approval releases the spawn');
    assert.equal(events[0].type, 'run.started');
    assert.equal(events[1].type, 'approval.required');
    assert.equal(events.at(-1).type, 'run.completed');
  } finally {
    await cleanup();
  }
});

test('a denied approval ends the run cancelled without spawning', async () => {
  const { service, children, cleanup } = await makeService();
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'do not run me' },
    });
    const events = await collectEvents(service, handle.runId, 'deny');
    const cards = events.filter((event) => event.type === 'approval.required');
    assert.equal(cards.length, 1, 'exactly one card for one denied run');
    const terminal = events.at(-1);
    assert.equal(terminal.type, 'run.cancelled');
    assert.equal(terminal.payload.reason, 'approval denied');
    assert.equal(children.length, 0, 'a denied run never spawns');
  } finally {
    await cleanup();
  }
});

test('cancelling a run that is waiting for approval ends it cancelled', async () => {
  const { service, children, cleanup } = await makeService();
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'SLEEP:30000' },
    });
    await sleep(50);
    assert.equal(children.length, 0, 'the run is still waiting for consent');
    const result = await service.cancel(handle.runId);
    assert.equal(result.cancelled, true);
    const events = await collectEvents(service, handle.runId);
    assert.equal(events.at(-1).type, 'run.cancelled');
    assert.equal(events.filter((event) => event.type === 'approval.required').length, 1);
  } finally {
    await cleanup();
  }
});

test('a run whose terminate refuses is still finished, not stranded as running', async () => {
  // A job object that cannot be killed is the realistic failure on this host
  // (taskkill refuses). `cancel` used to finish the run only after that await,
  // and the flag that stops the child's own `close` event from finishing it was
  // already down — so the run stayed in `runs` as running for the life of the
  // process: the environment read as busy, `listRuns` listed it as in flight,
  // and nothing could stop it any more.
  const gateHome = await mkdtemp(join(tmpdir(), 'gate-cli-sup-kill-'));
  const store = new CliEnvironmentStore(gateHome);
  const executable = await fakeRunner('0.142.1');
  await store.put(validEnvironment({
    id: 'codex-local',
    adapterId: 'codex',
    executable: { path: executable },
    workspacePolicy: {
      roots: [gateHome],
      defaultRoot: gateHome,
      defaultSandbox: 'read_only',
      allowAdditionalRoots: false,
    },
  }));
  const children = [];
  const service = new CliEnvironmentService({
    store,
    registry: new CliAdapterRegistry(),
    jobFactory: () => ({
      children: [],
      add(child) { this.children.push(child); },
      async terminate() {
        throw Object.assign(new Error('taskkill failed: access denied'), { code: 'EPERM' });
      },
    }),
    spawnImpl: (command, args, options) => {
      const child = spawn(command, args, options);
      children.push(child);
      return child;
    },
  });
  const cleanup = () => {
    for (const child of children) {
      try { child.kill(); } catch { /* already gone */ }
    }
    return rm(gateHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: {},
    });
    for (let waited = 0; waited < 2000 && children.length === 0; waited += 10) await sleep(10);
    assert.equal(children.length, 1);

    // The refusal still reaches the caller: the tree could not be confirmed
    // dead, which is a fact about the request and not a success to dress up.
    await assert.rejects(() => service.cancel(handle.runId), /taskkill failed/);

    // And the run is over, everywhere the Gate can be asked about it.
    assert.equal(service.liveRunCount(), 0, 'a finished run must not keep the environment busy');
    const [summary] = service.listRuns('codex-local');
    assert.equal(summary.state, 'cancelled');
    assert.equal(summary.endedAt !== null, true);
    const events = await collectEvents(service, handle.runId);
    assert.equal(events.at(-1).type, 'run.cancelled');
  } finally {
    await cleanup();
  }
});

test('an approval id the Gate no longer holds is refused, not ruled on', async () => {
  const { service, cleanup } = await makeService();
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'say hi after the gate' },
    });
    await sleep(50);
    const card = (await service.approvals.list())[0];
    assert.ok(card, 'the run is holding an approval card');
    assert.equal(card.runId, handle.runId);

    const ruling = await service.approve(handle.runId, card.approvalId, 'approve');
    assert.equal(ruling.decision, 'approve');

    // The second tap (a second device, or the same one after a reload). It used
    // to resolve `{ decision: 'deny', reason: 'unknown approval' }`, which a
    // route echoing the result turned into a 200 reading `deny` whatever the
    // operator pressed — a ruling applied to nothing.
    for (const decision of ['approve', 'deny']) {
      await assert.rejects(
        () => service.approve(handle.runId, card.approvalId, decision),
        (error) => {
          assert.equal(error.status, 404);
          assert.equal(error.code, 'unknown_approval');
          return true;
        },
        `a second ${decision} on a decided card must be refused, not applied`,
      );
    }
    await assert.rejects(
      () => service.approve(handle.runId, 'never-existed', 'approve'),
      (error) => error.status === 404 && error.code === 'unknown_approval',
      'a tap after a restart, where the table is empty, is refused the same way',
    );

    // The run the card belonged to is untouched by any of it.
    const events = await collectEvents(service, handle.runId);
    assert.equal(events.filter((event) => event.type === 'approval.required').length, 1);
    assert.ok(['run.completed', 'run.failed'].includes(events.at(-1).type), `unexpected end: ${events.at(-1).type}`);
  } finally {
    await cleanup();
  }
});

test('an approval id belonging to another run cannot be decided through this one', async () => {
  const { service, cleanup } = await makeService();
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'say hi after the gate' },
    });
    await sleep(50);
    const card = (await service.approvals.list())[0];
    assert.ok(card);
    await assert.rejects(
      () => service.approve('some-other-run', card.approvalId, 'deny'),
      (error) => error.status === 404 && error.code === 'unknown_approval',
      'the run named in the path is part of what makes a ruling valid',
    );
    assert.equal((await service.approvals.list()).length, 1, 'the card is still pending');
    await service.approve(handle.runId, card.approvalId, 'deny');
    const events = await collectEvents(service, handle.runId);
    assert.equal(events.at(-1).type, 'run.cancelled');
  } finally {
    await cleanup();
  }
});

test('an unanswered approval times out and frees the slot', async () => {
  const { service, children, cleanup } = await makeService({}, { approvalTimeoutMs: 50 });
  // The supervisor's timeout timer is unref'd (so a real Gate can always
  // exit), which means it cannot keep this test's event loop alive on its
  // own — hold the loop with a ref'd interval until the assertions are done.
  const keepalive = setInterval(() => {}, 25);
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'nobody is watching this card' },
    });
    const events = await collectEvents(service, handle.runId);
    const terminal = events.at(-1);
    assert.equal(terminal.type, 'run.cancelled');
    assert.equal(terminal.payload.reason, 'approval timed out');
    assert.equal(children.length, 0, 'a timed-out run never spawned');
    // The slot is free again: a fresh read-only run completes normally.
    const next = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: {},
    });
    const nextEvents = await collectEvents(service, next.runId);
    assert.equal(nextEvents.at(-1).type, 'run.completed');
  } finally {
    clearInterval(keepalive);
    await cleanup();
  }
});

test('concurrent runs honor maxConcurrentRuns', async () => {
  const { service, cleanup } = await makeService({
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 30, maxConcurrentRuns: 1 },
  });
  try {
    await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'SLEEP:30000' },
    });
    await assert.rejects(() => service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: {},
    }), /busy|concurrent/i);
  } finally {
    await cleanup();
  }
});

test('a run past lifecycle.maxRunSeconds is stopped by name and frees the slot', async () => {
  const { service, children, cleanup } = await makeService({
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 30, maxConcurrentRuns: 1, maxRunSeconds: 1 },
  });
  // The watchdog timer is unref'd (so a real Gate can always exit); the
  // SLEEPING child holds the event loop until it is killed, but hold it
  // explicitly too so the assertions below can never race a silent exit.
  const keepalive = setInterval(() => {}, 25);
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'SLEEP:30000' },
    });
    // Answer the card like the phone does, so the CLI actually spawns and
    // the time budget starts counting from the spawn.
    const events = await collectEvents(service, handle.runId, 'approve');
    const terminal = events.at(-1);
    assert.equal(terminal.type, 'run.failed');
    assert.match(terminal.payload.message, /time limit/);
    assert.match(terminal.payload.message, /maxRunSeconds/);
    assert.ok(!('exitCode' in terminal.payload), 'the stop is not a CLI exit');
    // The hung child was really killed, not left to run out its 30s sleep.
    await sleep(100);
    const child = children[0];
    assert.ok(child.exitCode !== null || child.signalCode !== null, 'child survived the time limit');
    // The slot is free again: a fresh read-only run completes normally.
    const next = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: {},
    });
    const nextEvents = await collectEvents(service, next.runId);
    assert.equal(nextEvents.at(-1).type, 'run.completed');
  } finally {
    clearInterval(keepalive);
    await cleanup();
  }
});

test('a timed-out run holds the slot until the killed child has really exited', async () => {
  // The watchdog's ownership boundary: a kill request is not an exit. This job
  // resolves as soon as the kill is issued (as terminate() in the fake above
  // still does), while the child signals its own exit only when the barrier
  // below opens. The verdict and the free slot must wait for that signal, so
  // the next run can never start beside a process this run still owns.
  let releaseKill;
  const killed = new Promise((resolve) => { releaseKill = resolve; });
  let released = false;
  const hung = new EventEmitter();
  hung.stdout = new EventEmitter();
  hung.stderr = new EventEmitter();
  hung.exitCode = null;
  hung.signalCode = null;
  hung.kill = () => { releaseKill(); return true; };
  const releaseExit = () => {
    if (released) return;
    released = true;
    hung.signalCode = 'SIGTERM';
    hung.emit('exit', null, 'SIGTERM');
    hung.emit('close', null, 'SIGTERM');
  };
  const keepalive = setInterval(() => {}, 25);
  let drainedEvents = null;
  const { service, cleanup } = await makeService({
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 30, maxConcurrentRuns: 1, maxRunSeconds: 1 },
  }, {
    jobFactory: () => ({
      terminated: false,
      children: [],
      add(child) { this.children.push(child); },
      async terminate() {
        this.terminated = true;
        for (const child of this.children) child.kill();
      },
    }),
    spawnImpl: (command, args) => {
      if (/SLEEP:/.test(args.at(-1) ?? '')) return hung;
      // The run admitted after the boundary is an ordinary, quick CLI.
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.exitCode = null;
      child.signalCode = null;
      child.kill = () => true;
      queueMicrotask(() => {
        child.exitCode = 0;
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
      });
      return child;
    },
  });
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'SLEEP:30000' },
    });
    let drained = false;
    drainedEvents = collectEvents(service, handle.runId, 'approve').then((events) => {
      drained = true;
      return events;
    });
    // The watchdog fires at the one-second ceiling and asks for the kill.
    await killed;
    // Let the resolved terminate() and the supervisor's continuation run. The
    // child has not exited, so the run must still own the environment.
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(service.runs.get(handle.runId).done, false, 'the verdict overtook the child exit');
    assert.equal(drained, false, 'the terminal event overtook the child exit');
    assert.equal(service.liveRunCount(), 1, 'the slot was freed before the child was gone');
    await assert.rejects(
      () => service.startRun({
        environmentId: 'codex-local',
        operation: 'status',
        providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
        workspaceId: 'default',
        sandbox: 'read_only',
        input: {},
      }),
      (error) => {
        assert.equal(error.code, 'busy');
        assert.match(error.message, new RegExp(`task ${handle.runId} has not finished yet`));
        return true;
      },
    );
    releaseExit();
    const events = await drainedEvents;
    const terminal = events.at(-1);
    assert.equal(terminal.type, 'run.failed');
    assert.match(terminal.payload.message, /time limit/);
    assert.equal(
      events.filter((event) => /^run\.(completed|failed|cancelled)$/.test(event.type)).length,
      1,
      'exactly one terminal event for the timed-out run',
    );
    assert.equal(hung.signalCode, 'SIGTERM', 'the child is observably dead before the verdict');
    assert.equal(service.liveRunCount(), 0, 'the observed exit releases the slot');
    // Only now may the next run start, and it completes normally.
    const next = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: {},
    });
    const nextEvents = await collectEvents(service, next.runId);
    assert.equal(nextEvents.at(-1).type, 'run.completed');
  } finally {
    releaseExit();
    await drainedEvents?.catch(() => {});
    clearInterval(keepalive);
    await cleanup();
  }
});

test('a refused probe names the reason and the path, not a bare state word', async () => {
  const { service, cleanup } = await makeService({
    executable: { path: join(tmpdir(), 'gate-cli-sup-missing', 'no-such-cli.exe') },
  });
  try {
    await assert.rejects(
      () => service.startRun({
        environmentId: 'codex-local',
        operation: 'status',
        providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
        workspaceId: 'default',
        sandbox: 'read_only',
        input: {},
      }),
      (error) => {
        assert.equal(error.code, 'not_installed');
        assert.match(error.message, /environment not_installed/);
        assert.match(error.message, /executable not found/);
        assert.match(error.message, /no-such-cli\.exe/);
        return true;
      },
    );
  } finally {
    await cleanup();
  }
});

test('a fast task finishes under its time budget and no timer fires late', async () => {
  const { service, cleanup } = await makeService({
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 30, maxConcurrentRuns: 1, maxRunSeconds: 30 },
  });
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'quick answer' },
    });
    const events = await collectEvents(service, handle.runId, 'approve');
    const terminal = events.at(-1);
    assert.equal(terminal.type, 'run.completed');
    assert.equal(terminal.payload.exitCode, 0);
  } finally {
    await cleanup();
  }
});

test('a refused start names a pending approval card as the holder of the slot', async () => {
  const { service, children, cleanup } = await makeService();
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'SLEEP:30000' },
    });
    await sleep(100); // the card is up; nothing spawns until it is answered
    assert.equal(children.length, 0, 'the run is still waiting for consent');
    // The double-tap case: Start again while the card sits open. The refusal
    // must name the card and how to clear it — not a bare "busy".
    await assert.rejects(
      () => service.startRun({
        environmentId: 'codex-local',
        operation: 'status',
        providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
        workspaceId: 'default',
        sandbox: 'read_only',
        input: {},
      }),
      (error) => {
        assert.equal(error.code, 'busy');
        assert.match(error.message, new RegExp(`run ${handle.runId} is waiting for your approval`));
        assert.match(error.message, /approve or deny/);
        return true;
      },
    );
    // Following the message's advice frees the slot.
    const events = await collectEvents(service, handle.runId, 'deny');
    assert.equal(events.at(-1).type, 'run.cancelled');
    const next = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: {},
    });
    const nextEvents = await collectEvents(service, next.runId);
    assert.equal(nextEvents.at(-1).type, 'run.completed');
  } finally {
    await cleanup();
  }
});

test('a refused start names the unfinished task when no card is pending', async () => {
  const { service, children, cleanup } = await makeService();
  try {
    const first = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'SLEEP:4000' },
    });
    // Approve the card out-of-band so the task actually spawns and holds the
    // slot while running, then attempt a second start mid-flight.
    const drain = collectEvents(service, first.runId, 'approve');
    for (let waited = 0; waited < 2000 && children.length === 0; waited += 20) {
      await sleep(20);
    }
    assert.equal(children.length, 1, 'the approved run spawned');
    await assert.rejects(
      () => service.startRun({
        environmentId: 'codex-local',
        operation: 'status',
        providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
        workspaceId: 'default',
        sandbox: 'read_only',
        input: {},
      }),
      (error) => {
        assert.equal(error.code, 'busy');
        assert.doesNotMatch(error.message, /waiting for your approval/);
        assert.match(error.message, new RegExp(`task ${first.runId} has not finished yet`));
        return true;
      },
    );
    await drain;
  } finally {
    await cleanup();
  }
});

test('a run whose workspace directory does not exist is refused by name', async () => {
  // The typo case from the runbook's register step: the operator fat-fingers
  // the one folder the CLI may work in. startRun must refuse before anything
  // is emitted — no run id, no events, no spawn — with a message that names
  // the path and the fix, not a bare "spawn ENOENT" after the fact.
  const missing = join(tmpdir(), 'gate-cli-sup-does-not-exist-9x');
  const { service, children, cleanup } = await makeService({
    workspacePolicy: {
      roots: [missing],
      defaultRoot: missing,
      defaultSandbox: 'read_only',
      allowAdditionalRoots: false,
    },
  });
  try {
    await assert.rejects(
      () => service.startRun({
        environmentId: 'codex-local',
        operation: 'status',
        providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
        workspaceId: 'default',
        sandbox: 'read_only',
        input: {},
      }),
      (error) => {
        assert.equal(error.code, 'workspace_missing');
        assert.match(error.message, /workspace directory does not exist/);
        assert.ok(error.message.includes(missing), 'the error names the bad path');
        return true;
      },
    );
    assert.equal(children.length, 0, 'nothing spawns for a missing workspace');
    assert.equal(service.listRuns('codex-local').length, 0, 'no run is recorded');
  } finally {
    await cleanup();
  }
});

test('a workspace that vanishes mid-flight fails naming the folder, not ENOENT', async () => {
  // The race the pre-flight check cannot close: the folder is deleted after
  // startRun validated it (while its approval card sat open, say). node then
  // reports a bare "spawn ENOENT"; the supervisor must translate that into
  // the workspace truth when the pinned directory is really gone.
  const doomed = await mkdtemp(join(tmpdir(), 'gate-ws-gone-'));
  const { service, cleanup } = await makeService({
    workspacePolicy: {
      roots: [doomed],
      defaultRoot: doomed,
      defaultSandbox: 'read_only',
      allowAdditionalRoots: false,
    },
  }, {
    spawnImpl: () => {
      // Simulate node's ASYNC spawn failure (a bad cwd does not throw
      // synchronously): the error arrives on a timer, after execute() has
      // registered its handlers and the test has deleted the directory.
      const child = new EventEmitter();
      // Deliberately NOT unref'd: an awaited async iterator does not hold the
      // event loop, and an unref'd timer here would let node exit before the
      // failure fires (the same trap as the approval-timeout test's note).
      setTimeout(() => {
        child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }));
      }, 50);
      return child;
    },
  });
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: {},
    });
    await rm(doomed, { recursive: true, force: true });
    const events = await collectEvents(service, handle.runId);
    const terminal = events.at(-1);
    assert.equal(terminal.type, 'run.failed');
    assert.match(terminal.payload.message, /workspace directory disappeared/);
    assert.ok(terminal.payload.message.includes(doomed), 'the failure names the vanished path');
  } finally {
    await cleanup();
  }
});

test('the push observer hears the approval card and the terminal verdict', async () => {
  const heard = [];
  const { service, cleanup } = await makeService({}, {
    onRunEvent: (event) => { heard.push(event); },
  });
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'say hello world back' },
    });
    const events = await collectEvents(service, handle.runId, 'approve');
    assert.equal(events.at(-1).type, 'run.completed');
    const approval = heard.find((event) => event.trigger === 'approval');
    assert.ok(approval, 'the approval card going up must report');
    assert.equal(approval.runId, handle.runId);
    assert.equal(typeof approval.text, 'string');
    assert.ok(approval.text.length > 0, 'the approval push must carry the summary');
    const verdict = heard.find((event) => event.trigger === 'run');
    assert.ok(verdict, 'the terminal verdict must report');
    assert.equal(verdict.runId, handle.runId);
    assert.equal(verdict.state, 'completed');
  } finally {
    await cleanup();
  }
});

test('a cancelled run\'s push event carries the cancel reason', async () => {
  const heard = [];
  const { service, children, cleanup } = await makeService({}, {
    onRunEvent: (event) => { heard.push(event); },
  });
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: { prompt: 'SLEEP:30000' },
    });
    const drained = collectEvents(service, handle.runId, 'approve');
    for (let waited = 0; waited < 2000 && children.length === 0; waited += 10) {
      await sleep(10);
    }
    assert.equal(children.length, 1, 'a prompt run must spawn before it can be cancelled');
    await service.cancel(handle.runId);
    await drained;
    const verdict = heard.find((event) => event.trigger === 'run');
    assert.ok(verdict, 'the cancel must report');
    assert.equal(verdict.state, 'cancelled');
    assert.equal(verdict.text, 'cancelled');
  } finally {
    await cleanup();
  }
});

test('a failed run\'s push event carries the failure message', async () => {
  const heard = [];
  const { service, cleanup } = await makeService({}, {
    spawnImpl: () => {
      throw new Error('spawn exploded');
    },
    onRunEvent: (event) => { heard.push(event); },
  });
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: {},
    });
    const events = await collectEvents(service, handle.runId);
    assert.equal(events.at(-1).type, 'run.failed');
    const verdict = heard.find((event) => event.trigger === 'run');
    assert.ok(verdict, 'the failure must report');
    assert.equal(verdict.state, 'failed');
    assert.match(verdict.text, /spawn exploded/);
  } finally {
    await cleanup();
  }
});

test('a throwing push observer never breaks the run it reports on', async () => {
  const { service, cleanup } = await makeService({}, {
    onRunEvent: () => { throw new Error('observer is down'); },
  });
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      providerRef: { providerId: 'openai-main', modelId: 'gpt-test' },
      workspaceId: 'default',
      sandbox: 'read_only',
      input: {},
    });
    const events = await collectEvents(service, handle.runId);
    assert.equal(events.at(-1).type, 'run.completed');
  } finally {
    await cleanup();
  }
});
