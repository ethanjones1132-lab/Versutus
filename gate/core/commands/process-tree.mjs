import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);

const SNAPSHOT_SCRIPT = `$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
@(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, CreationDate | ConvertTo-Json -Compress)`;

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
  pollMs = 750,
} = {}) {
  function track(rootPid) {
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
    let rootExited = false;
    let polling = false;
    let pendingRefresh = false;
    let timer = null;
    let hadDescendants = false;

    function schedule() {
      if (stopped || timer) return;
      timer = setTimeout(() => {
        timer = null;
        void refresh();
      }, pollMs);
      timer.unref?.();
    }

    function absorb(rows) {
      if (rootStarted === undefined) rootStarted = rows.find((row) => row.pid === rootPid)?.started;
      const byPid = new Map(rows.map((row) => [row.pid, row]));
      const alive = new Set();
      for (const [pid, started] of [...known]) {
        const row = byPid.get(pid);
        if (!row || (started && row.started && row.started !== started)) {
          // Gone, or the pid now belongs to a different process.
          known.delete(pid);
        } else {
          alive.add(pid);
        }
      }
      if (rootStarted && !known.has(rootPid) && byPid.get(rootPid)?.started === rootStarted) {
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
          if (row.ppid !== parent || seen.has(row.pid)) continue;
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
        absorb(await snapshot());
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
        rootExited = true;
        // One immediate snapshot while descendants still name the root as
        // their parent, before Windows reparents them.
        await refresh();
      },
      async terminate() {
        stopped = true;
        if (timer) clearTimeout(timer);
        timer = null;
        let byPid;
        try {
          byPid = absorb(await snapshot());
        } catch {
          // Without a fresh snapshot no pid is safe to taskkill.
          return;
        }
        const targets = [...known].filter(([pid, started]) => {
          const row = byPid.get(pid);
          if (!row) return false;
          if (pid === rootPid && rootExited) return Boolean(rootStarted && row.started === rootStarted);
          return !started || !row.started || row.started === started;
        }).map(([pid]) => pid);
        for (const pid of targets) {
          try { await killTree(pid); } catch { /* already gone */ }
        }
        try {
          const after = await snapshot();
          absorb(after);
          const remaining = [...known].filter(([pid]) => after.some((row) => row.pid === pid));
          for (const pid of remaining) {
            try { await killTree(pid); } catch { /* already gone */ }
          }
        } catch { /* nothing more we can verify */ }
      },
    };
  }

  return { track };
}
