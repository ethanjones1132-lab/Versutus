import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, mkdirSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import {
  AUDIT_USAGE_WINDOW_BYTES,
  fetchVerified,
  installVoice,
  readAuditTail,
  readVoiceUsage,
  uvRunner,
  voiceDoctor,
  voicePaths,
  voiceStatus,
} from '../core/voice/runtime.mjs';

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'voice-runtime-'));
}

function bodyResponse(buffer, { status = 200 } = {}) {
  return async () => ({ ok: true, status, body: Readable.from([buffer]) });
}

test('voicePaths resolves the venv and models under the Gate home', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\Test\\AppData\\Local' };
  const paths = voicePaths(env, 'win32');
  assert.equal(paths.home, 'C:\\Users\\Test\\AppData\\Local\\Versutus\\Gate');
  assert.ok(paths.venv.startsWith(paths.home));
  assert.ok(paths.models.startsWith(paths.home));
  assert.ok(paths.models.endsWith('models'));
  assert.ok(paths.python.endsWith('python.exe'));
  assert.ok(paths.worker.endsWith('voice-worker'));
});

test('a downloaded file is kept only when its hash matches', async () => {
  const dir = tempDir();
  const dest = join(dir, 'model.bin');
  const bytes = Buffer.from('the-model-bytes');

  await fetchVerified({ url: 'https://example/model.bin', sha256: sha256(bytes), dest, fetchImpl: bodyResponse(bytes) });
  assert.ok(existsSync(dest));
  assert.equal(readFileSync(dest).toString(), 'the-model-bytes');
});

test('a hash mismatch is refused and leaves no final file', async () => {
  const dir = tempDir();
  const dest = join(dir, 'model.bin');
  const bytes = Buffer.from('wrong-bytes');
  await assert.rejects(
    fetchVerified({ url: 'https://example/model.bin', sha256: sha256(Buffer.from('right-bytes')), dest, fetchImpl: bodyResponse(bytes) }),
    (error) => error.code === 'hash_mismatch',
  );
  assert.equal(existsSync(dest), false);
});

test('a mismatched partial is discarded, so the next attempt starts from byte zero', async () => {
  const dir = tempDir();
  const dest = join(dir, 'model.bin');
  const partial = `${dest}.part`;
  const right = Buffer.from('the-right-bytes');
  // A corrupt partial left by an interrupted attempt: keeping it made every
  // later install resume its bytes and mismatch in exactly the same way.
  writeFileSync(partial, Buffer.from('stale-bytes'));

  await assert.rejects(
    fetchVerified({ url: 'https://example/model.bin', sha256: sha256(right), dest, fetchImpl: bodyResponse(Buffer.from('wrong-bytes')) }),
    (error) => error.code === 'hash_mismatch',
  );
  assert.equal(existsSync(partial), false, 'the corrupt partial is deleted before the throw');

  const sent = [];
  const retry = async (_url, options) => {
    sent.push(options?.headers);
    return { ok: true, status: 200, body: Readable.from([right]) };
  };
  await fetchVerified({ url: 'https://example/model.bin', sha256: sha256(right), dest, fetchImpl: retry });
  assert.deepEqual(sent[0], {}, 'the retry downloads the whole file instead of resuming a bad partial');
  assert.equal(readFileSync(dest).toString(), 'the-right-bytes');
});

test('a partial download resumes from the byte it stopped at', async () => {
  const dir = tempDir();
  const dest = join(dir, 'model.bin');
  const full = Buffer.from('0123456789abcdef');
  writeFileSync(`${dest}.part`, full.subarray(0, 8));

  let rangeHeader;
  const fetchImpl = async (_url, options) => {
    rangeHeader = options?.headers?.Range;
    return { ok: true, status: 206, body: Readable.from([full.subarray(8)]) };
  };

  await fetchVerified({ url: 'https://example/model.bin', sha256: sha256(full), dest, fetchImpl });
  assert.equal(rangeHeader, 'bytes=8-');
  assert.equal(readFileSync(dest).toString(), '0123456789abcdef');
});

