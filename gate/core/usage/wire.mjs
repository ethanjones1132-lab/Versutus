import { readClaudePlan } from './claude-plan.mjs';
import { openShortLivedCodex, readCodexPlan } from './codex-plan.mjs';
import { createUsageHistory } from './history.mjs';
import { readOpenCodePlan } from './opencode-plan.mjs';
import { readGrokPlan } from './grok-plan.mjs';
import { readAntigravityPlan } from './antigravity-plan.mjs';
import { createUsageService } from './service.mjs';

function ownKey(env) {
  const value = env?.OPENCODE_API_KEY;
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

async function firstEnabled(listEnvironments, adapterId) {
  const records = await listEnvironments();
  if (!Array.isArray(records)) return null;
  return records.find((record) => record?.adapterId === adapterId && record.enabled !== false) ?? null;
}

/**
 * The Gate's readers: ChatGPT on the Codex connection that is already up, or
 * a short-lived one; Claude through its own executable; OpenCode Go with the
 * key from the Gate's environment or the OpenCode environment's own binding.
 * A plan with no tool configured is left off.
 */
export function createGateUsageService({
  gateHome,
  listEnvironments = async () => [],
  liveCodexRpc = () => null,
  credentialsFor = async () => ({}),
  spawnImpl,
  fetchImpl,
  parentEnv = {},
  platform = process.platform,
  now,
  jobFactory,
  history = createUsageHistory({ gateHome, now }),
  timeoutMs,
  cacheMs,
  freshMinMs,
} = {}) {
  const readers = {
    async chatgpt({ signal } = {}) {
      const record = await firstEnabled(listEnvironments, 'codex');
      if (!record) return null;
      return readCodexPlan({
        signal,
        liveRpc: async () => (await liveCodexRpc(record.id)) ?? null,
        open: () => openShortLivedCodex({
          record,
          spawnImpl,
          parentEnv,
          platform,
          ...(jobFactory ? { jobFactory } : {}),
        }),
      });
    },
    async claude({ signal } = {}) {
      const record = await firstEnabled(listEnvironments, 'claude-code');
      if (!record) return null;
      return readClaudePlan({
        executable: record.executable?.path,
        spawnImpl,
        parentEnv,
        platform,
        signal,
        ...(jobFactory ? { jobFactory } : {}),
      });
    },
    async 'opencode-go'({ signal } = {}) {
      let apiKey = ownKey(parentEnv);
      if (!apiKey) {
        const record = await firstEnabled(listEnvironments, 'opencode');
        if (record) {
          try {
            const credentials = await credentialsFor(record.id);
            apiKey = ownKey(credentials);
          } catch {
            apiKey = '';
          }
        }
      }
      if (!apiKey) return null;
      return readOpenCodePlan({ apiKey, fetchImpl, signal });
    },
    async grok({ signal } = {}) {
      return readGrokPlan({
        signal,
        listEnvironments,
        spawnImpl,
        parentEnv,
        platform,
        ...(jobFactory ? { jobFactory } : {}),
      });
    },
    async antigravity({ signal } = {}) {
      return readAntigravityPlan({
        signal,
        listEnvironments,
        spawnImpl,
        parentEnv,
        platform,
        ...(jobFactory ? { jobFactory } : {}),
      });
    },
  };

  return createUsageService({
    readers,
    history,
    now,
    ...(timeoutMs != null ? { timeoutMs } : {}),
    ...(cacheMs != null ? { cacheMs } : {}),
    ...(freshMinMs != null ? { freshMinMs } : {}),
  });
}
