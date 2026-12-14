import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CliEnvironmentStore } from '../core/cli-environments/store.mjs';
import { CliAdapterRegistry } from '../core/cli-environments/adapter-registry.mjs';
import { CliEnvironmentService } from '../core/cli-environments/supervisor.mjs';
import { createRunArchive } from '../core/cli-environments/run-archive.mjs';
import { fakeRunner } from './fixtures/cli-protocols/fake-runner.mjs';
import { validEnvironment } from './fixtures/cli-environment.mjs';

/**
 * Same direct-service harness as cli-supervisor.test.mjs, plus an archiveDir
 * shared across every service built from one gate home — the point here is
 * that history written by one CliEnvironmentService instance reloads into the
 * next, which is exactly what a Gate restart does.
 */
async function makeArchivedService(archiveDir) {
  const gateHome = await mkdtemp(join(tmpdir(), 'gate-run-archive-'));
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
  });
  await store.put(record);
  const children = [];
  const makeService = () =>
    new CliEnvironmentService({
      store,
      registry: new CliAdapterRegistry(),
      jobFactory: () => ({
        children: [],
        add(child) {
          this.children.push(child);
        },
        async terminate() {
          for (const child of this.children) child.kill();
        },
      }),
      spawnImpl: (command, args, options) => {
        const child = spawn(command, args, options);
        children.push(child);
        return child;
      },
      archiveDir,
    });
  const service = makeService();
  return {
    gateHome,
    service,
    makeService,
    children,
    cleanup: async () => {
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
      await Promise.all(exits);
      await rm(gateHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      if (archiveDir && archiveDir.startsWith(tmpdir())) {
        await rm(archiveDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    },
  };
}

test('a finished run stays discoverable and replayable after the service is rebuilt', async () => {
  const archiveDir = await mkdtemp(join(tmpdir(), 'gate-run-archive-dir-'));
  const { service, makeService, cleanup } = await makeArchivedService(archiveDir);
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      sandbox: 'read_only',
      input: { prompt: 'say hello world back' },
    });
    const live = [];
    for await (const event of service.events(handle.runId)) {
      live.push(event);
      if (event.type === 'approval.required') {
        await service.approve(handle.runId, event.payload.approvalId, 'approve');
      }
    }
    assert.equal(live.at(-1).type, 'run.completed');

    // The restart: a brand-new service over the same store + archive, exactly
    // what createGate does after the old process died.
    const restarted = makeService();
    await restarted.init();
    const [summary] = restarted.listRuns('codex-local');
    assert.equal(summary.runId, handle.runId, 'the pre-restart run is still listed');
    assert.equal(summary.state, 'completed');
    assert.equal(summary.exitCode, 0);
    assert.equal(summary.pid, null, 'an archived run never advertises a pid');

    const replay = [];
    for await (const event of restarted.events(handle.runId)) replay.push(event);
    assert.deepEqual(
      replay.map((event) => [event.sequence, event.type]),
      live.map((event) => [event.sequence, event.type]),
      'replay after restart matches the live stream',
    );
    const replyText = replay
      .filter((event) => event.type === 'run.output' && event.payload.stream === 'stdout')
      .map((event) => event.payload.text)
      .join('');
    assert.ok(replyText.includes('hello world'), 'the streamed reply survived the restart');

    // And the restarted service still takes new work normally.
    const next = await restarted.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      sandbox: 'read_only',
      input: {},
    });
    const nextEvents = [];
    for await (const event of restarted.events(next.runId)) nextEvents.push(event);
    assert.equal(nextEvents.at(-1).type, 'run.completed');
    assert.equal(restarted.listRuns('codex-local').length, 2, 'old and new runs both listed');
  } finally {
    await cleanup();
  }
});