test('installVoice runs uv and downloads every locked model, and a failure rejects', async () => {
  const dir = tempDir();
  const paths = voicePaths({ VERSUTUS_GATE_HOME: dir }, 'linux');
  mkdirSync(paths.models, { recursive: true });

  const calls = [];
  const runUv = async (args) => {
    calls.push(args);
    if (args[1] === 'install') throw new Error('uv install failed');
  };
  const fetchCalls = [];
  const fetchImpl = async (url) => {
    fetchCalls.push(url);
    return { ok: true, status: 200, body: Readable.from([Buffer.from('x')]) };
  };

  await assert.rejects(
    installVoice({ paths, cpu: true, runUv, fetch: fetchImpl, probePackages: () => ({}) }),
    /uv install failed/,
  );
  assert.equal(calls[0][0], 'venv');
  assert.ok(calls[0].includes('3.12'));
  assert.ok(calls[0].includes('--allow-existing'), 'a second install must not fail on the existing venv');
  assert.equal(fetchCalls.length, 0, 'no model download may start before the venv is installed');
});

test('a uv step that never exits is bounded and killed instead of pinning the install', async () => {
  // The wedged `uv pip install`: the child starts and never closes. Without the
  // deadline the promise never settles, so `voice.install.start` never clears.
  const killed = [];
  const spawn = () => {
    const child = new EventEmitter();
    child.kill = (signal) => {
      killed.push(signal);
      return true;
    };
    return child;
  };

  const runUv = uvRunner('uv', { timeoutMs: 40, spawn });
  const started = Date.now();
  await assert.rejects(runUv(['pip', 'install']), (error) => {
    assert.equal(error.code, 'uv_timeout');
    assert.match(error.message, /uv pip timed out after 40ms/);
    return true;
  });
  assert.ok(Date.now() - started < 5000, 'the deadline, not the child, ends the wait');
  assert.deepEqual(killed, ['SIGKILL'], 'the wedged child is killed, not left running beside the retry');
});

test('a uv step that exits is resolved or refused by its exit code', async () => {
  const exits = (code) => {
    const child = new EventEmitter();
    child.kill = () => true;
    queueMicrotask(() => child.emit('close', code));
    return child;
  };

  await uvRunner('uv', { timeoutMs: 5_000, spawn: () => exits(0) })(['venv']);
  await assert.rejects(
    uvRunner('uv', { timeoutMs: 5_000, spawn: () => exits(3) })(['pip', 'install']),
    /uv pip exited with code 3/,
  );
});

test('voice install applies the lock without dependency resolution in a fresh venv', async () => {
  const paths = voicePaths({ VERSUTUS_GATE_HOME: tempDir() }, 'linux');
  const calls = [];
  await installVoice({
    paths, cpu: true, platform: 'linux', lock: {}, log: () => {},
    runUv: async (args) => { calls.push(args); },
    probePackages: (python) => { calls.push(['probe', python]); return {}; },
  });
  assert.deepEqual(calls, [
    ['venv', '--python', '3.12', '--allow-existing', paths.venv],
    ['probe', paths.python],
    ['pip', 'install', '--python', paths.python, '--no-deps', '-r', paths.lockFile],
  ]);
  assert.ok(existsSync(join(paths.root, 'force-cpu')), '--cpu forces the worker to CPU without a wheel swap');

  await installVoice({
    paths, cpu: false, platform: 'linux', lock: {}, log: () => {},
    runUv: async () => {}, probePackages: () => ({}),
  });
  assert.ok(!existsSync(join(paths.root, 'force-cpu')), 'an install without --cpu returns to automatic provider selection');
});

