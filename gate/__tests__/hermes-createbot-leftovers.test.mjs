import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runCli } from '../core/cli-environments/adapters/shared.mjs';
import { createHermesBackend } from '../core/cli-environments/backends/hermes.mjs';
import { clearRememberedLeftover, removeLeftover } from '../core/cli-environments/hermes-bot-leftovers.mjs';

/**
 * A create that times out or fails after making the folder used to leave half a
 * Bot, and the next attempt was refused with bot_exists. Only a folder this call
 * made may be removed.
 */

async function profilesHome() {
  const home = await mkdtemp(join(tmpdir(), 'hermes-leftover-'));
  await writeFile(join(home, '.env'), 'API_SERVER_KEY=default-listen\n');
  return home;
}

const exists = (path) => lstat(path).then(() => true, () => false);
const botDir = (home, id = 'coder') => join(home, 'profiles', id);

/** `fail(args)` answers 'timeout' or 'code' for the commands that must fail. */
function stubCli(home, fail = () => null, calls = []) {
  return async (_executable, args, options) => {
    calls.push({ args, options });
    if (args[1] === 'create') {
      await mkdir(botDir(home, args[2]), { recursive: true });
      await writeFile(join(botDir(home, args[2]), '.env'), 'API_SERVER_KEY=default-listen\n');
    }
    const how = fail(args);
    if (how === 'timeout') throw new Error('cli probe timed out');
    return { code: how === 'code' ? 1 : 0, stdout: 'secret-output', stderr: 'secret-output' };
  };
}

function backend(home, runCliImpl, options = {}) {
  return createHermesBackend({
    baseUrl: 'http://127.0.0.1:8642',
    profilesHome: home,
    executablePath: 'hermes',
    runCliImpl,
    removeRetryDelaysMs: [1, 1, 1],
    ...options,
  });
}

const refused = (message) => (error) => {
  assert.equal(error.code, 'bot_create_failed');
  assert.equal(error.status, 502);
  assert.equal(error.message, message);
  return true;
};

const busy = () => Object.assign(new Error('resource busy'), { code: 'EBUSY' });

for (const [what, fail, message] of [
  ['the first command times out', (args) => args[1] === 'create' && 'timeout', 'failed to create profile'],
  ['a pin times out', (args) => args.includes('model.default') && 'timeout', 'failed to pin model'],
]) {
  test(`${what}: the folder is gone and the name can be used again`, async () => {
    const home = await profilesHome();
    await assert.rejects(backend(home, stubCli(home, fail)).createBot({ name: 'coder', modelId: 'm' }), refused(message));
    assert.equal(await exists(botDir(home)), false);
    const made = await backend(home, stubCli(home)).createBot({ name: 'coder' });
    assert.equal(made.id, 'coder');
  });
}

test('a removal refused twice is retried until the folder is gone', async () => {
  const home = await profilesHome();
  let attempts = 0;
  const hermes = backend(home, stubCli(home, () => 'timeout'), {
    rmImpl: async (path, options) => {
      attempts += 1;
      if (attempts <= 2) throw busy();
      await rm(path, options);
    },
  });
  await assert.rejects(hermes.createBot({ name: 'coder' }), refused('failed to create profile'));
  assert.equal(attempts, 3);
  assert.equal(await exists(botDir(home)), false);
});

/** A create that fails and whose folder cannot be removed. */
async function stuckLeftover(home) {
  const hermes = backend(home, stubCli(home, () => 'timeout'), { rmImpl: async () => { throw busy(); } });
  await assert.rejects(hermes.createBot({ name: 'coder' }), refused('failed to create profile'));
  assert.equal(await exists(botDir(home)), true);
}

test('a folder that could not be removed is cleared by the next create of that name', async () => {
  const home = await profilesHome();
  await stuckLeftover(home);
  const calls = [];
  const made = await backend(home, stubCli(home, () => null, calls)).createBot({ name: 'coder' });
  assert.equal(made.id, 'coder');
  assert.equal(calls.length, 1);
});

