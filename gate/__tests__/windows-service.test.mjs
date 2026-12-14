import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildTaskDefinition, taskRunArgs, writeTaskFile } from '../core/service/windows-task.mjs';
import { acquireInstanceLock } from '../core/service/instance-lock.mjs';
import { assertSafeAuthorizationUrl } from '../core/service/browser.mjs';
import { doctor } from '../core/service/doctor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const cliPath = join(__dirname, '..', 'cli.mjs');

/** Run the real CLI with a substituted environment, as the driver's shell would. */
async function runCli(args, env = {}) {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, [cliPath, ...args], {
      cwd: join(__dirname, '..'),
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (chunk) => { stdout += chunk; });
    proc.stderr.on('data', (chunk) => { stderr += chunk; });
    proc.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

test('task XML carries the plaintext acknowledgement only when given, and reads it back', () => {
  const plain = buildTaskDefinition({ user: 'MY-PC\\ethan', host: '0.0.0.0', port: 9500 });
  const acked = buildTaskDefinition({ user: 'MY-PC\\ethan', host: '0.0.0.0', port: 9500, allowPlaintext: true });
  assert.match(acked.xml, /service run --host 0\.0\.0\.0 --port 9500 --allow-plaintext/);
  assert.deepEqual(taskRunArgs(acked.xml), { host: '0.0.0.0', port: 9500, allowPlaintext: true });
  assert.doesNotMatch(plain.xml, /allow-plaintext/);
  assert.deepEqual(taskRunArgs(plain.xml), { host: '0.0.0.0', port: 9500 });
  const absent = buildTaskDefinition({ user: 'MY-PC\\ethan', host: '127.0.0.1', port: 9500 });
  const explicitFalse = buildTaskDefinition({ user: 'MY-PC\\ethan', host: '127.0.0.1', port: 9500, allowPlaintext: false });
  assert.equal(explicitFalse.xml, absent.xml);
});

test('CLI: start refuses a plaintext bind without acknowledgement', async () => {
  const { code, stderr } = await runCli(['start', '--host', '0.0.0.0'], { VERSUTUS_GATE_ALLOW_PLAINTEXT: '' });
  assert.equal(code, 1);
  assert.match(stderr, /Error: refusing to bind 0\.0\.0\.0/);
  assert.match(stderr, /--allow-plaintext/);
});

test('service installation refuses SYSTEM identity', () => {
  assert.throws(() => buildTaskDefinition({ user: 'SYSTEM' }), /logged-in user/i);
});

test('task definition binds logon of the current user', () => {
  const task = buildTaskDefinition({
    user: 'DESKTOP\\ethan',
    codeRoot: 'C:\\Projects\\Versutus',
  });
  assert.equal(task.name, 'VersutusGate');
  assert.equal(task.logonType, 'InteractiveToken');
  assert.equal(task.runLevel, 'LeastPrivilege');
  assert.equal(task.userId, 'DESKTOP\\ethan');
});

test('task XML runs the supervisor headless from the code root', () => {
  const task = buildTaskDefinition({
    user: 'MY-PC\\ethan',
    codeRoot: 'C:\\Projects\\Versutus',
  });
  assert.match(task.xml, /http:\/\/schemas\.microsoft\.com\/windows\/2004\/02\/mit\/task/);
  assert.match(task.xml, /<UserId>MY-PC\\ethan<\/UserId>/);
  assert.match(task.xml, /<LogonType>InteractiveToken<\/LogonType>/);
  assert.match(task.xml, /<Command>C:\\Windows\\System32\\conhost\.exe<\/Command>/);
  assert.match(task.xml, /service run/);
  assert.match(task.xml, /<WorkingDirectory>C:\\Projects\\Versutus<\/WorkingDirectory>/);
  assert.match(task.xml, /<Interval>PT5M<\/Interval>/);
  assert.match(task.xml, /<StartBoundary>/);
  assert.match(task.xml, /<ExecutionTimeLimit>PT0S<\/ExecutionTimeLimit>/);
  assert.match(task.xml, /<Priority>5<\/Priority>/);
  assert.match(task.xml, /<LogonTrigger>/);
});

test('task XML escapes user-controlled values', () => {
  const task = buildTaskDefinition({ user: 'A&B\\"<>', codeRoot: 'C:\\R&D' });
  assert.doesNotMatch(task.xml, /A&B/);
  assert.match(task.xml, /A&amp;B/);
});

test('a task definition names the host and port its installer resolved', () => {
  const task = buildTaskDefinition({
    user: 'MY-PC\\ethan',
    codeRoot: 'C:\\Projects\\Versutus',
    host: '0.0.0.0',
    port: 9500,
  });
  assert.match(task.xml, /service run --host 0\.0\.0\.0 --port 9500/);
  // An install with no flags is unchanged: the Gate's own defaults still apply.
  const plain = buildTaskDefinition({ user: 'MY-PC\\ethan' });
  assert.doesNotMatch(plain.xml, /--host|--port/);
});

test('an installed task reads its supervisor host and port back', () => {
  const task = buildTaskDefinition({ user: 'MY-PC\\ethan', host: '127.0.0.1', port: 9500 });
  assert.deepEqual(taskRunArgs(task.xml), { host: '127.0.0.1', port: 9500 });
  // The flags are independent, and anything absent means the Gate's default.
  assert.deepEqual(taskRunArgs(buildTaskDefinition({ user: 'MY-PC\\ethan', port: 9000 }).xml), { port: 9000 });
  assert.deepEqual(taskRunArgs(buildTaskDefinition({ user: 'MY-PC\\ethan' }).xml), {});
  assert.deepEqual(taskRunArgs(''), {});
});

test('a malformed install flag is refused before anything is written', { skip: process.platform !== 'win32' }, async () => {
  const { code, stderr } = await runCli(['service', 'install', '--host', 'not-an-ip']);
  assert.equal(code, 1);
  assert.match(stderr, /--host expects an IP address/);
});

test('a dry-run install writes no task file and names what it would register', { skip: process.platform !== 'win32' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-service-dry-run-'));
  try {
    const { code, stdout, stderr } = await runCli(
      ['service', 'install', '--dry-run', '--host', '0.0.0.0', '--port', '9500', '--allow-plaintext'],
      { VERSUTUS_GATE_HOME: dir },
    );
    assert.equal(code, 0, stderr);
    assert.match(stdout, /Dry run: nothing written, nothing registered/);
    const xmlPath = join(dir, 'service', 'VersutusGate.xml');
    assert.ok(stdout.includes(`Would write ${xmlPath}`), stdout);
    assert.match(stdout, /service run --host 0\.0\.0\.0 --port 9500/);
    assert.ok(stdout.includes(`schtasks /Create /TN VersutusGate /XML "${xmlPath}" /F`), stdout);
    assert.ok(stdout.includes('schtasks /Run /TN VersutusGate'), stdout);
    assert.equal(existsSync(join(dir, 'service')), false, 'dry run wrote the task file');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a dry-run stop is refused before the task is disabled or the Gate is stopped', { skip: process.platform !== 'win32' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-service-dry-run-stop-'));
  try {
    const { code, stdout, stderr } = await runCli(['service', 'stop', '--dry-run'], { VERSUTUS_GATE_HOME: dir });
    assert.equal(code, 1, stdout);
    assert.match(stderr, /service stop does not support --dry-run/);
    assert.match(stderr, /stop the Gate and disable its task/);
    assert.doesNotMatch(`${stdout}\n${stderr}`, /service stopped/);
    assert.equal(existsSync(join(dir, 'service')), false, 'the refused dry run wrote service state');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a restart with no --dry-run still reaches the supervisor control file', { skip: process.platform !== 'win32' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-service-restart-'));
  try {
    const { code, stdout, stderr } = await runCli(['service', 'restart'], { VERSUTUS_GATE_HOME: dir });
    assert.equal(code, 0, stderr);
    assert.match(stdout, /restart requested/);
    assert.equal(JSON.parse(readFileSync(join(dir, 'service', 'control.json'), 'utf8')).action, 'restart');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a stop against a home with no service folder creates it and runs to the end', { skip: process.platform !== 'win32' }, async () => {
  // A task can outlive its service folder (a cleaned home, a second
  // VERSUTUS_GATE_HOME). Before this, `service stop` disabled the task and then
  // died on the control.json write with a raw ENOENT, so `/End` and the
  // tree-kill fallback never ran and the task stayed disabled while the Gate
  // kept answering. The preload shim keeps the test off the machine's real
  // task, and stands in for the supervisor handshake and the port probe, so
  // the stop completes without waiting out its 20 s bounds against a live Gate.
  const dir = await mkdtemp(join(tmpdir(), 'gate-service-stop-'));
  const shim = join(dir, 'service-stop-shim.cjs');
  const shimLog = join(dir, 'service-commands.log');
  await writeFile(
    shim,
    [
      "const childProcess = require('node:child_process');",
      "const fs = require('node:fs');",
      'const realExec = childProcess.execFileSync;',
      'childProcess.execFileSync = function (file, args, options) {',
      "  if (file === 'schtasks' || file === 'taskkill') {",
      "    fs.appendFileSync(process.env.GATE_TEST_COMMAND_LOG, file + ' ' + args.join(' ') + '\\n');",
      "    return '';",
      '  }',
      '  return realExec.call(this, file, args, options);',
      '};',
      'const realRead = fs.readFileSync;',
      'fs.readFileSync = function (path, ...rest) {',
      "  if (typeof path === 'string' && path.endsWith('supervisor.json')) return '{\"status\":\"stopped\"}';",
      '  return realRead.call(this, path, ...rest);',
      '};',
      'const realFetch = globalThis.fetch;',
      'globalThis.fetch = function (url, init) {',
      "  if (String(url).includes('/.well-known/gateway.json')) return Promise.reject(new Error('no manifest listener in this test'));",
      '  return realFetch.call(this, url, init);',
      '};',
    ].join('\n'),
  );
  try {
    const { code, stdout, stderr } = await runCli(['service', 'stop'], {
      VERSUTUS_GATE_HOME: dir,
      GATE_TEST_COMMAND_LOG: shimLog,
      NODE_OPTIONS: `--require "${shim.split('\\').join('/')}"`,
    });
    assert.equal(code, 0, `${stdout}\n${stderr}`);
    assert.doesNotMatch(stderr, /Fatal error|ENOENT/);
    assert.match(stdout, /service stopped/);
    assert.equal(JSON.parse(readFileSync(join(dir, 'service', 'control.json'), 'utf8')).action, 'stop');
    const calls = readFileSync(shimLog, 'utf8');
    assert.match(calls, /\/Change \/TN VersutusGate \/DISABLE/);
    assert.match(calls, /\/End \/TN VersutusGate/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * A `stop` marker outlives the supervisor it was written for: `service stop`
 * writes control.json and waits, and if the supervisor is already gone (a crash,
 * a hard kill, a task that was ended) nothing ever consumes it. It used to sit
 * there until the next `service run` — the Scheduled Task's five-minute revival,
 * a `service start` — read it two seconds in and shut the Gate straight back
 * down. A marker is an instruction to the supervisor that was running when it
 * was written, never to the one that starts after it.
 */
test('a stop marker left by a previous supervisor does not stop the next one', { skip: process.platform !== 'win32' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-service-stale-stop-'));
  const serviceDir = join(dir, 'service');
  const controlPath = join(serviceDir, 'control.json');
  const shim = join(dir, 'stale-control-shim.cjs');
  const spawnLog = join(dir, 'spawn.log');
  const release = join(dir, 'release');
  await mkdir(serviceDir, { recursive: true });
  await writeFile(controlPath, JSON.stringify({ action: 'stop' }), 'utf8');
  await writeFile(
    shim,
    [
      "const childProcess = require('node:child_process');",
      "const fs = require('node:fs');",
      "const { EventEmitter } = require('node:events');",
      'childProcess.spawn = function (file, args, options) {',
      '  fs.appendFileSync(process.env.GATE_TEST_SPAWN_LOG, JSON.stringify({',
      '    controlPresent: fs.existsSync(process.env.GATE_TEST_CONTROL),',
      '  }) + "\\n");',
      '  const child = new EventEmitter();',
      '  child.pid = 4242;',
      '  child.stdout = new EventEmitter();',
      '  child.stderr = new EventEmitter();',
      '  child.kill = () => { child.emit("exit", 0, null); return true; };',
      '  child.send = (message) => {',
      '    if (message && message.type === "shutdown") child.emit("exit", 0, null);',
      '    return true;',
      '  };',
      '  return child;',
      '};',
      'const timer = setInterval(() => {',
      '  if (fs.existsSync(process.env.GATE_TEST_RELEASE)) {',
      '    clearInterval(timer);',
      '    process.exit(0);',
      '  }',
      '}, 50);',
      // Unreferenced: the release check must not be what keeps the supervisor
      // alive, or a supervisor that stopped itself would still look running.
      'timer.unref();',
    ].join('\n'),
  );
  const proc = spawn(process.execPath, [cliPath, 'service', 'run', '--host', '127.0.0.1', '--port', '9555'], {
    cwd: join(__dirname, '..'),
    env: {
      ...process.env,
      VERSUTUS_GATE_HOME: dir,
      GATE_TEST_CONTROL: controlPath,
      GATE_TEST_SPAWN_LOG: spawnLog,
      GATE_TEST_RELEASE: release,
      NODE_OPTIONS: `--require "${shim.split('\\').join('/')}"`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  proc.stdout.on('data', (chunk) => { output += chunk; });
  proc.stderr.on('data', (chunk) => { output += chunk; });
  const exit = new Promise((resolve) => proc.on('exit', (code, signal) => resolve({ code, signal })));
  try {
    const spawnDeadline = Date.now() + 20_000;
    let seen = null;
    while (Date.now() < spawnDeadline && !seen) {
      try {
        // The log line is written by the shim as the child is handed over, so
        // reading it back is the only way to know the supervisor got that far.
        // A half-written line (the file exists, its bytes have not landed) is
        // not an answer yet.
        seen = JSON.parse(readFileSync(spawnLog, 'utf8').trim().split('\n')[0]);
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    assert.ok(seen, `the supervisor never spawned a child\n${output}`);
    // The spawn is the first thing the supervisor does with a lock in hand, so
    // this is the moment the marker must already be gone. Asserted here rather
    // than after a poll: a marker that survives into the first poll is exactly
    // the bug, and waiting for it would make the test a race with the clock.
    assert.equal(seen.controlPresent, false, 'the stale stop marker was still there when the supervisor started');

    // ...and it must outlive the poll that would have consumed it (2 s).
    await new Promise((resolve) => setTimeout(resolve, 2600));
    assert.equal(proc.exitCode, null, `the stale stop marker stopped the supervisor\n${output}`);

    await writeFile(release, '', 'utf8');
    const { code } = await exit;
    assert.equal(code, 0, `the supervisor did not stop cleanly\n${output}`);
  } finally {
    if (proc.exitCode === null) proc.kill();
    await exit;
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('every other Windows service subcommand refuses --dry-run by name', { skip: process.platform !== 'win32' }, async () => {
  // install has its own preview; these used to drop the flag and run for real:
  // start enables and runs the task, uninstall deletes it, status probes.
  const effects = [
    ['start', /enable the task and start the Gate/],
    ['restart', /restart the Gate/],
    ['uninstall', /stop the Gate and delete its task/],
    ['status', /report on the installed task/],
  ];
  for (const [sub, effect] of effects) {
    const dir = await mkdtemp(join(tmpdir(), `gate-service-dry-run-${sub}-`));
    try {
      const { code, stdout, stderr } = await runCli(['service', sub, '--dry-run'], { VERSUTUS_GATE_HOME: dir });
      assert.equal(code, 1, `${sub} exited ${code}: ${stdout}`);
      assert.match(stderr, new RegExp(`service ${sub} does not support --dry-run`), sub);
      assert.match(stderr, effect, sub);
      assert.equal(existsSync(join(dir, 'service')), false, `${sub} wrote service state before refusing`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test('a dry-run service run is refused before the supervisor starts', { skip: process.platform !== 'win32' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-service-dry-run-run-'));
  try {
    const { code, stdout, stderr } = await runCli(['service', 'run', '--dry-run'], { VERSUTUS_GATE_HOME: dir });
    assert.equal(code, 1, stdout);
    assert.match(stderr, /service run does not support --dry-run/);
    assert.match(stderr, /start the supervisor that keeps the Gate alive/);
    assert.equal(existsSync(join(dir, 'service')), false, 'the refused dry run started a supervisor');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a flag on a no-argument Windows service subcommand is refused by name', { skip: process.platform !== 'win32' }, async () => {
  // stop/start/restart/uninstall/status act through the installed task, and
  // none takes a flag; before this guard one was dropped with no word
  // (`service start --port 9500` started the Gate on the installed address
  // anyway). A preload shim blocks schtasks/taskkill, so even a regression
  // here cannot disable, stop or delete the operator's real task.
  const dir = await mkdtemp(join(tmpdir(), 'gate-service-flag-'));
  const shim = join(dir, 'block-service-commands.cjs');
  const shimLog = join(dir, 'blocked-service-commands.log');
  await writeFile(
    shim,
    [
      "const childProcess = require('node:child_process');",
      'const real = childProcess.execFileSync;',
      'childProcess.execFileSync = function (file, args, options) {',
      "  if (file === 'schtasks' || file === 'taskkill') {",
      "    require('node:fs').appendFileSync(process.env.GATE_TEST_COMMAND_LOG, file + '\\n');",
      "    throw new Error('test shim blocked ' + file);",
      '  }',
      '  return real.call(this, file, args, options);',
      '};',
    ].join('\n'),
  );
  const effects = [
    ['stop', /stop the Gate and disable its task/],
    ['start', /enable the task and start the Gate/],
    ['restart', /restart the Gate/],
    ['uninstall', /stop the Gate and delete its task/],
    ['status', /report on the installed task/],
  ];
  try {
    for (const [sub, effect] of effects) {
      const { code, stdout, stderr } = await runCli(['service', sub, '--port', '9500'], {
        VERSUTUS_GATE_HOME: dir,
        GATE_TEST_COMMAND_LOG: shimLog,
        NODE_OPTIONS: `--require "${shim.split('\\').join('/')}"`,
      });
      assert.equal(code, 1, `service ${sub} exited ${code}: ${stdout}`);
      assert.match(stderr, new RegExp(`service ${sub} takes no arguments`), sub);
      assert.match(stderr, effect, sub);
      assert.match(stderr, /--port 9500/, sub);
      assert.equal(existsSync(join(dir, 'service')), false, `service ${sub} acted before refusing`);
    }
    assert.equal(existsSync(shimLog), false, 'a refusal shelled out to schtasks or taskkill');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('service status probes the port the installed task names', { skip: process.platform !== 'win32' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-service-status-'));
  // The listener stands in for a Gate installed on a named port, and answers
  // 500: only a probe of THAT port can report "listener responded 500", while
  // the old hard-coded 8760 would answer 200 (a real Gate) or refuse.
  const server = createServer((request, response) => {
    response.writeHead(500);
    response.end('not a Gate');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  try {
    const serviceDir = join(dir, 'service');
    await mkdir(serviceDir, { recursive: true });
    writeTaskFile(
      buildTaskDefinition({ user: 'MY-PC\\ethan', codeRoot: 'C:\\Projects\\Versutus', host: '127.0.0.1', port }).xml,
      join(serviceDir, 'VersutusGate.xml'),
    );
    await writeFile(join(serviceDir, 'supervisor.json'), JSON.stringify({ status: 'running' }));

    const { code, stdout, stderr } = await runCli(['service', 'status'], { VERSUTUS_GATE_HOME: dir });
    assert.match(`${stdout}\n${stderr}`, /UNREACHABLE \(listener responded 500\)/);
    assert.equal(code, 1);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('task file is written UTF-16LE with a BOM', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-task-'));
  try {
    const task = buildTaskDefinition({ user: 'MY-PC\\ethan' });
    const dest = join(dir, 'VersutusGate.xml');
    writeTaskFile(task.xml, dest);
    const bytes = readFileSync(dest);
    assert.equal(bytes[0], 0xff);
    assert.equal(bytes[1], 0xfe);
    assert.match(bytes.toString('utf16le'), /<Task version="1\.2"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('instance lock is exclusive', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-lock-'));
  try {
    const first = await acquireInstanceLock(dir);
    await assert.rejects(() => acquireInstanceLock(dir), /already running|lock/i);
    await first.release();
    const second = await acquireInstanceLock(dir);
    await second.release();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('browser helper only opens validated https authorization URLs', () => {
  assert.doesNotThrow(() => assertSafeAuthorizationUrl('https://issuer.example/authorize'));
  assert.throws(() => assertSafeAuthorizationUrl('http://issuer.example/authorize'), /https/i);
  assert.throws(() => assertSafeAuthorizationUrl('file:///etc/passwd'), /https/i);
});

test('doctor reports identity, home, and listener without secrets', () => {
  const report = doctor({
    user: 'DESKTOP\\ethan',
    gateHome: 'C:\\Users\\ethan\\AppData\\Local\\Versutus\\Gate',
    listen: 'http://127.0.0.1:8760',
  });
  assert.match(report, /DESKTOP\\ethan/);
  assert.match(report, /8760/);
  assert.doesNotMatch(report, /\bpid\b/i);
  assert.equal(report.includes('token'), false);
});
