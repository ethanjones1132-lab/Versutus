import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';

export function parseSemver(version) {
  const match = String(version).trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

export function versionInRange(version, min, maxExclusiveMajor) {
  const parsed = parseSemver(version);
  const floor = parseSemver(min);
  if (!parsed || !floor) return false;
  if (parsed.major !== floor.major) return parsed.major > floor.major && parsed.major < maxExclusiveMajor;
  if (parsed.minor !== floor.minor) return parsed.minor >= floor.minor;
  return parsed.patch >= floor.patch;
}

export function spawnCommand(executablePath) {
  if (executablePath.endsWith('.mjs')) {
    return { command: process.execPath, prefix: [executablePath] };
  }
  return { command: executablePath, prefix: [] };
}

// How long a killed command gets to let go of its pipes before we stop waiting.
const END_TREE_WAIT_MS = 8_000;

/**
 * End a command and everything it started, and wait for it to be gone. On
 * Windows `child.kill()` leaves the grandchildren running (and writing).
 */
function endTree(child, spawnImpl) {
  return new Promise((done) => {
    const bound = setTimeout(done, END_TREE_WAIT_MS);
    child.once('close', () => {
      clearTimeout(bound);
      done();
    });
    // Already gone, with something still holding its pipes: its pid may now be
    // another process's, so there is no tree to name. Wait, bounded, for close.
    if (child.exitCode != null || child.signalCode != null) return;
    if (process.platform !== 'win32' || !child.pid) {
      child.kill('SIGKILL');
      return;
    }
    spawnImpl('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      .on('error', () => child.kill());
  });
}

/**
 * Run a CLI to completion. Resolves with { code, stdout, stderr } whatever the
 * exit code -- callers that need a verdict (probeVersion) judge `code`
 * themselves -- and rejects only on spawn failure or timeout.
 */
export async function runCli(executablePath, args, { timeoutMs = 5000, spawnImpl = spawn, input, signal, killTree = false } = {}) {
  // executablePath is a single literal filesystem path: spawnCommand/spawn use
  // it unsplit, so the existence check must too. Splitting on spaces rejected
  // valid `C:\Program Files\...` (or `/usr/local/...`) binaries as not runnable.
  await access(executablePath);
  signal?.throwIfAborted();
  const { command, prefix } = spawnCommand(executablePath);
  return new Promise((resolve, reject) => {
    // stdin is never written; an open pipe would park a CLI that reads to EOF.
    const child = spawnImpl(command, [...prefix, ...args], {
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true,
      ...(signal ? { signal } : {}),
    });
    const stdout = [];
    const stderr = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      const error = new Error('cli probe timed out');
      if (!killTree) {
        child.kill();
        reject(error);
        return;
      }
      timedOut = true;
      void endTree(child, spawnImpl).then(() => reject(error));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return;
      resolve({
        code,
        stdout: Buffer.concat(stdout).toString('utf8').trim(),
        stderr: Buffer.concat(stderr).toString('utf8').trim(),
      });
    });
    if (input !== undefined) {
      child.stdin.on('error', () => { /* child exit is the authoritative result */ });
      child.stdin.end(input);
    }
  });
}

/** First stderr line (else stdout), bounded, for a probe failure message. */
function probeOutput(result) {
  const text = (result?.stderr || result?.stdout || '').trim();
  const line = text.split(/\r?\n/).find((entry) => entry.trim()) ?? '';
  return line.length > 300 ? `${line.slice(0, 300)}…` : line;
}

function exitFailure(what, result) {
  const detail = probeOutput(result);
  return `${what} exited with code ${result?.code ?? 'null'}${detail ? `: ${detail}` : ''}`;
}

// Hermes takes 4 to 7 s for `--version` on a busy PC. Two checks at this limit
// still answer inside the phone's 30 s request.
const PROBE_TIMEOUT_MS = 12_000;

export async function probeVersion(executablePath, {
  min,
  maxExclusiveMajor,
  protocol,
  handshakeArgs,
  // Optional: output the handshake must contain to prove the protocol, for a
  // handshake (a --help) whose exit code alone only proves the CLI runs.
  handshakeExpect,
  runCliImpl = runCli,
}) {
  try {
    await access(executablePath.endsWith('.mjs') ? executablePath : executablePath);
  } catch {
    return { state: 'not_installed', executablePath, message: 'executable not found' };
  }

  let versionResult;
  let versionError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      versionResult = await runCliImpl(executablePath, ['--version'], { timeoutMs: PROBE_TIMEOUT_MS });
      versionError = null;
      break;
    } catch (error) {
      versionError = error;
      // Spawn errors carry a code. A transient resource failure is not
      // evidence that the operator's CLI is absent; give it one retry.
      if (attempt === 0 && error?.code) continue;
      break;
    }
  }
  if (versionError) {
    // Still failing after the retry: the CLI is installed (it passed `access`
    // above) but this box could not launch it, so it is not a missing install.
    // `degraded` is the state the Environments screen and the phone's run
    // failure copy already understand, so the operator is told what broke
    // instead of being sent to reinstall a CLI that is present.
    const reason = versionError.code
      ? `spawn failed with ${versionError.code}`
      : (versionError.message || 'spawn failed');
    return {
      state: 'degraded',
      executablePath,
      message: `executable not runnable: ${reason} at ${executablePath}`,
    };
  }
  // A version line printed by a command that then failed is not a working CLI.
  if (versionResult.code !== 0) {
    return {
      state: 'not_installed',
      executablePath,
      message: `executable not runnable: ${exitFailure('--version', versionResult)}`,
    };
  }

  // CLIs decorate their version line differently — `1.17.9`,
  // `codex-cli 0.147.0`, `2.1.140 (Claude Code)`. Taking the last whitespace
  // token parsed Claude's as "Code)"; take the first semver anywhere instead.
  const version = versionResult.stdout.match(/\d+\.\d+\.\d+/)?.[0];
  if (!versionInRange(version, min, maxExclusiveMajor)) {
    return {
      state: 'incompatible',
      executablePath,
      cliVersion: version,
      message: `unsupported CLI version ${version}`,
    };
  }

  // The handshake is judged by its exit code, not just by having run: `hermes
  // --acp --probe` exits 2 with "unrecognized arguments" on 0.19, and treating
  // that as success reported a backend `ready` that could not do the protocol.
  let handshake;
  try {
    handshake = await runCliImpl(executablePath, handshakeArgs, { timeoutMs: PROBE_TIMEOUT_MS });
  } catch (error) {
    return {
      state: 'degraded',
      executablePath,
      cliVersion: version,
      protocol,
      message: error.message,
    };
  }
  if (handshake.code !== 0) {
    return {
      state: 'degraded',
      executablePath,
      cliVersion: version,
      protocol,
      message: `protocol probe failed: ${exitFailure(handshakeArgs.join(' '), handshake)}`,
      ...(handshake.stderr ? { stderr: probeOutput({ stderr: handshake.stderr }) } : {}),
    };
  }
  if (handshakeExpect && !handshakeExpect.test(`${handshake.stdout ?? ''}\n${handshake.stderr ?? ''}`)) {
    return {
      state: 'degraded',
      executablePath,
      cliVersion: version,
      protocol,
      message: `protocol probe failed: \`${handshakeArgs.join(' ')}\` does not offer ${handshakeExpect.source}`,
    };
  }

  return {
    state: 'ready',
    executablePath,
    cliVersion: version,
    protocol,
    protocolVersion: '1',
  };
}