test('a run that was mid-flight when the Gate died closes honestly as failed', async () => {
  const archiveDir = await mkdtemp(join(tmpdir(), 'gate-run-archive-dir-'));
  const { service, makeService, children, cleanup } = await makeArchivedService(archiveDir);
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'prompt',
      sandbox: 'read_only',
      input: { prompt: 'SLEEP:60000' },
    });
    // Approve the card, stop draining at the first output: the run is now
    // genuinely mid-flight with no terminal event anywhere.
    for await (const event of service.events(handle.runId)) {
      if (event.type === 'approval.required') {
        await service.approve(handle.runId, event.payload.approvalId, 'approve');
      }
      if (event.type === 'run.output') break;
    }
    assert.ok(children.length >= 1, 'the task was really spawned');

    const restarted = makeService();
    await restarted.init();
    const [summary] = restarted.listRuns('codex-local');
    assert.equal(summary.runId, handle.runId);
    assert.equal(summary.state, 'failed', 'a run orphaned by the restart is not "completed"');
    const events = [];
    for await (const event of restarted.events(handle.runId)) events.push(event);
    const terminal = events.at(-1);
    assert.equal(terminal.type, 'run.failed');
    assert.match(terminal.payload.message, /Gate went down/, 'the verdict names what happened');

    // A further restart sees the same stable verdict — the synthesized
    // failure was itself persisted, not re-derived each boot.
    const again = makeService();
    await again.init();
    const eventsAgain = [];
    for await (const event of again.events(handle.runId)) eventsAgain.push(event);
    assert.equal(eventsAgain.at(-1).type, 'run.failed');
    assert.deepEqual(
      eventsAgain.map((event) => event.sequence),
      events.map((event) => event.sequence),
      'the second restart adds no duplicate verdict',
    );
  } finally {
    await cleanup();
  }
});

