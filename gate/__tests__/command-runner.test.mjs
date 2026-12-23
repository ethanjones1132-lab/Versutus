import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { setTimeout as wait } from 'node:timers/promises';
import { createCommandRunner } from '../core/commands/runner.mjs';

async function fixture(t, limits) {
  const cwd = await mkdtemp(join(tmpdir(), 'buttons-'));
  const file = join(cwd, 'history.json');
  const children = [];
  const notices = [];
  const runner = createCommandRunner({ file, limits, onFinished: event => notices.push(event), spawnImpl() {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(), stderr: new PassThrough(),
      kill() { this.killed = true; this.emit('close', 0); },
    });
    children.push(child);
    return child;
  } });
  t.after(async () => {
    await runner.close();
    await rm(cwd, { recursive: true, force: true });
  });
  const start = (runId, owner = 'one') => runner.start(owner, { runId, name: 'Check', command: 'secret-command', cwd });
  return { file, children, notices, runner, start };
}

test('concurrent retries start once, each phone owns its runs, four at once', async (t) => {
  const { runner, start, children } = await fixture(t);
  await Promise.all([start('a'), start('a'), start('a')]);
  assert.equal(children.length, 1);
  assert.equal(await runner.read('two', 'a'), null);
  assert.equal(await runner.stop('two', 'a'), null);
  await Promise.all([start('b'), start('c'), start('d', 'two')]);
  await assert.rejects(start('e'), { code: 'too_many' });
  assert.equal((await runner.stop('one', 'a')).status, 'stopped');
  await runner.closeFor('one');
  assert.ok(children.slice(0, 3).every(c => c.killed));
  assert.ok(!children[3].killed);
  await runner.close();
  assert.ok(children[3].killed);
});

test('the hour deadline terminates the job without reporting success', async (t) => {
  const { runner, start, children } = await fixture(t, { timeoutMs: 10 });
  await start('a');
  await wait(60);
  const [run] = await runner.list('one');
  assert.equal(run.status, 'failed');
  assert.equal(run.reason, 'too_long');
  assert.ok(children[0].killed);
});

test('split UTF-8, byte cursors, capped output and a plain last line', async (t) => {
  const { runner, start, children } = await fixture(t);
  await start('a');
  const bytes = Buffer.from('日');
  const { stdout, stderr } = children[0];
  stdout.write(bytes.subarray(0, 1));
  const first = await runner.read('one', 'a', 0);
  assert.equal(first.output, '');
  stdout.write(bytes.subarray(1));
  assert.equal((await runner.read('one', 'a', first.next)).output, '日');
  stdout.write(Buffer.alloc(800000, 65));
  stderr.write('\n\x1b[31m' + 'b'.repeat(150) + '\x1b[0m\n');
  const result = await runner.read('one', 'a', 0);
  assert.ok(result.dropped);
  assert.equal(Buffer.byteLength(result.output), 256 * 1024);
  assert.equal(result.run.lastLine, 'b'.repeat(120));
  assert.equal((await runner.read('one', 'a', result.next)).output, '');
});

test('restart recovers results without commands, output or replay', async (t) => {
  const { runner, file, start, children, notices } = await fixture(t);
  await start('a');
  children[0].stdout.write('private-output');
  children[0].emit('close', 7);
  await start('b');
  assert.equal((await runner.read('one', 'a')).run.exitCode, 7);
  assert.equal(notices.length, 1);
  assert.doesNotMatch(JSON.stringify(notices) + await readFile(file, 'utf8'), /secret-command|private-output/);
  const fresh = createCommandRunner({ file });
  const a = await fresh.read('one', 'a');
  assert.equal(a.run.status, 'failed');
  assert.equal(a.output, '');
  assert.ok(a.dropped);
  const b = await fresh.start('one', { runId: 'b' });
  assert.equal(b.status, 'unknown');
  assert.equal(b.reason, 'gate_restart');
  await fresh.close();
});

test('corrupt history is never overwritten', async (t) => {
  const { file, start, children } = await fixture(t);
  await writeFile(file, '[{}]');
  await assert.rejects(start('a'));
  assert.equal(children.length, 0);
  assert.equal(await readFile(file, 'utf8'), '[{}]');
});

test('50 results per device, old retries cannot repeat the command', async (t) => {
  const { start, runner, children } = await fixture(t);
  for (let i = 0; i < 51; i++) {
    await start(String(i));
    children[i].emit('close', 0);
  }
  assert.equal((await runner.list('one')).length, 50);
  await assert.rejects(start('0'), { code: 'expired' });
  assert.equal(children.length, 51);
});

test('damage after load never overwrites history or leaves other children running', async (t) => {
  const { file, start, children, runner } = await fixture(t);
  await start('a');
  await start('b');
  await writeFile(file, 'damaged');
  await assert.rejects(start('c'));
  await runner.close();
  assert.equal(children.length, 2);
  assert.ok(children.every(c => c.killed));
  assert.equal(await readFile(file, 'utf8'), 'damaged');
});

test('Stop terminates the actual shell and its descendant', { skip: process.platform !== 'win32' }, async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'button-tree-'));
  const runner = createCommandRunner({ file: join(cwd, 'history.json') });
  t.after(async () => {
    await runner.close();
    await rm(cwd, { recursive: true, force: true });
  });
  const command = "$p=Start-Process powershell.exe -ArgumentList '-NoProfile -NonInteractive -Command Start-Sleep 12' -WindowStyle Hidden -PassThru; Write-Output $p.Id; Wait-Process -Id $p.Id";
  await runner.start('phone', { runId: 'tree', name: 'Wait', command, cwd });
  let pid;
  for (let i = 0; i < 100 && !pid; i++) {
    await wait(50);
    pid = Number((await runner.read('phone', 'tree')).run.lastLine);
  }
  assert.ok(Number.isInteger(pid) && pid > 0);
  process.kill(pid, 0);
  assert.equal((await runner.stop('phone', 'tree')).status, 'stopped');
  await wait(100);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('a button named after its own command does not persist or push the command', async (t) => {
  const { file, runner, children, notices } = await fixture(t);
  await runner.start('one', { runId: 'tap', name: 'echo private', command: 'echo private', cwd: tmpdir() });
  children[0].emit('close', 0);
  await runner.list('one');
  assert.doesNotMatch(JSON.stringify(notices) + await readFile(file, 'utf8'), /echo private/);
});
