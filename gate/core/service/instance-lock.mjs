import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { link, mkdir, open, rename, rm } from 'node:fs/promises';
import { uptime } from 'node:os';
import { join } from 'node:path';

/** True when a process with this pid exists and we may signal it. */
function pidIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    // Signal 0 performs the permission and existence checks without delivering.
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means it exists but belongs to someone else — still alive.
    return error.code === 'EPERM';
  }
}

/**
 * One look at the lock: its bytes and the identity of the file they came from,
 * read through a single handle so the two cannot describe different files.
 *
 * The reclaim is only safe if it removes exactly the file this record
 * describes, so the record has to be taken in the same look that decides the
 * lock is stale. `null` means the file could not be read at all — gone, or
 * present and unreadable.
 */
async function readLockRecord(lockPath) {
  let handle;
  try {
    handle = await open(lockPath, 'r');
  } catch {
    return null;
  }
  try {
    const info = await handle.stat();
    return {
      raw: await handle.readFile({ encoding: 'utf8' }),
      ino: info.ino,
      size: info.size,
      mtimeMs: info.mtimeMs,
    };
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Whether two records describe the same file, not merely the same bytes. */
function sameLockRecord(a, b) {
  if (!a || !b) return false;
  return a.raw === b.raw
    && a.size === b.size
    && a.mtimeMs === b.mtimeMs
    // Some filesystems report no inode; the bytes above are then the only
    // identity there is, and a rewrite with identical bytes is the same lock.
    && (a.ino === 0 || b.ino === 0 || a.ino === b.ino);
}

/**
 * Decide whether an existing lock file is worth honouring. A hard kill never
 * runs the release handler, so a lock naming a dead process — or one whose
 * bytes never finished being written — is debris, not an owner.
 *
 * Windows reuses pids after a reboot, so a lock written before the current
 * boot is stale even when its pid happens to be alive again: compare the
 * lock's `at` against the boot time, not just the pid.
 */
function lockRecordIsStale(record, bootTimeMs) {
  // Vanished between the failed create and this read: nothing holds it.
  if (!record) return true;
  let parsed;
  try {
    parsed = JSON.parse(record.raw);
  } catch {
    return true;
  }
  const writtenAt = Date.parse(parsed?.at);
  if (Number.isFinite(writtenAt) && Number.isFinite(bootTimeMs) && writtenAt < bootTimeMs) return true;
  return !pidIsAlive(parsed?.pid);
}

/**
 * Remove the lock this process judged stale — and only that lock.
 *
 * `rm` after a read is check-then-delete, and the two are not one step: two
 * Gates starting together both read the same dead owner, one reclaims and
 * writes its own pid, and the other then deletes the LIVE lock it never read.
 * Both supervisors now believe they own the machine, and the second one's
 * handle names a file nobody can find. So the reclaim renames the lock to a
 * private name — a name only one reclaimer can win — and checks the identity
 * of the file it actually moved. If those bytes are not the ones judged stale,
 * a live owner arrived after the read: the file is put back and the start
 * refuses, exactly as it would have before.
 *
 * Returns true when the path is free for a fresh create.
 */
async function reclaimIfUnchanged(lockPath, judged) {
  const aside = `${lockPath}.reclaim-${process.pid}-${randomUUID()}`;
  try {
    await rename(lockPath, aside);
  } catch (error) {
    // Gone already: another reclaimer got there first. Whoever holds the name
    // now is answered by the create that follows, not by this function.
    if (error.code === 'ENOENT') return true;
    throw error;
  }
  // A lock that could not be read at all has no identity to compare, so it is
  // debris by the same rule that made it unhonourable: it cannot name an owner.
  if (!judged) {
    await rm(aside, { force: true });
    return true;
  }
  if (sameLockRecord(await readLockRecord(aside), judged)) {
    await rm(aside, { force: true });
    return true;
  }
  // Not the lock we judged: a live owner arrived after the read, and this is
  // its file. Put the name back — `link` is the no-clobber form of that, where
  // `rename` would replace whatever a third Gate has claimed in the meantime —
  // and let the caller report the lock as held. If the name is already taken,
  // the displaced owner's is lost either way; the newcomer's lock is intact and
  // is the one worth keeping.
  try {
    await link(aside, lockPath);
    await rm(aside, { force: true });
  } catch {
    // The name is claimed (or the filesystem cannot link): leave it alone.
  }
  return false;
}

export async function acquireInstanceLock(dir, { name = 'gate.lock', bootTimeMs } = {}) {
  if (bootTimeMs === undefined) bootTimeMs = Date.now() - uptime() * 1000;
  await mkdir(dir, { recursive: true });
  const lockPath = join(dir, name);

  let handle = await tryCreate();
  if (!handle) {
    const judged = await readLockRecord(lockPath);
    if (!lockRecordIsStale(judged, bootTimeMs) || !(await reclaimIfUnchanged(lockPath, judged))) {
      throw new Error('Gate instance lock is already held — another Gate is already running');
    }
    // A second Gate may have reclaimed it in the same instant; losing that race
    // means someone live owns the lock now, so report it exactly as before.
    handle = await tryCreate();
    if (!handle) {
      throw new Error('Gate instance lock is already held — another Gate is already running');
    }
  }

  await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  let released = false;
  return {
    path: lockPath,
    async release() {
      if (released) return;
      released = true;
      // Never let a rejected close skip the unlink — a leaked gate.lock names
      // our dead pid and blocks the next start.
      await handle.close().catch(() => undefined);
      await rm(lockPath, { force: true });
    },
    /**
     * Synchronous release for 'exit' handlers, which cannot await: an async
     * release there dies with the process mid-unlink and leaks gate.lock
     * naming a dead pid.
     *
     * Only the UNLINK must be synchronous — the OS reclaims every descriptor
     * when the process dies. The descriptor itself is closed through the
     * FileHandle API (never raw closeSync(handle.fd)): bypassing the
     * bookkeeping leaves this handle believing it still owns the fd number,
     * and its later GC finalizer closes that number again — by then it may
     * belong to an unrelated open file, whose own close fails with EBADF
     * (reproduced 2026-08-22 as flaky failures across the instance-lock
     * suite; the DEP0137 "closing file descriptor 3" warning is the same
     * finalizer). On the 'exit' path this close request may never run, which
     * is fine for exactly that reason.
     */
    releaseSync() {
      if (released) return;
      released = true;
      try {
        rmSync(lockPath, { force: true });
      } catch {
        // Nothing more an exiting process can do about a contested file.
      }
      try {
        void handle.close().catch(() => undefined);
      } catch {
        // Exiting anyway — the OS closes whatever remains.
      }
    },
  };

  async function tryCreate() {
    try {
      return await open(lockPath, 'wx');
    } catch (error) {
      if (error.code === 'EEXIST') return null;
      throw error;
    }
  }
}
