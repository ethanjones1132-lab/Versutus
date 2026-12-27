import { spawn as nodeSpawn } from 'node:child_process';
import { access } from 'node:fs/promises';

import { spawnCommand } from './shared.mjs';
import { createStdioJsonRpc } from '../jsonrpc-stdio.mjs';
import { ACP_CLIENT_CAPABILITIES, ACP_PROTOCOL_VERSION, createAcpBackend } from '../backends/acp.mjs';
import { ACP_TOOLS } from '../acp-tools.mjs';
import { forbiddenAcpArg } from '../schema.mjs';

/** The `initialize` request every ACP connection opens with. */
export const ACP_INITIALIZE = Object.freeze({
  method: 'initialize',
  params: {
    protocolVersion: ACP_PROTOCOL_VERSION,
    clientCapabilities: ACP_CLIENT_CAPABILITIES,
    clientInfo: { name: 'versutus-gate', title: 'Versutus Gate', version: '1.0.0' },
  },
});

/**
 * The arguments an environment starts with. A known tool profile owns its
 * exact argv; every other ACP record may name its own, but no argv anywhere
 * may turn the agent's permission prompts off.
 */
export function acpArgs(record) {
  const profile = isAcpToolRecord(record) ? ACP_TOOLS[record.tool] : null;
  const args = profile ? [...profile.args] : (Array.isArray(record?.executable?.args) ? record.executable.args.map(String) : []);
  const forbidden = forbiddenAcpArg(args);
  if (forbidden) {
    throw new Error(`approval-skipping argument "${forbidden}" is not allowed`);
  }
  return args;
}

function isAcpToolRecord(record) {
  return Boolean(record?.tool && Object.hasOwn(ACP_TOOLS, record.tool));
}

const PROBE_TIMEOUT_MS = 20_000;

/**
 * Prove an ACP agent speaks the protocol: start it, send `initialize`, read
 * the answer, stop it. There is no version flag every ACP agent shares, so the
 * handshake is the probe — the same call the backend manager makes when it
 * starts the agent for real.
 */
export async function probeAcpAgent(executablePath, {
  record,
  spawnImpl = nodeSpawn,
  timeoutMs = PROBE_TIMEOUT_MS,
} = {}) {
  try {
    await access(executablePath);
  } catch {
    return { state: 'not_installed', executablePath, message: 'executable not found' };
  }
  const { command, prefix } = spawnCommand(executablePath);
  let child;
  try {
    child = spawnImpl(command, [...prefix, ...acpArgs(record)], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      ...(record?.workspacePolicy?.defaultRoot ? { cwd: record.workspacePolicy.defaultRoot } : {}),
    });
  } catch (error) {
    return { state: 'degraded', executablePath, message: `executable not runnable: ${error?.code ?? error?.message}` };
  }
  const spawnFailed = new Promise((_, reject) => {
    child.on('error', (error) => reject(new Error(`executable not runnable: ${error?.code ?? error?.message}`)));
  });
  const rpc = createStdioJsonRpc({ child });
  try {
    const result = await Promise.race([
      rpc.request(ACP_INITIALIZE.method, ACP_INITIALIZE.params, { timeoutMs }),
      spawnFailed,
    ]);
    if (!Number.isInteger(result?.protocolVersion)) {
      return {
        state: 'degraded',
        executablePath,
        protocol: 'acp',
        message: 'the agent answered initialize without a protocolVersion — check its ACP flag (for example --acp or acp)',
      };
    }
    if (result.protocolVersion !== ACP_PROTOCOL_VERSION) {
      return {
        state: 'incompatible',
        executablePath,
        protocol: 'acp',
        protocolVersion: String(result.protocolVersion),
        message: `the agent speaks ACP version ${result.protocolVersion}; this Gate speaks ${ACP_PROTOCOL_VERSION}`,
      };
    }
    return {
      state: 'ready',
      executablePath,
      cliVersion: typeof result.agentInfo?.version === 'string' ? result.agentInfo.version : undefined,
      protocol: 'acp',
      protocolVersion: String(ACP_PROTOCOL_VERSION),
    };
  } catch (error) {
    return {
      state: 'degraded',
      executablePath,
      protocol: 'acp',
      message: `ACP handshake failed: ${error?.message ?? error}`,
    };
  } finally {
    rpc.close();
    try { child.kill(); } catch { /* already gone */ }
  }
}

/**
 * Any Agent Client Protocol agent (ADR 0017). The record names the executable
 * and the arguments that start it in ACP mode — `gemini --experimental-acp`,
 * `goose acp`, `kimi --acp` — so one adapter serves every one of them.
 */
export const acpAdapter = {
  adapterId: 'acp',
  adapterRevision: '1',
  supportedCliVersions: `ACP protocol ${ACP_PROTOCOL_VERSION}`,
  protocolVersions: { acp: String(ACP_PROTOCOL_VERSION) },
  capabilities: ['chat', 'sessions', 'tools', 'bots', 'image-input', 'file-input'],

  /** One long-lived agent process per environment, spoken to over stdio. */
  server: {
    transport: 'stdio',
    args: (record) => acpArgs(record),
    handshake: ACP_INITIALIZE,
  },

  createBackend(options = {}) {
    return createAcpBackend(options);
  },

  // ACP has no one-shot "run this and exit" mode every agent shares, so
  // agentic runs stay with the runtimes that have one. Chat is the surface.
  operations: {},

  async probe(executablePath, { record } = {}) {
    return probeAcpAgent(executablePath, { record });
  },

  runInvocation() {
    return null;
  },
};
