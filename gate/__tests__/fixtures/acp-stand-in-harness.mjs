import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { acpAdapter } from '../../core/cli-environments/adapters/acp.mjs';
import { createStdioServer } from '../../core/cli-environments/stdio-server.mjs';
import { answerAcpServerRequest } from '../../core/cli-environments/acp-permissions.mjs';

export const STAND_IN = fileURLToPath(new URL('./acp-stand-in.mjs', import.meta.url));

/**
 * Start the invented ACP stand-in behind the real stdio supervisor, wired the
 * way the backend manager wires it: notifications fan out to subscribers, and
 * the agent's own requests reach `onServerRequest`.
 */
export async function connectStandIn(config = {}, { onServerRequest, turnIdleMs } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'versutus-acp-stand-in-'));
  const configPath = join(dir, 'stand-in.json');
  const logPath = join(dir, 'messages.jsonl');
  await writeFile(configPath, JSON.stringify({ ...config, logPath }), 'utf8');
  const listeners = new Set();
  const record = {
    id: 'stand-in-env',
    label: 'Stand-in Agent',
    adapterId: 'acp',
    executable: { path: process.execPath, args: [STAND_IN, configPath] },
    lifecycle: { startup: 'on_demand' },
    workspacePolicy: { defaultRoot: process.cwd() },
  };
  const server = createStdioServer({
    record,
    adapter: acpAdapter,
    onNotification: (message) => { for (const listener of listeners) listener(message); },
    onServerRequest: onServerRequest ?? (async ({ method }) => { throw new Error(`unexpected ${method}`); }),
  });
  const handle = await server.ensureRunning();
  const makeBackend = ({ record: recordOverride, ...extra } = {}) => acpAdapter.createBackend({
    rpc: handle.rpc,
    cwd: process.cwd(),
    record: recordOverride ? { ...record, ...recordOverride } : record,
    agentInfo: handle.handshakeResult,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    ...(turnIdleMs ? { turnIdleMs } : {}),
    ...extra,
  });
  const backend = makeBackend();
  let logged = '';
  return {
    backend,
    handle,
    makeBackend,
    async messages() {
      logged += await readFile(logPath, 'utf8').catch(() => '');
      return logged.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
    },
    async stop() {
      await server.stop();
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

/** The approvals shape that answers ACP permission requests, with one ruling. */
export function ruling(decision) {
  const approvals = {
    async normalize(request) { return { approvalId: 'appr-1', decision: 'pending', ...request }; },
    async waitForDecision() { return { decision }; },
    async decide() { return { decision }; },
  };
  return (request) => answerAcpServerRequest(request, { approvals, environmentId: 'stand-in-env', timeoutMs: 5_000 });
}
