import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

import { forbiddenAcpArg, validateCliEnvironmentRegistration } from './schema.mjs';

/**
 * Profiles for the two ACP tools Versutus connects without a path/arguments
 * form. Each profile owns its exact argv, its asking mode, its own sign-in
 * command and where its executable can be found. Neither profile ever edits
 * the program's own settings or reads its sign-in files.
 *
 * Never pass a permission-skipping flag or mode here or accept one from a
 * record, a request or an environment variable.
 */
export { forbiddenAcpArg };

function signedOutError(error) {
  const code = error?.rpcCode ?? error?.code;
  const text = typeof error?.message === 'string' ? error.message : '';
  if (code === -32000 && /\b(?:sign(?:ed)?[- ]?in|auth|login|credential|unauthori[sz]ed)\b/i.test(text)) return true;
  return /\b(?:not (?:logged|signed) in|please run [`']?(?:grok|agy) login|sign in (?:first|again)|authentication required)\b/i.test(text);
}

export const ACP_TOOLS = Object.freeze({
  grok: {
    label: 'Grok Build',
    description: 'xAI’s coding agent on this computer',
    executableNames: ['grok.exe', 'grok'],
    args: Object.freeze(['--permission-mode', 'default', 'agent', '--no-leader', 'stdio']),
    sessionMeta: Object.freeze({ yoloMode: false, autoMode: false }),
    mode: 'default',
    // The trial of 2026-12-30 (scripts/spikes/acp-asks.mjs, Grok 1.0.116): it
    // asked before an edit and before a command that writes a file, and ran a
    // harmless `echo` unasked. An unasked edit, delete or move still stops it.
    executeAllowedUnasked: true,
    find(env = process.env, platform = process.platform) {
      return pathCandidates(['grok.exe', 'grok'], env, platform, [
        join(homedir(), '.grok', 'bin', 'grok.exe'),
        join(homedir(), '.grok', 'bin', 'grok'),
      ]);
    },
    minVersion: null,
    installCommand: Object.freeze({
      win32: 'irm https://x.ai/cli/install.ps1 | iex',
      posix: 'curl -fsSL https://x.ai/cli/install.sh | bash',
    }),
    signInCommand: 'grok login',
    signedOut: signedOutError,
  },
  antigravity: {
    label: 'Antigravity',
    description: 'Google’s coding agent on this computer. Each chat is on Planning or Auto',
    executableNames: ['agy.exe', 'agy'],
    args: Object.freeze(['acp']),
    sessionMeta: Object.freeze({ yoloMode: false, autoMode: false }),
    // In `default`, agy 1.6.6 edits files in its folder without asking, and
    // applies no permission rule that would make it (trial, 2026-12-30). So it
    // has no Ask: a chat is on Planning (`plan`, where the one file it wrote
    // unasked was its own plan note) or on Auto, where the Gate approves what
    // `default` asks about.
    mode: 'plan',
    chatModes: Object.freeze({ planning: 'plan', auto: 'default' }),
    // agy 1.6.6 writes this in front of a Planning message when it replays one.
    planCommand: '/plan',
    scratchDirs: Object.freeze([join(homedir(), '.gemini', 'antigravity-cli', 'brain')]),
    find(env = process.env, platform = process.platform) {
      const local = env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
      return pathCandidates(['agy.exe', 'agy'], env, platform, [
        join(local, 'agy', 'bin', 'agy.exe'),
        join(homedir(), '.local', 'bin', 'agy'),
      ]);
    },
    minVersion: '1.5.22',
    installCommand: Object.freeze({
      win32: 'irm https://antigravity.google/cli/install.ps1 | iex',
      posix: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    }),
    signInCommand: 'agy login',
    signedOut: signedOutError,
  },
});

export function isAcpTool(value) {
  return typeof value === 'string' && Object.hasOwn(ACP_TOOLS, value);
}

export function installCommandFor(tool, platform = process.platform) {
  const pair = ACP_TOOLS[tool]?.installCommand;
  if (!pair) return '';
  return platform === 'win32' ? pair.win32 : pair.posix;
}

export function platformCommand(windows, posix, platform = process.platform) {
  return platform === 'win32' ? windows : posix;
}

function pathCandidates(names, env, platform, fallbacks) {
  const seen = new Set();
  const out = [];
  const pathValue = typeof env?.PATH === 'string' ? env.PATH : (typeof env?.Path === 'string' ? env.Path : '');
  const dirs = pathValue.split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = join(dir, name);
      if (!seen.has(candidate)) { seen.add(candidate); out.push(candidate); }
    }
  }
  for (const candidate of fallbacks) {
    if (platform === 'win32' && !candidate.endsWith('.exe')) continue;
    if (!seen.has(candidate)) { seen.add(candidate); out.push(candidate); }
  }
  return out;
}

/** First existing candidate, checking PATH before the maker's known folder. */
export async function findToolPath(tool, { env = process.env, platform = process.platform, accessImpl = access } = {}) {
  const profile = ACP_TOOLS[tool];
  if (!profile) return null;
  for (const candidate of profile.find(env, platform)) {
    try {
      await accessImpl(candidate);
      return candidate;
    } catch { /* keep looking */ }
  }
  return null;
}

/** `1.5.22` or later; an unparseable version is not assumed to be new enough. */
export function versionAtLeast(version, minVersion) {
  if (!minVersion) return true;
  const have = String(version ?? '').match(/\d+(?:\.\d+)*/);
  if (!have) return false;
  const left = have[0].split('.').map(Number);
  const right = minVersion.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const a = left[i] ?? 0;
    const b = right[i] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

/** A valid environment record the Connect button writes, with no args of its own. */
export function profileRecord(tool, executablePath, { defaultRoot = process.cwd(), id } = {}) {
  const profile = ACP_TOOLS[tool];
  if (!profile) throw new Error(`unknown coding tool "${tool}"`);
  return {
    schemaVersion: 1,
    kind: 'cli-environment',
    id: id ?? `${tool}-local`,
    label: profile.label,
    adapterId: 'acp',
    tool,
    executable: { path: executablePath },
    protocolPreference: ['acp'],
    versionPolicy: { supported: 'ACP protocol 1', adapterRevision: '1' },
    providerRefs: [],
    workspacePolicy: {
      roots: [defaultRoot],
      defaultRoot,
      defaultSandbox: 'workspace_write',
      allowAdditionalRoots: false,
    },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 900, maxConcurrentRuns: 1, maxRunSeconds: 600 },
    enabled: true,
  };
}

/**
 * Check a short-lived ACP handshake for sign-in and the tool's own report of
 * its permission mode. `session/new` is a list/handshake read, not a message.
 * `approvesAll` is only set when the program itself reports it in a form the
 * Gate has proven means approvals are off; until then, leave it out.
 */
export async function inspectTool(tool, executablePath, { spawnImpl, probe, openSession } = {}) {
  const profile = ACP_TOOLS[tool];
  const handshake = probe
    ? await probe(executablePath, profile)
    : await (await import('./adapters/acp.mjs')).probeAcpAgent(executablePath, {
      record: profileRecord(tool, executablePath),
      spawnImpl,
    });
  if (handshake.state === 'signed-out' || profile.signedOut(new Error(handshake.message ?? ''))) {
    return { state: 'signed-out', signInCommand: profile.signInCommand, version: handshake.cliVersion };
  }
  if (!versionAtLeast(handshake.cliVersion, profile.minVersion)) {
    return { state: 'old', version: handshake.cliVersion };
  }
  if (handshake.state !== 'ready') {
    return { state: 'missing', version: handshake.cliVersion };
  }
  let sessionAnswer = null;
  if (openSession) {
    try {
      sessionAnswer = await openSession(executablePath, profile);
    } catch (error) {
      if (profile.signedOut(error)) {
        return { state: 'signed-out', signInCommand: profile.signInCommand, version: handshake.cliVersion };
      }
    }
  }
  // Task 1 has not proven which field in `_meta["x.ai/sessionConfig"]` means
  // "approves everything", so no profile claims `approvesAll` until then.
  void sessionAnswer;
  return { state: 'found', version: handshake.cliVersion };
}

/**
 * What the Coding tools page lists for both tools.
 * `connected` means an enabled environment record already has `tool`.
 */
export async function detectCodingTools({
  records = [],
  env = process.env,
  platform = process.platform,
  inspect = inspectTool,
  accessImpl = access,
} = {}) {
  const tools = [];
  for (const [tool, profile] of Object.entries(ACP_TOOLS)) {
    const connected = records.some((record) => record?.tool === tool && record.enabled !== false);
    if (connected) {
      tools.push({ tool, label: profile.label, state: 'connected' });
      continue;
    }
    const executablePath = await findToolPath(tool, { env, platform, accessImpl });
    if (!executablePath) {
      tools.push({ tool, label: profile.label, state: 'missing', installCommand: installCommandFor(tool, platform) });
      continue;
    }
    const inspected = await inspect(tool, executablePath);
    tools.push({
      tool,
      label: profile.label,
      state: inspected.state,
      ...(inspected.state === 'missing' || inspected.state === 'old'
        ? { installCommand: installCommandFor(tool, platform) }
        : {}),
      ...(inspected.state === 'signed-out' ? { signInCommand: profile.signInCommand } : {}),
      ...(inspected.approvesAll ? { approvesAll: true } : {}),
    });
  }
  return { tools };
}

/** Validate a record a Connect request built before it is written to the store. */
export function assertSafeProfileRecord(record) {
  if (record.tool !== undefined && !isAcpTool(record.tool)) {
    return { ok: false, errors: [{ field: 'tool', message: 'must be "grok" or "antigravity"' }] };
  }
  if (record.tool && record.adapterId !== 'acp') {
    return { ok: false, errors: [{ field: 'tool', message: 'is only allowed with the acp adapter' }] };
  }
  if (record.tool && record.executable?.args !== undefined) {
    return { ok: false, errors: [{ field: 'executable.args', message: 'the tool profile owns the start arguments' }] };
  }
  const forbidden = forbiddenAcpArg(record.executable?.args);
  if (forbidden) {
    return { ok: false, errors: [{ field: 'executable.args', message: `approval-skipping argument "${forbidden}" is not allowed` }] };
  }
  return validateCliEnvironmentRegistration(record);
}