test('the archive drops a torn trailing line and keeps the rest usable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-run-archive-torn-'));
  try {
    const archive = createRunArchive(dir);
    const meta = {
      runId: 'run-torn',
      environmentId: 'env-a',
      operation: 'prompt',
      startedAt: new Date().toISOString(),
    };
    archive.record(meta);
    archive.append('env-a', 'run-torn', {
      runId: 'run-torn', sequence: 1, timestamp: meta.startedAt, type: 'run.started', payload: {},
    });
    archive.append('env-a', 'run-torn', {
      runId: 'run-torn', sequence: 2, timestamp: meta.startedAt, type: 'run.completed', payload: { exitCode: 0 },
    });
    // Simulate an unclean shutdown mid-append: half a JSON line at the end.
    await writeFile(
      join(dir, 'env-a', 'run-torn.json'),
      '{"runId":"run-tor',
      { flag: 'a' },
    );

    const restored = await archive.load();
    const torn = restored.find((run) => run.meta.runId === 'run-torn');
    assert.ok(torn, 'the run survives a torn tail');
    assert.deepEqual(torn.events.map((event) => event.type), ['run.started', 'run.completed']);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('the archive prunes beyond its cap, oldest first', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-run-archive-prune-'));
  try {
    const archive = createRunArchive(dir, { maxRunsPerEnvironment: 2 });
    for (let index = 1; index <= 3; index += 1) {
      const meta = {
        runId: `run-${index}`,
        environmentId: 'env-a',
        operation: 'prompt',
        startedAt: new Date(Date.now() + index).toISOString(),
      };
      archive.record(meta);
      archive.append('env-a', meta.runId, {
        runId: meta.runId, sequence: 1, timestamp: meta.startedAt, type: 'run.started', payload: {},
      });
    }
    const restored = await archive.load();
    const ids = restored.filter((run) => run.meta.environmentId === 'env-a').map((run) => run.meta.runId);
    assert.deepEqual(ids.sort(), ['run-2', 'run-3'], 'the newest two survive');
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('a dot-only environment id is rejected and stays inside the archive', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-run-archive-dot-'));
  const leaked = 'dot-escape-run.json';
  try {
    const archive = createRunArchive(dir);
    for (const environmentId of ['.', '..']) {
      assert.throws(
        () => archive.record({
          runId: 'dot-escape-run',
          environmentId,
          operation: 'prompt',
          startedAt: new Date().toISOString(),
        }),
        /invalid environmentId/,
      );
    }
    assert.equal((await readdir(join(dir, '..'))).includes(leaked), false, 'no file was written above the archive');
    const meta = {
      runId: 'run.a_b-1',
      environmentId: 'env.a_b-1',
      operation: 'prompt',
      startedAt: new Date().toISOString(),
    };
    archive.record(meta);
    const restored = await archive.load();
    assert.equal(restored.length, 1, 'a dotted name is still an environment id');
    assert.equal(restored[0].meta.environmentId, 'env.a_b-1');
    assert.ok(restored[0].path.startsWith(dir), restored[0].path);
  } finally {
    await rm(join(dir, '..', leaked), { force: true });
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('hostile environment ids and run ids cannot escape the archive directory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-run-archive-safe-'));
  try {
    const archive = createRunArchive(dir);
    const meta = {
      runId: '../../evil',
      environmentId: '..\\..\\escape',
      operation: 'prompt',
      startedAt: new Date().toISOString(),
    };
    archive.record(meta);
    archive.append(meta.environmentId, meta.runId, {
      runId: meta.runId, sequence: 1, timestamp: meta.startedAt, type: 'run.started', payload: {},
    });
    const restored = await archive.load();
    assert.equal(restored.length, 1, 'the run round-trips');
    assert.equal(restored[0].meta.runId, meta.runId, 'the logical id is preserved');
    for (const entry of restored) {
      const resolved = entry.path;
      assert.ok(resolved.startsWith(dir), `file stayed inside the archive: ${resolved}`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('a service without an archiveDir stays memory-only', async () => {
  const archiveDir = undefined;
  const { service, gateHome, cleanup } = await makeArchivedService(archiveDir);
  try {
    await service.init();
    assert.equal(service.archive, null, 'no archiver is constructed');
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      sandbox: 'read_only',
      input: {},
    });
    for await (const event of service.events(handle.runId)) void event;
    assert.equal(service.listRuns('codex-local').length, 1, 'in-memory listing works as before');
    let entries = [];
    try {
      entries = await readdir(gateHome);
    } catch { /* absent is what we want */ }
    assert.equal(
      entries.filter((name) => name === 'runs').length,
      0,
      'no runs directory is ever created',
    );
  } finally {
    await cleanup();
  }
});

test('archiving a reused run id is refused and leaves the first file byte-identical', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-run-archive-conflict-'));
  try {
    const archive = createRunArchive(dir);
    const meta = {
      runId: 'run-kept',
      environmentId: 'env-a',
      operation: 'prompt',
      startedAt: '2026-01-01T00:00:00.000Z',
    };
    archive.record(meta);
    archive.append('env-a', 'run-kept', {
      runId: 'run-kept', sequence: 1, timestamp: meta.startedAt, type: 'run.started', payload: {},
    });
    archive.append('env-a', 'run-kept', {
      runId: 'run-kept', sequence: 2, timestamp: meta.startedAt, type: 'run.completed', payload: { exitCode: 0 },
    });

    const file = join(dir, 'env-a', 'run-kept.json');
    const before = await readFile(file, 'utf8');

    // A second run under the same id must not truncate the first: it reports
    // a named conflict and the bytes on disk are untouched.
    assert.throws(
      () => archive.record({ ...meta, operation: 'status', startedAt: '2026-01-02T00:00:00.000Z' }),
      (error) => error.code === 'run_id_conflict',
    );
    assert.equal(await readFile(file, 'utf8'), before, 'the archived run is byte-identical after the refusal');

    // The refused run's events cannot land in the archived run's file either.
    assert.throws(
      () => archive.append('env-a', 'run-kept', {
        runId: 'run-kept', sequence: 1, timestamp: '2026-01-02T00:00:00.000Z', type: 'run.started', payload: {},
      }),
      (error) => error.code === 'run_id_conflict',
    );
    assert.equal(await readFile(file, 'utf8'), before, 'no event from the refused run was appended');

    const restored = await archive.load();
    assert.equal(restored.length, 1, 'the archived run survives');
    assert.equal(restored[0].meta.runId, 'run-kept');
    assert.deepEqual(
      restored[0].events.map((event) => event.type),
      ['run.started', 'run.completed'],
      'its original history is intact',
    );
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('an unreadable environment directory is skipped without aborting the load', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-run-archive-skip-'));
  try {
    // Two readable environments with one run each, plus one that cannot be
    // enumerated between them. Names sort good < unreadable < zebra, so the
    // load has to keep going past the failure to reach `env-zebra`.
    const seed = createRunArchive(dir);
    for (const [environmentId, runId, startedAt] of [
      ['env-good', 'run-good', '2026-01-01T00:00:00.000Z'],
      ['env-unreadable', 'run-hidden', '2026-01-02T00:00:00.000Z'],
      ['env-zebra', 'run-zebra', '2026-01-03T00:00:00.000Z'],
    ]) {
      const meta = { runId, environmentId, operation: 'prompt', startedAt };
      seed.record(meta);
      seed.append(environmentId, runId, {
        runId, sequence: 1, timestamp: startedAt, type: 'run.started', payload: {},
      });
    }

    const skipped = [];
    const archive = createRunArchive(dir, {
      readdirImpl: async (path) => {
        if (path.endsWith('env-unreadable')) {
          const error = new Error('EACCES: permission denied, scandir');
          error.code = 'EACCES';
          throw error;
        }
        return readdir(path);
      },
      log: (message) => skipped.push(message),
    });

    const restored = await archive.load();
    assert.deepEqual(
      restored.map((run) => run.meta.runId),
      ['run-good', 'run-zebra'],
      'the readable environments load even though one could not be listed',
    );
    assert.equal(restored.some((run) => run.meta.runId === 'run-hidden'), false);
    assert.equal(skipped.length, 1, 'the skipped directory is reported once');
    assert.match(skipped[0], /env-unreadable/, 'the report names what was skipped');
    assert.match(skipped[0], /EACCES|permission denied/, 'the report says why');
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('a reused run id is refused and the archived history stays', async () => {
  const archiveDir = await mkdtemp(join(tmpdir(), 'gate-run-archive-dir-'));
  const { service, cleanup } = await makeArchivedService(archiveDir);
  try {
    const handle = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      sandbox: 'read_only',
      input: {},
      runId: 'run-kept',
    });
    const live = [];
    for await (const event of service.events(handle.runId)) live.push(event);
    assert.equal(live.at(-1).type, 'run.completed');
    assert.equal(handle.runId, 'run-kept');

    const archiveFile = join(archiveDir, 'codex-local', 'run-kept.json');
    const before = await readFile(archiveFile, 'utf8');
    assert.ok(before.includes('run-kept'), 'the archive recorded this run');

    // Reusing an id must not silently truncate the existing run's history.
    await assert.rejects(
      service.startRun({
        environmentId: 'codex-local',
        operation: 'status',
        sandbox: 'read_only',
        input: {},
        runId: 'run-kept',
      }),
      (error) => error.code === 'run_id_conflict',
    );
    assert.equal(await readFile(archiveFile, 'utf8'), before, 'the archive is untouched');

    // Retention can drop the finished run from memory while the file remains:
    // a reuse must still be refused, or the on-disk history would be truncated.
    service.runs.delete('run-kept');
    assert.equal(service.runs.has('run-kept'), false);
    await assert.rejects(
      service.startRun({
        environmentId: 'codex-local',
        operation: 'status',
        sandbox: 'read_only',
        input: {},
        runId: 'run-kept',
      }),
      (error) => error.code === 'run_id_conflict',
    );
    assert.equal(await readFile(archiveFile, 'utf8'), before, 'the evicted run stays on disk');

    // A fresh caller-supplied id, and an id the Gate generates, both still work.
    const fresh = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      sandbox: 'read_only',
      input: {},
      runId: 'run-fresh',
    });
    const freshEvents = [];
    for await (const event of service.events(fresh.runId)) freshEvents.push(event);
    assert.equal(fresh.runId, 'run-fresh');
    assert.equal(freshEvents.at(-1).type, 'run.completed');

    const generated = await service.startRun({
      environmentId: 'codex-local',
      operation: 'status',
      sandbox: 'read_only',
      input: {},
    });
    assert.equal(typeof generated.runId, 'string');
    assert.ok(generated.runId.length > 0);
    assert.notEqual(generated.runId, 'run-kept');
    assert.notEqual(generated.runId, 'run-fresh');
    for await (const event of service.events(generated.runId)) void event;
  } finally {
    await cleanup();
  }
});
