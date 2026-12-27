import { spawn as nodeSpawn } from 'node:child_process';

import { createStdioJsonRpc } from '../cli-environments/jsonrpc-stdio.mjs';
import { spawnCommand } from '../cli-environments/adapters/shared.mjs';
import { createWindowsJob } from '../cli-environments/windows-job.mjs';
import { ACP_CLIENT_CAPABILITIES, ACP_PROTOCOL_VERSION } from '../cli-environments/backends/acp.mjs';
import { ACP_TOOLS, findToolPath } from '../cli-environments/acp-tools.mjs';
import { buildCliEnvironment } from '../cli-environments/process-environment.mjs';

/** The undocumented method Grok Build itself answers with plan usage. */
export const GROK_BILLING_METHOD = '_x.ai/billing';
const WEEKLY_MINUTES = 10080;
const WEEKLY_PERIOD = 'USAGE_PERIOD_TYPE_WEEKLY';

function unavailable() {
  return { id: 'grok', state: 'unavailable', limits: [] };
}

function signedOut() {
  return { id: 'grok', state: 'signed-out', limits: [] };
}

function iso(value) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  return Number.isFinite(Date.parse(value)) ? value.trim() : undefined;
}

function periodFor(period) {
  if (!period || typeof period !== 'object') return null;
  const start = iso(period.start);
  const end = iso(period.end);
  if (period.type === WEEKLY_PERIOD) {
    return { name: 'Week', minutes: WEEKLY_MINUTES, startsAt: start, resetsAt: end, key: start ?? WEEKLY_PERIOD };
  }
  // An unknown period type is only usable when it carries real dates.
  if (start && end && Date.parse(end) > Date.parse(start)) {
    const minutes = Math.round((Date.parse(end) - Date.parse(start)) / 60_000);
    return { name: 'Week', minutes, startsAt: start, resetsAt: end, key: start };
  }
  return null;
}

/**
 * Turn `_x.ai/billing`'s answer into the Usage reader's shape. Nothing is
 * inferred or scaled: a missing percent, a string, an out-of-range number, a
 * method the tool does not have, or a falling percent inside one period is
 * `unavailable`, never a number.
 */
export function parseGrokBilling(answer, { previous = null } = {}) {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return unavailable();
  if (answer.error) {
    const text = typeof answer.error.message === 'string' ? answer.error.message : '';
    if (answer.error.code === -32000 && /\b(?:sign(?:ed)?[- ]?in|auth|login|credential)\b/i.test(text)) return signedOut();
    return unavailable();
  }
  const config = answer.config;
  if (!config || typeof config !== 'object' || Array.isArray(config)) return unavailable();
  const percent = config.creditUsagePercent;
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100) return unavailable();
  const period = periodFor(config.currentPeriod);
  if (!period) return unavailable();
  // A percent that falls by more than a point inside the same period is a new
  // shape, not a refill. Never multiply it into something that looks plausible.
  if (previous && previous.key === period.key && percent < previous.percent - 1) return unavailable();
  const plan = typeof answer.subscription_tier === 'string' && answer.subscription_tier.trim()
    ? answer.subscription_tier.trim()
    : undefined;
  return {
    id: 'grok',
    state: 'ok',
    limits: [{
      id: 'grok-week',
      name: period.name,
      percent,
      minutes: period.minutes,
      ...(period.startsAt ? { startsAt: period.startsAt } : {}),
      ...(period.resetsAt ? { resetsAt: period.resetsAt } : {}),
    }],
    ...(plan ? { plan } : {}),
  };
}

/** Module memory of the last good period and percent, held for the Gate's life. */
let lastPeriod = null;

/**
 * Ask the connected Grok Build for its own plan usage over stdio, sending no
 * message. The process is started once, asked, and ended — including on abort.
 */
export async function readGrokPlan({
  listEnvironments = async () => [],
  findImpl = findToolPath,
  spawnImpl = nodeSpawn,
  parentEnv = process.env,
  platform = process.platform,
  jobFactory = () => createWindowsJob({ platform }),
  signal,
} = {}) {
  const records = await listEnvironments();
  if (!Array.isArray(records) || !records.some((record) => record?.tool === 'grok' && record.enabled !== false)) {
    return null;
  }
  const executable = await findImpl('grok', { env: parentEnv, platform });
  if (!executable) return null;
  if (signal?.aborted) return unavailable();

  const profile = ACP_TOOLS.grok;
  const { command, prefix } = spawnCommand(executable);
  const env = buildCliEnvironment(parentEnv, {}, { platform });
  let child;
  try {
    child = spawnImpl(command, [...prefix, ...profile.args], { env, windowsHide: true });
  } catch {
    return unavailable();
  }
  const job = jobFactory();
  job.add(child);
  child.on?.('error', () => {});
  let closed = false;
  let rpc = null;
  const close = async () => {
    if (closed) return;
    closed = true;
    rpc?.close();
    await job.terminate().catch(() => undefined);
  };
  const onAbort = () => { void close(); };
  signal?.addEventListener?.('abort', onAbort, { once: true });
  try {
    if (signal?.aborted) return unavailable();
    rpc = createStdioJsonRpc({ child });
    await rpc.request('initialize', {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: ACP_CLIENT_CAPABILITIES,
      clientInfo: { name: 'versutus-gate', title: 'Versutus Gate', version: '1.0.0' },
    }, { timeoutMs: 10_000 });
    const answer = await rpc.request(GROK_BILLING_METHOD, {}, { timeoutMs: 10_000 });
    const parsed = parseGrokBilling(answer, { previous: lastPeriod });
    if (parsed.state === 'ok') {
      const limit = parsed.limits[0];
      lastPeriod = { key: limit.startsAt ?? WEEKLY_PERIOD, percent: limit.percent };
    }
    return parsed;
  } catch (error) {
    if (signal?.aborted) return unavailable();
    if (error?.rpcCode === -32000) return signedOut();
    return unavailable();
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
    await close();
  }
}