test('a folder that is not the remembered leftover is left alone', async () => {
  const home = await profilesHome();
  await stuckLeftover(home);
  // Made again by someone else: a new folder under the same name.
  await mkdir(join(home, 'elsewhere'));
  await mkdir(botDir(home, 'spare'));
  await rm(botDir(home), { recursive: true });
  await new Promise((resolve) => setTimeout(resolve, 30));
  await mkdir(botDir(home));
  await writeFile(join(botDir(home), '.env'), 'API_SERVER_KEY=theirs\n');
  await assert.rejects(backend(home, stubCli(home)).createBot({ name: 'coder' }), { code: 'bot_exists' });
  assert.equal(await readFile(join(botDir(home), '.env'), 'utf8'), 'API_SERVER_KEY=theirs\n');
});

test('a Bot that was already there is never removed', async () => {
  const home = await profilesHome();
  await mkdir(botDir(home), { recursive: true });
  await writeFile(join(botDir(home), '.env'), 'API_SERVER_KEY=theirs\n');
  await assert.rejects(backend(home, stubCli(home, () => 'timeout')).createBot({ name: 'coder' }), { code: 'bot_exists' });
  assert.equal(await exists(botDir(home)), true);
});

test('a folder that was there without being a Bot is never removed', async () => {
  const home = await profilesHome();
  await mkdir(join(home, 'profiles', '.deleted', 'coder'), { recursive: true });
  await mkdir(botDir(home));
  await assert.rejects(
    backend(home, stubCli(home, () => 'timeout')).createBot({ name: 'coder' }),
    refused('failed to create profile'),
  );
  assert.equal(await exists(botDir(home)), true);
});

test('a link left where the Bot would be is not followed or removed', async () => {
  const home = await profilesHome();
  const outside = await mkdtemp(join(tmpdir(), 'hermes-outside-'));
  await writeFile(join(outside, 'keep'), 'mine');
  await mkdir(join(home, 'profiles'));
  const hermes = backend(home, async () => {
    await symlink(outside, botDir(home), 'junction');
    throw new Error('cli probe timed out');
  });
  await assert.rejects(hermes.createBot({ name: 'coder' }), refused('failed to create profile'));
  assert.equal(await readFile(join(outside, 'keep'), 'utf8'), 'mine');
  assert.equal(await exists(botDir(home)), true);
});

test('two creates of one name: one wins and the other takes nothing from it', async () => {
  const home = await profilesHome();
  let creates = 0;
  const cli = async (_executable, args) => {
    if (args[1] === 'create') {
      creates += 1;
      if (creates > 1) return { code: 1, stdout: '', stderr: '' };
      await new Promise((resolve) => setTimeout(resolve, 20));
      await mkdir(botDir(home), { recursive: true });
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  const [first, second] = await Promise.allSettled([
    backend(home, cli).createBot({ name: 'coder' }),
    backend(home, cli).createBot({ name: 'Coder' }),
  ]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected');
  assert.equal(await exists(botDir(home)), true);
});

test('every command ends with the Gate\'s own limit, and asks for the whole tree to be ended', async () => {
  const home = await profilesHome();
  const calls = [];
  await backend(home, stubCli(home, () => null, calls), { createBudgetMs: 70_000 })
    .createBot({ name: 'coder', modelId: 'm', providerId: 'p' });
  assert.deepEqual(calls.map((call) => call.options.killTree), [true, true, true]);
  assert.equal(calls[0].options.timeoutMs, 60_000);
  for (const call of calls.slice(1)) assert.ok(call.options.timeoutMs <= 60_000 && call.options.timeoutMs > 50_000);
});

test('a timed-out command and what it started are ended before runCli answers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hermes-tree-'));
  const beat = join(root, 'beat');
  const child = join(root, 'child.mjs');
  const parent = join(root, 'parent.mjs');
  await writeFile(child, `import { appendFileSync } from 'node:fs';
setInterval(() => appendFileSync(process.argv[2], '.'), 50);
setTimeout(() => process.exit(0), 8000);`);
  await writeFile(parent, `import { spawn } from 'node:child_process';
spawn(process.execPath, [${JSON.stringify(child)}, process.argv[2]], { stdio: 'inherit' });
setTimeout(() => process.exit(0), 8000);`);
  await assert.rejects(runCli(parent, [beat], { timeoutMs: 1_500, killTree: true }), /timed out/);
  const size = async () => (await readFile(beat, 'utf8').catch(() => '')).length;
  const before = await size();
  assert.ok(before > 0, 'the grandchild never ran');
  await new Promise((resolve) => setTimeout(resolve, 400));
  if (process.platform === 'win32') assert.equal(await size(), before);
});