for (const installed of [
  { onnxruntime: '1.30.0' },
  { onnxruntime: '1.30.0', 'onnxruntime-gpu': '1.30.0' },
]) {
  test(`voice install repairs ${Object.keys(installed).join(' + ')} and the next install leaves GPU ORT in place`, async () => {
    const paths = voicePaths({ VERSUTUS_GATE_HOME: tempDir() }, 'linux');
    const calls = [];
    let packages = installed;
    const options = {
      paths, platform: 'linux', lock: {}, log: () => {},
      probePackages: () => packages,
      runUv: async (args) => {
        calls.push(args);
        if (args[1] === 'uninstall') packages = {};
        if (args[1] === 'install') {
          assert.equal(packages.onnxruntime, undefined, 'CPU ORT has to be absent before installing GPU ORT');
          packages = { 'onnxruntime-gpu': '1.30.0' };
        }
      },
    };
    const venv = ['venv', '--python', '3.12', '--allow-existing', paths.venv];
    const applyLock = ['pip', 'install', '--python', paths.python, '--no-deps', '-r', paths.lockFile];
    await installVoice(options);
    assert.deepEqual(calls, [
      venv, ['pip', 'uninstall', '--python', paths.python, 'onnxruntime', 'onnxruntime-gpu'], applyLock,
    ]);
    calls.length = 0;
    await installVoice(options);
    assert.deepEqual(calls, [venv, applyLock]);
  });
}

test('a per-engine switch turns only that engine off, and the kill switch turns all off', () => {
  const dir = tempDir();
  const paths = voicePaths({ VERSUTUS_GATE_HOME: dir }, 'linux');
  mkdirSync(paths.root, { recursive: true });

  writeFileSync(
    join(paths.root, 'voice.json'),
    JSON.stringify({ engines: { local: { enabled: false } } }),
  );
  let status = voiceStatus({ paths });
  assert.equal(status.enabled, true);
  assert.equal(status.engines.local.state, 'disabled');
  assert.match(status.engines.local.reason, /off/i);
  assert.equal(status.engines.codex.state, 'unavailable');

  writeFileSync(join(paths.root, 'voice.json'), JSON.stringify({ enabled: false }));
  status = voiceStatus({ paths });
  assert.equal(status.enabled, false);
  assert.equal(status.engines.local.state, 'disabled');
  assert.equal(status.engines.codex.state, 'disabled');
});

test('a malformed voice config falls back to enabled rather than throwing', () => {
  const dir = tempDir();
  const paths = voicePaths({ VERSUTUS_GATE_HOME: dir }, 'linux');
  mkdirSync(paths.root, { recursive: true });
  writeFileSync(join(paths.root, 'voice.json'), '{ not json');
  const status = voiceStatus({ paths });
  assert.equal(status.enabled, true);
  assert.equal(status.engines.local.state, 'not-installed');
});

test("voice usage comes from today's audit lines and never invents minutes", () => {
  const dir = tempDir();
  const paths = voicePaths({ VERSUTUS_GATE_HOME: dir }, 'linux');
  mkdirSync(paths.root, { recursive: true });
  writeFileSync(
    join(paths.root, 'audit.jsonl'),
    `${[
      JSON.stringify({ ts: '2026-09-13T01:00:00.000Z', engine: 'local', secondsListening: 60, secondsSpeaking: 60, error: null }),
      JSON.stringify({ ts: '2026-09-13T02:00:00.000Z', engine: 'codex', secondsListening: 30, secondsSpeaking: 30, error: 'network' }),
      JSON.stringify({ ts: '2026-09-13T03:00:00.000Z', engine: 'local', secondsListening: 10, secondsSpeaking: 5, error: 'user' }),
      // A call that ended with no reason given did not fail either.
      JSON.stringify({ ts: '2026-09-13T04:00:00.000Z', engine: 'local', secondsListening: 0, secondsSpeaking: 0, error: 'unspecified' }),
      JSON.stringify({ ts: '2026-09-12T02:00:00.000Z', engine: 'local', secondsListening: 600, secondsSpeaking: 600 }),
    ].join('\n')}\n`,
  );
  const status = voiceStatus({ paths, now: () => new Date('2026-09-13T12:00:00.000Z') });
  assert.equal(status.usedToday.localMinutes, 2);
  assert.equal(status.usedToday.codexMinutes, 1);
  // A hang-up the operator asked for is an end reason, not an error: the
  // newest real error still wins.
  assert.equal(status.lastError, 'network');
});

