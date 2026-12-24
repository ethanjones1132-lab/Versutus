import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);

const SNAPSHOT_SCRIPT = `$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate | Select-Object ProcessId, ParentProcessId, CreationDate | ConvertTo-Json -Compress)`;

/** Every live Windows process with its parent and creation time. */
export async function snapshotProcesses(exec = execFile) {
  const { stdout } = await exec('powershell.exe', [
    '-NoLogo', '-NonInteractive', '-NoProfile', '-Command', SNAPSHOT_SCRIPT,
  ], { windowsHide: true, timeout: 10000, maxBuffer: 8 * 1024 * 1024 });
  const parsed = JSON.parse(stdout.trim());
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows
    .filter((row) => Number.isInteger(row?.ProcessId) && Number.isInteger(row?.ParentProcessId))
    .map((row) => ({ pid: row.ProcessId, ppid: row.ParentProcessId, started: String(row.CreationDate ?? '') }));
}

async function killProcessTree(pid, exec = execFile) {
  await exec('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10000 });
}

/**
 * Keep an independent record of a command's Windows process tree from spawn
 * until its pipes close.
 *
 * `taskkill /T` walks descendants only while their parent chain still reaches
 * the root. A PowerShell that spawns a child inheriting its stdout/stderr
 * pipes and then exits breaks that chain: Node sees `exit` (not `close`, since
 * the descendant holds the pipes), Windows reparents the child, and a later
 * Stop/timeout/revoke aimed at the root pid finds nothing. Snapshotting the
 * tree while it is alive and keeping each descendant's creation time lets us
 * kill every tracked pid by itself and skip any pid Windows has recycled.
 */
export function createWindowsProcessTree({
  platform = process.platform,
  snapshot = snapshotProcesses,
  killTree = killProcessTree,
  pollMs = 5000,
} = {}) {
  function track(rootPid, spawnedAt = 0) {
    if (platform !== 'win32' || !Number.isInteger(rootPid) || rootPid <= 0) {
      return {
        hadDescendants: false,
        refresh: async () => {},
        onExit: async () => {},
        terminate: async () => {},
        forget() {},
      };
    }

    const known = new Map(); // pid -> creation time token
    let rootStarted;
    let stopped = false;
    let exitedAt;
    let polling = false;
    let pendingRefresh = false;
    let timer = null;
    let hadDescendants = false;

    function schedule() {
      if (stopped || (exitedAt !== undefined && !known.size)) {
        if (timer) clearTimeout(timer);
        timer = null;
        return;
      }
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void refresh();
      }, pollMs);
      timer.unref?.();
    }

    function absorb(rows) {
      const byPid = new Map(rows.map((row) => [row.pid, row]));
      if (rootStarted === undefined && exitedAt === undefined) rootStarted = byPid.get(rootPid)?.started;
      const alive = new Set();
      for (const [pid, started] of [...known]) {
        const row = byPid.get(pid);
        if (!row || row.started !== started || (pid === rootPid && exitedAt !== undefined)) {
          // Gone, or the pid now belongs to a different process.
          known.delete(pid);
        } else {
          alive.add(pid);
        }
      }
      if (exitedAt === undefined && rootStarted && !known.has(rootPid) && byPid.get(rootPid)?.started === rootStarted) {
        known.set(rootPid, rootStarted);
        alive.add(rootPid);
      }
      // Windows keeps the original ParentProcessId on children even after the
      // root exits, so seed from the root pid when that pid is not owned by a
      // different process. A recycled root pid must never be used as a seed.
      const seeds = new Set(alive);
      if (!byPid.has(rootPid) || (rootStarted && byPid.get(rootPid).started === rootStarted)) {
        seeds.add(rootPid);
      }
      const queue = [...seeds];
      const seen = new Set(seeds);
      while (queue.length) {
        const parent = queue.shift();
        for (const row of rows) {
          if (row.ppid !== parent || seen.has(row.pid) || !row.started) continue;
          // Win32_Process keeps the original parent PID, even after reuse.
          // A child cannot predate that parent or have been born after its exit.
          const timestamp = token => Number(/Date\((\d+)/.exec(token)?.[1]);
          const born = timestamp(row.started);
          const parentBorn = timestamp(known.get(parent));
          if (born < spawnedAt || born < parentBorn || (parent === rootPid && born > exitedAt)) continue;
          seen.add(row.pid);
          known.set(row.pid, row.started);
          alive.add(row.pid);
          hadDescendants = true;
          queue.push(row.pid);
        }
      }
      return byPid;
    }

    async function refresh() {
      if (stopped) return;
      if (polling) {
        pendingRefresh = true;
        return;
      }
      polling = true;
      try {
        const rows = await snapshot();
        if (!stopped) absorb(rows);
      } catch {
        // A failed snapshot leaves the previously discovered pids in place.
      } finally {
        polling = false;
        if (pendingRefresh && !stopped) {
          pendingRefresh = false;
          void refresh();
        } else {
          schedule();
        }
      }
    }

    function forget() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      known.clear();
    }

    void refresh();
    return {
      get hadDescendants() { return hadDescendants; },
      refresh,
      forget,
      async onExit() {
        exitedAt = Date.now();
        // One immediate snapshot while descendants still name the root as
        // their parent, before Windows reparents them.
        await refresh();
      },
      async terminate() {
        stopped = true;
        if (timer) clearTimeout(timer);
        timer = null;
        try {
          // After taskkill /T succeeds, every PID in the old snapshot may
          // already be free. Only target surviving branches on the next pass.
          for (let pass = 0; pass < 3; pass++) {
            const byPid = absorb(await snapshot());
            if (!known.size) return true;
            if (pass === 2) return false;
            const roots = [...known.keys()].filter(pid => !known.has(byPid.get(pid)?.ppid));
            await Promise.allSettled(roots.map(pid => killTree(pid)));
          }
        } catch {
          return false;
        }
      },
    };
  }

  return { track };
}
