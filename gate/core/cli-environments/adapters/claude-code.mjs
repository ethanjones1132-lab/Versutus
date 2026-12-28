import { homedir } from 'node:os';
import { join } from 'node:path';

import { probeVersion } from './shared.mjs';
import { createClaudeCodeBackend } from '../backends/claude-code.mjs';
import { readClaudeEffortCatalog } from '../../usage/claude-plan.mjs';
import { createEffortReader } from '../../usage/effort.mjs';

export const claudeCodeAdapter = {
  adapterId: 'claude-code',
  adapterRevision: '1',
  supportedCliVersions: '2.1.x',
  protocolVersions: { jsonl: '1' },
  capabilities: ['chat', 'stream-json', 'mcp', 'sessions', 'tools', 'models', 'bots', 'image-input', 'file-input'],

  /**
   * Claude Code has no long-lived server: `--print` runs one process per turn
   * and exits. Its native transcript, not the process, carries continuity.
   */
  server: { transport: 'per-turn' },

  createBackend({ record, claudeHome = join(homedir(), '.claude'), permissionBridge, copies, planningOf } = {}) {
    return createClaudeCodeBackend({
      executablePath: record.executable.path,
      cwd: record.workspacePolicy?.defaultRoot,
      claudeHome,
      ...(copies ? { copies } : {}),
      ...(planningOf ? { planningOf } : {}),
      // Only the manager builds one, and only for an environment with an
      // approval inbox behind it; absent here means the CLI's own prompt.
      permissionBridge,
      readEffortLevels: createEffortReader(({ signal }) => readClaudeEffortCatalog({
        executable: record.executable?.path,
        parentEnv: process.env,
        signal,
      })),
    });
  },
  operations: {
    prompt: {
      inputSchema: { type: 'object', required: ['prompt'], properties: { prompt: { type: 'string' } } },
      risk: 'workspace_write',
      machineReadable: true,
    },
    status: {
      inputSchema: { type: 'object', properties: {} },
      risk: 'read',
      machineReadable: true,
    },
    interactive: {
      inputSchema: { type: 'object', properties: { command: { type: 'string' } } },
      risk: 'credential',
      machineReadable: false,
    },
  },
  async probe(executablePath) {
    return probeVersion(executablePath, {
      min: '2.1.0',
      maxExclusiveMajor: 3,
      protocol: 'jsonl',
      // `--probe` is not a Claude Code flag; the old handshake only "passed"
      // because exit codes were ignored. `--help` exits 0 and lists the
      // stream-json output format the backend relies on.
      handshakeArgs: ['--help'],
      handshakeExpect: /stream-json/,
    });
  },
  /**
   * Non-interactive argv per operation, read off `claude --help`: `-p` prints
   * the reply for a prompt given as the positional argument, and `--version`
   * is the call probe() already makes. Returns null for an operation that
   * needs a real terminal, so the run fails honestly instead of completing
   * empty.
   */
  runInvocation(operation, input = {}) {
    if (operation === 'status') return { args: ['--version'] };
    if (operation === 'prompt') {
      const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
      if (!prompt) return null;
      return { args: ['-p', prompt] };
    }
    return null;
  },
};