test('a usage read parses the audit tail, not the whole unbounded log', () => {
  const dir = tempDir();
  const paths = voicePaths({ VERSUTUS_GATE_HOME: dir }, 'linux');
  mkdirSync(paths.root, { recursive: true });
  const path = join(paths.root, 'audit.jsonl');
  const old = `${JSON.stringify({ ts: '2026-08-01T00:00:00.000Z', engine: 'codex', secondsListening: 60, secondsSpeaking: 60 })}\n`;
  const today = `${JSON.stringify({ ts: '2026-09-13T09:00:00.000Z', engine: 'local', secondsListening: 60, secondsSpeaking: 60, error: 'user' })}\n`;
  // Weeks of history ahead of today's call: reading all of it is what made the
  // cost of every capabilities call grow with the Gate's whole past.
  writeFileSync(path, old.repeat(Math.ceil((AUDIT_USAGE_WINDOW_BYTES * 4) / old.length)) + today);

  const tail = readAuditTail(path);
  assert.ok(Buffer.byteLength(tail) <= AUDIT_USAGE_WINDOW_BYTES, 'the read is bounded by one window');
  assert.ok(Buffer.byteLength(tail) < statSync(path).size, 'the whole log is not read');
  // The window starts mid-line; that fragment is dropped, not parsed as a record.
  assert.doesNotThrow(() => JSON.parse(tail.split('\n')[0]));

  const status = voiceStatus({ paths, now: () => new Date('2026-09-13T12:00:00.000Z') });
  assert.equal(status.usedToday.localMinutes, 2, "today's listening and speaking time at the end is counted");
  assert.equal(status.usedToday.codexMinutes, 0, 'older days are not added to today');
  assert.equal(status.lastError, null, "the operator's own hang-up is not an error");
});

test('a day that fills the whole window is still counted in full', () => {
  const dir = tempDir();
  const paths = voicePaths({ VERSUTUS_GATE_HOME: dir }, 'linux');
  mkdirSync(paths.root, { recursive: true });
  const path = join(paths.root, 'audit.jsonl');
  const yesterday = `${JSON.stringify({ ts: '2026-09-12T23:00:00.000Z', engine: 'codex', secondsListening: 600 })}\n`;
  // Twenty today-lines of 60 s each, well past the 512-byte window the read
  // starts with: the window holds only today, so it has to widen to stay exact.
  const call = `${JSON.stringify({ ts: '2026-09-13T09:00:00.000Z', engine: 'local', secondsListening: 60 })}\n`;
  writeFileSync(path, yesterday + call.repeat(20));

  const usage = readVoiceUsage({
    paths,
    now: () => new Date('2026-09-13T12:00:00.000Z'),
    windowBytes: 512,
  });
  assert.equal(usage.localMinutes, 20, "no part of today's total is outside the read");
  assert.equal(usage.codexMinutes, 0);
});

test('voiceStatus reports not-installed without a venv and ready with one', () => {
  const dir = tempDir();
  const paths = voicePaths({ VERSUTUS_GATE_HOME: dir }, 'linux');
  let status = voiceStatus({ paths });
  assert.equal(status.engines.local.state, 'not-installed');
  assert.equal(status.engines.codex.state, 'unavailable');

  mkdirSync(paths.venv, { recursive: true });
  mkdirSync(join(paths.venv, 'bin'), { recursive: true });
  mkdirSync(paths.models, { recursive: true });
  writeFileSync(paths.python, '#!/bin/sh');
  // Only the required models: the optional STT weights are deliberately absent,
  // so this also proves an optional model cannot hold the runtime unready.
  for (const name of ['kokoro-v1.0.onnx', 'voices-v1.0.bin', 'smart-turn-v3.2-cpu.onnx']) {
    writeFileSync(join(paths.models, name), 'model');
  }
  status = voiceStatus({ paths });
  assert.equal(status.engines.local.state, 'ready');
});