test('a command that already exited is not tree-killed: its pid may be someone else\'s', async () => {
  const commands = [];
  const spawnImpl = (command) => {
    commands.push(command);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    // Gone, while something it started still holds its pipes.
    Object.assign(child, { pid: 4321, exitCode: 0, signalCode: null, kill: () => {} });
    child.on('error', () => {});
    setTimeout(() => child.emit('close', 0), 40);
    return child;
  };
  await assert.rejects(runCli(process.execPath, [], { timeoutMs: 5, killTree: true, spawnImpl }), /timed out/);
  assert.deepEqual(commands, [process.execPath]);
});

test('a create that exits badly leaves the folder, and says so without the CLI\'s words', async () => {
  const home = await profilesHome();
  await assert.rejects(
    backend(home, stubCli(home, (args) => args[1] === 'create' && 'code')).createBot({ name: 'coder' }),
    refused('failed to create profile; its folder was left on the PC'),
  );
  assert.equal(await exists(botDir(home)), true);
});

test('a profile someone else made first is never removed', async () => {
  const home = await profilesHome();
  const cli = async () => {
    await mkdir(botDir(home), { recursive: true });
    await writeFile(join(botDir(home), '.env'), 'API_SERVER_KEY=theirs\n');
    return { code: 1, stdout: '', stderr: "Error: Profile 'coder' already exists at secret-path" };
  };
  await assert.rejects(backend(home, cli).createBot({ name: 'coder' }), (error) => {
    assert.equal(error.code, 'bot_exists');
    assert.equal(error.status, 409);
    assert.equal(error.message, 'bot "coder" already exists');
    return true;
  });
  assert.equal(await readFile(join(botDir(home), '.env'), 'utf8'), 'API_SERVER_KEY=theirs\n');
});

test('a command that could not be started removes nothing', async () => {
  const home = await profilesHome();
  const cli = async () => {
    await mkdir(botDir(home), { recursive: true });
    throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' });
  };
  await assert.rejects(backend(home, cli).createBot({ name: 'coder' }), { code: 'bot_create_failed' });
  assert.equal(await exists(botDir(home)), true);
});

/** A folder under profiles whose removal just failed. */
async function remembered(home) {
  await mkdir(join(botDir(home), 'memory'), { recursive: true });
  await writeFile(join(botDir(home), 'memory', 'notes'), 'x');
  await removeLeftover(home, 'coder', { rmImpl: async () => { throw busy(); }, delaysMs: [] });
}

test('a remembered leftover is forgotten after five minutes', async () => {
  const home = await profilesHome();
  await remembered(home);
  await clearRememberedLeftover(home, 'coder', { now: () => Date.now() + 5 * 60_000 + 1_000 });
  assert.equal(await exists(botDir(home)), true);
  // Forgotten, not merely skipped.
  await clearRememberedLeftover(home, 'coder');
  assert.equal(await exists(botDir(home)), true);
});

test('a remembered leftover with anything newer in it is never cleared', async () => {
  const home = await profilesHome();
  await remembered(home);
  const later = new Date(Date.now() + 5_000);
  await utimes(join(botDir(home), 'memory', 'notes'), later, later);
  await clearRememberedLeftover(home, 'coder');
  assert.equal(await exists(botDir(home)), true);
});
