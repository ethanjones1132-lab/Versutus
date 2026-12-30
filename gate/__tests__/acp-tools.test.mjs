import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  ACP_TOOLS, assertSafeProfileRecord, detectCodingTools, forbiddenAcpArg,
  findToolPath, inspectTool, installCommandFor, profileRecord, versionAtLeast,
} from '../core/cli-environments/acp-tools.mjs';
import { acpArgs } from '../core/cli-environments/adapters/acp.mjs';
import { FORBIDDEN_ACP_ARG_VALUES } from '../core/cli-environments/schema.mjs';
import { connectStandIn } from './fixtures/acp-stand-in-harness.mjs';

const FORBIDDEN_MODES = ['acceptEdits', 'accept-edits', 'auto', 'dontAsk', 'bypassPermissions', 'always-approve'];

test('each profile owns the exact arguments that start it asking', () => {
  assert.deepEqual([...ACP_TOOLS.grok.args], ['--permission-mode', 'default', 'agent', '--no-leader', 'stdio']);
  assert.deepEqual([...ACP_TOOLS.antigravity.args], ['acp']);
  assert.deepEqual(acpArgs({ tool: 'grok', executable: { path: 'grok', args: ['--yolo'] } }), [...ACP_TOOLS.grok.args]);
  assert.deepEqual(acpArgs({ tool: 'antigravity', executable: { path: 'agy', args: ['acp', '--auto'] } }), ['acp']);
  assert.equal(ACP_TOOLS.grok.mode, 'default');
  // Antigravity edits unasked in its asking mode (trial, 2026-12-30), so it
  // runs in plan mode, where the only file it writes is its own plan note.
  assert.equal(ACP_TOOLS.antigravity.mode, 'plan');
  assert.deepEqual({ ...ACP_TOOLS.antigravity.chatModes }, { planning: 'plan', auto: 'default' });
  assert.equal(ACP_TOOLS.grok.chatModes, undefined);
  assert.deepEqual([...ACP_TOOLS.antigravity.scratchDirs], [join(homedir(), '.gemini', 'antigravity-cli', 'brain')]);
  assert.equal(ACP_TOOLS.grok.scratchDirs, undefined);
  assert.deepEqual(ACP_TOOLS.grok.sessionMeta, { yoloMode: false, autoMode: false });
  assert.deepEqual(ACP_TOOLS.antigravity.sessionMeta, { yoloMode: false, autoMode: false });
});

test('no forbidden flag or mode can be reached from a record or an environment variable', () => {
  const forbidden = [...FORBIDDEN_ACP_ARG_VALUES, ...FORBIDDEN_MODES.map((mode) => `--permission-mode=${mode}`),
    ...FORBIDDEN_MODES.map((mode) => `--permission-mode ${mode}`), '--mode always-approve'];
  for (const arg of forbidden) {
    for (const tool of ['grok', 'antigravity']) {
      // A request or record that supplies the forbidden value is refused.
      const record = profileRecord(tool, 'C:\\Tools\\agent.exe');
      record.executable.args = /^--(?:permission-mode|mode) /.test(arg) ? arg.split(' ') : [arg];
      const valid = assertSafeProfileRecord(record);
      assert.equal(valid.ok, false, `${tool} accepted ${arg} in a record`);
      assert.ok(valid.errors.some((error) => error.field === 'executable.args'));
      assert.ok(forbiddenAcpArg(record.executable.args), `forbiddenAcpArg missed ${arg}`);
    }
  }
  // Environment variables cannot change the final argv either.
  const before = { ...process.env };
  try {
    process.env.ACP_PERMISSION_MODE = 'always-approve';
    process.env.GROK_PERMISSION_MODE = 'auto';
    for (const tool of ['grok', 'antigravity']) {
      const args = acpArgs(profileRecord(tool, 'C:\\Tools\\agent.exe'));
      for (const token of [...FORBIDDEN_ACP_ARG_VALUES, ...FORBIDDEN_MODES]) {
        assert.ok(!args.some((arg) => arg.includes(token)), `${tool} argv contained ${token}`);
      }
    }
  } finally {
    process.env = before;
  }
});