test('Codex stays unavailable on a ChatGPT login and is not ready on an API key', () => {
  const dir = tempDir();
  const paths = voicePaths({ VERSUTUS_GATE_HOME: dir }, 'linux');
  const chatgpt = voiceStatus({ paths, readAuthMode: () => 'chatgpt' });
  assert.equal(chatgpt.engines.codex.state, 'unavailable');
  assert.match(chatgpt.engines.codex.reason, /ChatGPT login/i);
  const keyed = voiceStatus({ paths, readAuthMode: () => 'api_key' });
  assert.equal(keyed.engines.codex.state, 'unavailable');
  assert.notEqual(keyed.engines.codex.state, 'ready');
});

test('install fetches optional weights even though readiness does not need them', async () => {
  const dir = tempDir();
  const paths = voicePaths({ VERSUTUS_GATE_HOME: dir }, 'linux');
  const bytes = Buffer.from('whisper-weights');
  const lock = {
    models: {
      'core.onnx': { url: 'https://example/core', sha256: sha256(Buffer.from('core')) },
      'whisper/model.bin': {
        url: 'https://example/whisper',
        sha256: sha256(bytes),
        bytes: bytes.length,
        optional: true,
      },
    },
  };

  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(url);
    return {
      ok: true,
      status: 200,
      body: Readable.from([url.endsWith('core') ? Buffer.from('core') : bytes]),
    };
  };

  await installVoice({ paths, runUv: async () => {}, fetch: fetchImpl, lock, probePackages: () => ({}) });

  assert.ok(fetched.includes('https://example/whisper'), 'the optional STT weights are fetched');
  assert.ok(existsSync(join(paths.models, 'whisper', 'model.bin')));
});

test('the int8 graph is only fetched when explicitly requested', async () => {
  const paths = voicePaths({ VERSUTUS_GATE_HOME: tempDir() }, 'linux');
  const asset = 'kokoro-v1.0.int8.onnx';
  const bytes = Buffer.from('int8-weights');
  const lock = { models: { [asset]: {
    url: 'https://example/int8', sha256: sha256(bytes), optional: true, optIn: true,
  } } };
  const fake = {
    paths, lock, runUv: async () => {}, log: () => {}, probePackages: () => ({}),
    fetch: async () => ({ ok: true, status: 200, body: Readable.from([bytes]) }),
  };
  assert.deepEqual((await installVoice(fake)).models, []);
  assert.equal(existsSync(join(paths.models, asset)), false);
  assert.deepEqual((await installVoice({ ...fake, ttsInt8: true })).models, [asset]);
  assert.equal(existsSync(join(paths.models, asset)), true);
});

function doctorPaths() {
  const dir = tempDir();
  const paths = voicePaths({ VERSUTUS_GATE_HOME: dir }, 'linux');
  mkdirSync(join(paths.venv, 'bin'), { recursive: true });
  mkdirSync(paths.models, { recursive: true });
  writeFileSync(paths.python, '#!/bin/sh');
  for (const name of ['kokoro-v1.0.onnx', 'voices-v1.0.bin', 'smart-turn-v3.2-cpu.onnx']) {
    writeFileSync(join(paths.models, name), 'model');
  }
  return paths;
}

