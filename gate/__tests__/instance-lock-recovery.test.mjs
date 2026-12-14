import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renameSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { acquireInstanceLock } from '../core/service/instance-lock.mjs';

async function withHome(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'gate-lock-'));
  try {
    return await fn(dir);
  } finally {
    // A failed assertion can leave a lock handle open; Windows then reports
    // EBUSY for the directory. Retrying keeps that from masking the real
    // failure with a cleanup error.
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
}

/**
 * A hard kill (Stop-Process, a crash, a power cut) never runs the exit handler
 * that releases the lock. Without recovery the Gate refuses to start until an
 * operator deletes the file by hand — a papercut that reads as "the Gate is
 * broken" long after the process that wrote the lock is gone.
 */
test('a lock left by a dead process is reclaimed', async () => {
  await withHome(async (dir) => {
    // A pid that cannot be running: writeFile then never release, as a crash would.
    await writeFile(
      join(dir, 'gate.lock'),
      JSON.stringify({ pid: 0x7ffffffe, at: new Date().toISOString() }),
      'utf8',
    );

    const lock = await acquireInstanceLock(dir);
    const written = JSON.parse(await readFile(join(dir, 'gate.lock'), 'utf8'));
    assert.equal(written.pid, process.pid, 'the reclaiming process should own the lock');
    await lock.release();
  });
});

test('a lock from before the current boot is stale even when its pid is alive', async () => {
  await withHome(async (dir) => {
    // Windows reuses pids after a reboot: a lock written before boot must not
    // block the start even though its pid (ours,hence alive) exists again.
    await writeFile(
      join(dir, 'gate.lock'),
      JSON.stringify({ pid: process.pid, at: new Date(Date.now() - 3600_000).toISOString() }),
      'utf8',
    );
    const lock = await acquireInstanceLock(dir, { bootTimeMs: Date.now() });
    const written = JSON.parse(await readFile(join(dir, 'gate.lock'), 'utf8'));
    assert.equal(written.pid, process.pid, 'the reclaiming process should own the lock');
    await lock.release();
  });
});

test('a lock held by a live process is still refused', async () => {
  await withHome(async (dir) => {
    const first = await acquireInstanceLock(dir);
    await assert.rejects(() => acquireInstanceLock(dir), /already running/i);
    await first.release();
    const second = await acquireInstanceLock(dir);
    await second.release();
  });
});

/**
 * Reclaiming a stale lock is check-then-delete, and the two are not one step:
 * two Gates starting together both read the same dead owner, one reclaims and
 * writes its own pid, and the other then deletes the LIVE lock it never read.
 * Both supervisors believe they own the machine from then on.
 *
 * `pidIsAlive` is the seam the interleave needs: the reclaim has read the lock
 * and judged it stale, and the owner arrives in the instant before the delete.
 * The stale lock names a pid that cannot be running, so the replacement (which
 * names this live process) can be installed from inside that check, with no
 * timing to lose.
 */
test('a live lock that arrives while a stale one is being reclaimed is not deleted', async () => {
  await withHome(async (dir) => {
    const lockPath = join(dir, 'gate.lock');
    await writeFile(
      lockPath,
      JSON.stringify({ pid: 0x7ffffffe, at: new Date().toISOString() }),
      'utf8',
    );
    // The live owner's lock, waiting to be swapped in at the seam.
    const livePath = join(dir, 'live.lock');
    const live = JSON.stringify({ pid: process.pid, at: new Date().toISOString() });
    await writeFile(livePath, live, 'utf8');

    const realKill = process.kill;
    let swapped = false;
    process.kill = function (pid, signal) {
      if (!swapped) {
        swapped = true;
        renameSync(livePath, lockPath);
        const error = new Error('no such process');
        error.code = 'ESRCH';
        throw error;
      }
      return realKill.call(process, pid, signal);
    };
    try {
      await assert.rejects(
        () => acquireInstanceLock(dir),
        /already running/i,
        'the owner that arrived after the read must still be honoured',
      );
    } finally {
      process.kill = realKill;
    }
    assert.ok(swapped, 'the reclaim was never reached');
    assert.equal(await readFile(lockPath, 'utf8'), live, 'a live lock was reclaimed by a process that never read it');
  });
});

test('an unreadable or truncated lock file is reclaimed rather than trusted', async () => {
  await withHome(async (dir) => {
    // A crash mid-write leaves a lock with no usable pid; refusing forever on
    // unparseable bytes is the same trap as refusing on a dead pid.
    await writeFile(join(dir, 'gate.lock'), '{ not json', 'utf8');
    const lock = await acquireInstanceLock(dir);
    await lock.release();
  });
});

test('releasing twice does not throw', async () => {
  await withHome(async (dir) => {
    const lock = await acquireInstanceLock(dir);
    await lock.release();
    await lock.release();
  });
});

/**
 * The CLI's 'exit' handler cannot await: a failed start used to register an
 * async release inside process.on('exit'), which dies with the process
 * mid-unlink and leaks gate.lock naming a dead pid. releaseSync exists so the
 * exit path actually removes the file.
 */
test('releaseSync removes the lock so the next start can take it immediately', async () => {
  await withHome(async (dir) => {
    const first = await acquireInstanceLock(dir);
    first.releaseSync();
    await assert.rejects(() => readFile(join(dir, 'gate.lock'), 'utf8'), /ENOENT/);
    const second = await acquireInstanceLock(dir);
    await second.release();
  });
});

test('releaseSync after an async release (or repeated) does not throw', async () => {
  await withHome(async (dir) => {
    const lock = await acquireInstanceLock(dir);
    await lock.release();
    lock.releaseSync();
    lock.releaseSync();
  });
});
