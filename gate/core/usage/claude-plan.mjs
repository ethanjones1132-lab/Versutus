import { spawn as nodeSpawn } from 'node:child_process';

import { spawnCommand } from '../cli-environments/adapters/shared.mjs';
import { buildCliEnvironment } from '../cli-environments/process-environment.mjs';
import { createWindowsJob } from '../cli-environments/windows-job.mjs';

// Status-line docs: used_percentage is 0 to 100, resets_at is unix seconds.
// The header `utilization` is 0 to 1. The scale is the field's, never the number's size.
const PERCENT_FIELDS = ['used_percentage', 'used_percent', 'usedPercent'];

const WINDOWS = {
  five_hour: { name: '5 hours', minutes: 300 },
  seven_day: { name: 'Week', minutes: 7 * 24 * 60 },
};

const ARGS = [
  '-p',
  '--input-format', 'stream-json',
  '--output-format', 'stream-json',
  '--verbose',
  '--no-session-persistence',
];

function blank(kind) {
  return { id: 'claude', state: kind === 'signed-out' ? 'signed-out' : 'unavailable', limits: [] };
}

function clampPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, value));
}

function planName(value) {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text) return undefined;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function limitName(key) {
  if (WINDOWS[key]) return WINDOWS[key].name;
  const words = String(key).replace(/[_-]+/g, ' ').trim();
  if (!words) return 'Limit';
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function percentOf(entry) {
  for (const field of PERCENT_FIELDS) {
    const percent = clampPercent(entry[field]);
    if (percent != null) return percent;
  }
  // Documented on the unified rate-limit header as a fraction.
  if (typeof entry.utilization === 'number') return clampPercent(entry.utilization * 100);
  return null;
}

function resetsAtOf(entry) {
  const value = entry.resets_at ?? entry.resetsAt;
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value * 1000).toISOString();
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return undefined;
}

function limitFrom(id, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const percent = percentOf(raw);
  if (percent == null) return null;
  const minutes = WINDOWS[id]?.minutes;
  const resetsAt = resetsAtOf(raw);
  const startsAt = resetsAt && minutes != null
    ? new Date(Date.parse(resetsAt) - minutes * 60_000).toISOString()
    : undefined;
  const status = typeof raw.status === 'string' ? raw.status : '';
  return {
    id,
    name: limitName(id),
    percent,
    ...(minutes != null ? { minutes } : {}),
    ...(startsAt ? { startsAt } : {}),
    ...(resetsAt ? { resetsAt } : {}),
    out: percent >= 100 || status === 'rate_limited' || status === 'rejected',
  };
}

/**
 * The phone's view of a get_usage answer.
 * Signed out is the shape this PC returned. A signed-in answer is accepted
 * only where a documented field carries the percent.
 */
export function parseClaudeUsage(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return blank();
  const source = payload.rate_limits;
  if (source == null) {
    if (payload.subscription_type == null && payload.rate_limits_available === false) {
      return blank('signed-out');
    }
    return blank();
  }
  if (typeof source !== 'object') return blank();
  const limits = [];
  for (const [id, raw] of Object.entries(source)) {
    const limit = limitFrom(id, raw);
    if (limit) limits.push(limit);
  }
  if (limits.length === 0) return blank();
  const plan = planName(payload.subscription_type);
  return { id: 'claude', state: 'ok', ...(plan ? { plan } : {}), limits };
}

function controlLine(requestId, request) {
  return `${JSON.stringify({ type: 'control_request', request_id: requestId, request })}\n`;
}

/**
 * Read stdout lines and resolve the control response for one request id.
 * Other lines are ignored. Nothing from them is kept.
 */
function waitForResponse(child, requestId, signal) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener?.('abort', onAbort);
      child.stdout?.removeListener?.('data', onData);
      fn(value);
    };
    const onAbort = () => finish(reject, Object.assign(new Error('aborted'), { name: 'AbortError' }));
    const onData = (chunk) => {
      buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message?.type !== 'control_response') continue;
        if (message.response?.request_id !== requestId) continue;
        finish(resolve, message);
        return;
      }
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener?.('abort', onAbort, { once: true });
    child.stdout?.on?.('data', onData);
    child.once?.('exit', () => finish(reject, new Error('claude exited')));
    child.once?.('error', () => finish(reject, new Error('claude failed to start')));
  });
}

/**
 * Ask the installed Claude Code for plan limits and send it no message.
 * The child inherits the Gate's cleaned environment, and its tree is killed
 * on the way out, including when the read is aborted.
 */
export async function readClaudePlan({
  executable = 'claude',
  spawnImpl = nodeSpawn,
  parentEnv = {},
  platform = process.platform,
  jobFactory = () => createWindowsJob({ platform }),
  signal,
} = {}) {
  if (signal?.aborted) return blank();
  if (typeof executable !== 'string' || !executable) return blank();
  const { command, prefix } = spawnCommand(executable);
  const env = buildCliEnvironment(parentEnv, {}, { platform });
  let child;
  try {
    child = spawnImpl(command, [...prefix, ...ARGS], { env, windowsHide: true });
  } catch {
    return blank();
  }
  const job = jobFactory();
  job.add(child);
  // A missing executable reports 'error' and, with no listener, takes the
  // process down. The wait below also listens; this one covers the gap
  // before that wait is attached.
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
    if (signal?.aborted) return blank();
    const initId = 'usage-init';
    child.stdin.write(controlLine(initId, { subtype: 'initialize' }));
    const init = await waitForResponse(child, initId, signal);
    if (init?.response?.subtype === 'error') return blank();
    const usageId = 'usage-read';
    child.stdin.write(controlLine(usageId, { subtype: 'get_usage' }));
    const usage = await waitForResponse(child, usageId, signal);
    if (usage?.response?.subtype === 'error') return blank();
    const payload = usage?.response?.response;
    return parseClaudeUsage(payload);
  } catch {
    return blank();
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
    await close();
  }
}

/**
 * The models Claude names on initialize, including supportedEffortLevels.
 * One control request and no message. The child is always closed.
 */
export async function readClaudeEffortCatalog({
  executable = 'claude',
  spawnImpl = nodeSpawn,
  parentEnv = {},
  platform = process.platform,
  jobFactory = () => createWindowsJob({ platform }),
  signal,
} = {}) {
  if (signal?.aborted) return [];
  if (typeof executable !== 'string' || !executable) return [];
  const { command, prefix } = spawnCommand(executable);
  const env = buildCliEnvironment(parentEnv, {}, { platform });
  let child;
  try {
    child = spawnImpl(command, [...prefix, ...ARGS], { env, windowsHide: true });
  } catch {
    return [];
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
    if (signal?.aborted) return [];
    const initId = 'effort-init';
    child.stdin.write(controlLine(initId, { subtype: 'initialize' }));
    const init = await waitForResponse(child, initId, signal);
    if (init?.response?.subtype === 'error') return [];
    const models = init?.response?.response?.models;
    return Array.isArray(models) ? models : [];
  } catch {
    return [];
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
    await close();
  }
}