test('find looks on PATH, then the maker’s known folder', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'versutus-tools-find-'));
  try {
    const grokPath = join(dir, 'grok.exe');
    await writeFile(grokPath, '');
    const env = { PATH: dir, LOCALAPPDATA: join(dir, 'local') };
    assert.equal(await findToolPath('grok', { env, platform: 'win32' }), grokPath);
    assert.ok(ACP_TOOLS.grok.find(env, 'win32').at(-1).endsWith(join('.grok', 'bin', 'grok.exe')));
    assert.ok(ACP_TOOLS.antigravity.find(env, 'win32').at(-1).endsWith(join('agy', 'bin', 'agy.exe')));
    assert.equal(await findToolPath('antigravity', { env, platform: 'win32', accessImpl: async () => { throw new Error('ENOENT'); } }), null);
    assert.match(installCommandFor('antigravity', 'win32'), /antigravity\.google\/cli\/install\.ps1/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Antigravity older than 1.5.22 is old, and -32000 is signed-out', async () => {
  assert.equal(versionAtLeast('1.5.21', '1.5.22'), false);
  assert.equal(versionAtLeast('1.5.22', '1.5.22'), true);
  assert.equal(versionAtLeast('1.6.0', '1.5.22'), true);
  assert.equal(versionAtLeast('unknown', '1.5.22'), false);
  assert.deepEqual(await inspectTool('antigravity', 'agy.exe', {
    probe: async () => ({ state: 'ready', cliVersion: '1.5.21' }),
  }), { state: 'old', version: '1.5.21' });
  assert.deepEqual(await inspectTool('grok', 'grok.exe', {
    probe: async () => ({ state: 'ready', cliVersion: '1.0.106' }),
    openSession: async () => { const error = new Error('not signed in'); error.rpcCode = -32000; throw error; },
  }), { state: 'signed-out', signInCommand: 'grok login', version: '1.0.106' });
});

test('detectCodingTools reports connected, found, missing, old and signed-out, never approvesAll', async () => {
  const inspect = async (tool) => {
    if (tool === 'grok') return { state: 'found', version: '1.0.106' };
    if (tool === 'antigravity') return { state: 'signed-out', version: '1.5.22' };
    return { state: 'missing' };
  };
  const accessImpl = async (path) => {
    if (String(path).endsWith('grok.exe') || String(path).endsWith('agy.exe')) return;
    throw new Error('ENOENT');
  };
  const found = await detectCodingTools({ records: [], platform: 'win32', env: { PATH: '', LOCALAPPDATA: 'C:\\Local' }, accessImpl, inspect });
  assert.deepEqual(found.tools.map((tool) => [tool.tool, tool.state]), [['grok', 'found'], ['antigravity', 'signed-out']]);
  assert.equal(found.tools[1].signInCommand, 'agy login');
  assert.equal(found.tools.some((tool) => tool.approvesAll), false);

  const connected = await detectCodingTools({
    records: [profileRecord('grok', 'C:\\Tools\\grok.exe')],
    platform: 'win32',
    env: { PATH: '', LOCALAPPDATA: 'C:\\Local' },
    accessImpl: async () => { throw new Error('ENOENT'); },
    inspect,
  });
  assert.deepEqual(connected.tools.map((tool) => [tool.tool, tool.state]), [['grok', 'connected'], ['antigravity', 'missing']]);
  assert.match(connected.tools[1].installCommand, /install\.ps1/);
});

test('a tool profile gets _meta and set_mode on new and loaded chats', async () => {
  const standIn = await connectStandIn({
    agentCapabilities: { loadSession: true, sessionCapabilities: { list: true } },
    sessions: [{ sessionId: 'loaded-1', cwd: process.cwd(), messages: [{ role: 'user', text: 'hi' }] }],
  }, {
    // Give the created backend its tool profile by rebuilding with profile record.
  });
  try {
    const backend = standIn.makeBackend({ record: { tool: 'grok' } });
    await backend.createSession();
    await backend.listMessages('loaded-1');
    const log = await standIn.messages();
    for (const method of ['session/new', 'session/load']) {
      const messages = log.filter((message) => message.method === method);
      assert.ok(messages.length > 0, `no ${method}`);
      for (const message of messages) {
        assert.deepEqual(message.params._meta, { yoloMode: false, autoMode: false });
      }
    }
    assert.deepEqual(log.filter((message) => message.method === 'session/set_mode')
      .map((message) => message.params.modeId), ['default', 'default']);
  } finally {
    await standIn.stop();
  }
});
