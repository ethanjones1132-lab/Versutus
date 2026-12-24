import { spawn as nodeSpawn } from 'node:child_process';

import { spawnCommand } from '../cli-environments/adapters/shared.mjs';
import { createStdioJsonRpc } from '../cli-environments/jsonrpc-stdio.mjs';
import { buildCliEnvironment } from '../cli-environments/process-environment.mjs';
import { createWindowsJob } from '../cli-environments/windows-job.mjs';

// A refusal that means the ChatGPT sign-in is missing. The words stay in this
// process: the plan the phone sees is only `signed-out`.
const SIGNED_OUT = /not signed in|not logged in|unauthorized|authentication|login required|\bsign in\b/i;

const NOT_A_WINDOW = new Set(['planType', 'accountId']);

/**
 * The name a person reads for a window the company sized in minutes.
 * 300 and 10080 are the two windows the live read returned; a later window
 * is named from its length.
 */
export function windowName(minutes) {
  if (!Number.isFinite(minutes)) return 'Limit';
  if (minutes === 300) return '5 hours';
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    if (days === 7) return 'Week';
    if (days === 1) return 'Day';
    return `${days} days`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? '1 hour' : `${hours} hours`;
  }
  return `${minutes} minutes`;
}

function planName(value) {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text) return undefined;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function clampPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, value));
}

function isoFromSeconds(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return undefined;
  return new Date(seconds * 1000).toISOString();
}

function windowsOf(bucket) {
  if (!bucket || typeof bucket !== 'object') return [];
  return Object.entries(bucket).filter(([key, value]) => (
    !NOT_A_WINDOW.has(key) && value && typeof value === 'object' && !Array.isArray(value)
  ));
}

function sameWindow(left, right) {
  if (!left || !right) return false;
  return left.usedPercent === right.usedPercent
    && left.resetsAt === right.resetsAt
    && left.windowDurationMins === right.windowDurationMins;
}

function limitFromWindow(id, raw) {
  const percent = clampPercent(raw?.usedPercent);
  if (percent == null) return null;
  const minutes = typeof raw.windowDurationMins === 'number' && Number.isFinite(raw.windowDurationMins)
    ? raw.windowDurationMins
    : undefined;
  const resetsAt = isoFromSeconds(raw.resetsAt);
  const startsAt = resetsAt != null && minutes != null
    ? new Date(Date.parse(resetsAt) - minutes * 60_000).toISOString()
    : undefined;
  return {
    id,
    name: windowName(minutes),
    percent,
    ...(minutes != null ? { minutes } : {}),
    ...(startsAt ? { startsAt } : {}),
    ...(resetsAt ? { resetsAt } : {}),
    out: percent >= 100,
  };
}

/**
 * The phone's view of one `account/rateLimits/read` answer.
 * `accountId` and any other field that is not a window are dropped.
 */
export function parseCodexRateLimits(payload) {
  const top = payload?.rateLimits;
  if (!top || typeof top !== 'object') {
    return { id: 'chatgpt', state: 'unavailable', limits: [] };
  }
  const limits = [];
  for (const [key, raw] of windowsOf(top)) {
    const limit = limitFromWindow(key, raw);
    if (limit) limits.push(limit);
  }
  const byId = payload?.rateLimitsByLimitId;
  if (byId && typeof byId === 'object') {
    for (const [bucketId, bucket] of Object.entries(byId)) {
      // The id that repeats the top-level windows is the same plan, not a
      // second copy. A window whose numbers differ is a further limit.
      const extras = windowsOf(bucket).filter(([key, raw]) => !sameWindow(raw, top[key]));
      for (const [key, raw] of extras) {
        const limit = limitFromWindow(`${bucketId}:${key}`, raw);
        if (limit) limits.push(limit);
      }
    }
  }
  if (limits.length === 0) return { id: 'chatgpt', state: 'unavailable', limits: [] };
  const plan = planName(top.planType);
  return { id: 'chatgpt', state: 'ok', ...(plan ? { plan } : {}), limits };
}

function signedOut(error) {
  return SIGNED_OUT.test(typeof error?.message === 'string' ? error.message : '');
}

function quiet(plan) {
  return { id: 'chatgpt', state: plan?.state === 'signed-out' ? 'signed-out' : 'unavailable', limits: [] };
}

async function ask(rpc, { handshake }) {
  if (handshake) {
    await rpc.request('initialize', {
      clientInfo: { name: 'versutus-gate', version: '1.0.0' },
    }, { timeoutMs: 15_000 });
    rpc.notify?.('initialized', {});
  }
  const result = await rpc.request('account/rateLimits/read', {}, { timeoutMs: 15_000 });
  return parseCodexRateLimits(result);
}

/**
 * Read ChatGPT's limits.
 *
 * `liveRpc` is the app-server the Gate already has up: it is asked and left
 * running. Otherwise `open` starts a short-lived one, which this function
 * always closes, including when the read fails.
 */
export async function readCodexPlan({ liveRpc, open, signal } = {}) {
  if (signal?.aborted) return quiet();
  let live = null;
  try {
    live = typeof liveRpc === 'function' ? await liveRpc() : null;
  } catch (error) {
    if (signedOut(error)) return quiet({ state: 'signed-out' });
    return quiet();
  }
  if (live) {
    try {
      return await ask(live, { handshake: false });
    } catch (error) {
      if (signedOut(error)) return quiet({ state: 'signed-out' });
      return quiet();
    }
  }
  const session = await open();
  let closed = false;
  const close = () => {
    if (closed) return undefined;
    closed = true;
    return session?.close?.();
  };
  const onAbort = () => { void close(); };
  signal?.addEventListener?.('abort', onAbort, { once: true });
  try {
    if (signal?.aborted) return quiet();
    return await ask(session.rpc, { handshake: true });
  } catch (error) {
    if (signedOut(error)) return quiet({ state: 'signed-out' });
    return quiet();
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
    await close();
  }
}

/**
 * A Codex app-server that exists only for this read.
 * The child's environment is the Gate's cleaned one: no key inherited.
 * `close` kills the process tree.
 */
export async function openShortLivedCodex({
  record,
  spawnImpl = nodeSpawn,
  parentEnv = {},
  platform = process.platform,
  jobFactory = () => createWindowsJob({ platform }),
} = {}) {
  const executable = record?.executable?.path;
  if (typeof executable !== 'string' || !executable) {
    throw new Error('codex executable is missing');
  }
  const { command, prefix } = spawnCommand(executable);
  const env = buildCliEnvironment(parentEnv, {}, { platform });
  const child = spawnImpl(command, [...prefix, 'app-server'], {
    cwd: record.workspacePolicy?.defaultRoot,
    env,
    windowsHide: true,
  });
  const job = jobFactory();
  job.add(child);
  const rpc = createStdioJsonRpc({ child });
  let closed = false;
  return {
    rpc,
    async close() {
      if (closed) return;
      closed = true;
      try { rpc.close?.(); } catch { /* already gone */ }
      await job.terminate().catch(() => undefined);
    },
  };
}
