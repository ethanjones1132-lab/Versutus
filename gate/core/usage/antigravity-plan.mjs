import { spawn as nodeSpawn } from 'node:child_process';

import { spawnCommand } from '../cli-environments/adapters/shared.mjs';
import { createWindowsJob } from '../cli-environments/windows-job.mjs';
import { findToolPath } from '../cli-environments/acp-tools.mjs';
import { buildCliEnvironment } from '../cli-environments/process-environment.mjs';

const WINDOWS = {
  '5h': { name: '5 hours', minutes: 300 },
  '5-hour': { name: '5 hours', minutes: 300 },
  five_hour: { name: '5 hours', minutes: 300 },
  weekly: { name: 'Week', minutes: 10080 },
};

const GROUP_NAMES = {
  'Gemini Models': 'Gemini models',
  'Claude and GPT models': 'Claude and GPT models',
};

function unavailable() {
  return { id: 'antigravity', state: 'unavailable', limits: [] };
}

function signedOut() {
  return { id: 'antigravity', state: 'signed-out', limits: [] };
}

function iso(value) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  return Number.isFinite(Date.parse(value)) ? value.trim() : undefined;
}

function bucketLimit(bucket, group, usedKeys) {
  if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return null;
  const key = typeof bucket.id === 'string' && bucket.id.trim()
    ? bucket.id.trim()
    : `${group}-${bucket.window}`;
  if (usedKeys.has(key)) return null;
  const fraction = bucket.remaining_fraction;
  if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return null;
  const window = WINDOWS[bucket.window];
  if (!window) return null;
  const percent = Math.round((1 - fraction) * 100);
  const resetsAt = iso(bucket.reset_time);
  // A 5-hour limit that has not started reports the Unix epoch as its reset.
  const meaningfulReset = resetsAt && Date.parse(resetsAt) > Date.parse('2000-01-01T00:00:00Z')
    ? resetsAt
    : undefined;
  usedKeys.add(key);
  return {
    id: key,
    name: window.name,
    percent,
    minutes: window.minutes,
    ...(meaningfulReset ? { resetsAt: meaningfulReset } : {}),
    group,
  };
}

/**
 * Turn `agy usage --json` into the Usage reader's shape. Its two model groups
 * each carry a five-hour and a weekly limit; an unknown group keeps its own
 * name. One bad row is dropped; if no row is usable, the plan is `unavailable`.
 */
export function parseAntigravityUsage(json) {
  const groups = Array.isArray(json?.command?.data?.groups)
    ? json.command.data.groups
    : Array.isArray(json?.groups) ? json.groups : null;
  if (!groups) return unavailable();
  const usedKeys = new Set();
  const limits = [];
  for (const entry of groups) {
    if (!entry || typeof entry !== 'object' || !Array.isArray(entry.buckets)) continue;
    const rawName = typeof entry.name === 'string' ? entry.name.trim() : '';
    const group = GROUP_NAMES[rawName] ?? rawName;
    if (!group) continue;
    for (const bucket of entry.buckets) {
      const limit = bucketLimit(bucket, group, usedKeys);
      if (limit) limits.push(limit);
    }
  }
  if (limits.length === 0) return unavailable();
  return { id: 'antigravity', state: 'ok', limits };
}

/**
 * Ask the installed Antigravity CLI for its own quota without starting an
 * agent turn. Returns `null` until `agy` is connected on this PC (Task 1's
 * saved output is still pending), so the plan never shows a guessed number.
 */
export async function readAntigravityPlan({
  listEnvironments = async () => [],
  findImpl = findToolPath,
  spawnImpl = nodeSpawn,
  parentEnv = process.env,
  platform = process.platform,
  jobFactory = () => createWindowsJob({ platform }),
  signal,
} = {}) {
  const records = await listEnvironments();
  if (!Array.isArray(records) || !records.some((record) => record?.tool === 'antigravity' && record.enabled !== false)) {
    return null;
  }
  const executable = await findImpl('antigravity', { env: parentEnv, platform });
  if (!executable) return null;
  if (signal?.aborted) return unavailable();

  const { command, prefix } = spawnCommand(executable);
  const env = buildCliEnvironment(parentEnv, {}, { platform });
  let child;
  try {
    child = spawnImpl(command, [...prefix, 'usage', '--json'], { env, windowsHide: true });
  } catch {
    return unavailable();
  }
  const job = jobFactory();
  job.add(child);
  child.on?.('error', () => {});
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await job.terminate().catch(() => undefined);
  };
  const onAbort = () => { void close(); };
  signal?.addEventListener?.('abort', onAbort, { once: true });
  try {
    if (signal?.aborted) return unavailable();
    const { stdout, stderr, code } = await new Promise((resolve, reject) => {
      let out = '';
      let err = '';
      child.stdout?.on('data', (chunk) => { out += String(chunk); });
      child.stderr?.on('data', (chunk) => { err += String(chunk); });
      child.once('error', reject);
      child.once('close', (exitCode) => resolve({ stdout: out, stderr: err, code: exitCode }));
      signal?.addEventListener?.('abort', () => resolve({ stdout: out, stderr: err, code: -1 }), { once: true });
    });
    if (/\b(?:sign in|login|auth|unauthori[sz]ed)\b/i.test(stderr)) return signedOut();
    if (code !== 0 || !stdout.trim()) return unavailable();
    try {
      return parseAntigravityUsage(JSON.parse(stdout));
    } catch {
      return unavailable();
    }
  } catch {
    return unavailable();
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
    await close();
  }
}