function doctorSpawn({
  whisper = { device: 'cuda', computeType: 'int8_float16', ok: true },
  vram = { usedMb: 100, totalMb: 8000 },
  ortPackages = { 'onnxruntime-gpu': '1.30.0' },
} = {}) {
  return () => ({
    status: 0,
    stdout: JSON.stringify({
      versions: { faster_whisper: '1.2.1', kokoro_onnx: '0.6.1', onnxruntime: '1.30.0' },
      ortPackages,
      vram,
      whisper,
      // The probe also loads the three call models; this fixture stands for a
      // healthy host. voice-doctor-models.test.mjs covers each one failing.
      silero: { ok: true, error: null },
      smartTurn: { ok: true, error: null },
      kokoro: { ok: true, error: null },
      error: null,
    }),
  });
}

test('voiceDoctor is ok when Whisper loads on CUDA', () => {
  const report = voiceDoctor({ paths: doctorPaths(), spawnSync: doctorSpawn(), log: () => {} });
  const whisper = report.checks.find((check) => check.name === 'whisper');
  assert.equal(whisper.ok, true);
  assert.match(report.checks.find((check) => check.name === 'ort').detail, /onnxruntime-gpu==1.30.0/);
  assert.equal(report.ok, true);
});

test('voiceDoctor is ok when the CPU install mode loads Whisper on CPU', () => {
  const report = voiceDoctor({
    paths: doctorPaths(),
    spawnSync: doctorSpawn({ whisper: { device: 'cpu', computeType: 'int8', ok: true }, vram: null }),
    log: () => {},
  });
  assert.match(report.checks.find((check) => check.name === 'whisper').detail, /loads on CPU/);
  assert.equal(report.ok, true);
});

test('voiceDoctor fails with a repair hint when both ONNX Runtime wheels are present', () => {
  const ortPackages = { onnxruntime: '1.30.0', 'onnxruntime-gpu': '1.30.0' };
  const report = voiceDoctor({ paths: doctorPaths(), spawnSync: doctorSpawn({ ortPackages }), log: () => {} });
  const ort = report.checks.find((check) => check.name === 'ort');
  assert.equal(ort.ok, false);
  assert.match(ort.detail, /both onnxruntime==1.30.0, onnxruntime-gpu==1.30.0/);
  assert.match(ort.detail, /voice install/);
  assert.equal(report.ok, false);
});

test('detailed voice status names the live provider, its fallback and the installed ORT wheel', () => {
  const paths = doctorPaths();
  const profile = { providers: ['CPUExecutionProvider'], fallbacks: ['CUDAExecutionProvider unavailable'] };
  writeFileSync(join(paths.root, 'tts-profile.json'), JSON.stringify({ pid: process.pid, profile }));
  const ortPackages = { 'onnxruntime-gpu': '1.30.0' };
  const opts = { paths, includeRuntime: true, probePackages: () => ortPackages };
  const local = voiceStatus(opts).engines.local;
  assert.deepEqual(local.ortPackages, ortPackages);
  assert.deepEqual(local.tts, { activeProvider: 'CPUExecutionProvider', ...profile });
  const broken = voiceStatus({
    ...opts, probePackages: () => ({ ...ortPackages, onnxruntime: '1.30.0' }),
  }).engines.local;
  assert.equal(broken.state, 'unavailable');
  assert.match(broken.reason, /voice install/);
  assert.equal(broken.tts, null);
});

test('voiceDoctor fails naming whisper when the CUDA load fails', () => {
  const report = voiceDoctor({
    paths: doctorPaths(),
    spawnSync: doctorSpawn({
      whisper: { device: 'cuda', ok: false, error: 'Library cublas64_12.dll is not found' },
    }),
    log: () => {},
  });
  const whisper = report.checks.find((check) => check.name === 'whisper');
  assert.equal(whisper.ok, false);
  assert.match(whisper.detail, /cublas64_12/);
  assert.match(whisper.detail, /voice install/);
  assert.equal(report.ok, false);
});

test('voiceDoctor fails closed when the probe times out', () => {
  const timeout = new Error('spawnSync timed out');
  timeout.code = 'ETIMEDOUT';
  const report = voiceDoctor({ paths: doctorPaths(), spawnSync: () => ({ error: timeout }), log: () => {} });
  assert.equal(report.ok, false);
});
