import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createChatModes, insideFolder, modeRuling } from '../core/chat-modes.mjs';
import { ApprovalService } from '../core/cli-environments/approvals.mjs';
import { acpChange, claudeChange, codexChange, openCodeChange } from '../core/cli-environments/change-kind.mjs';

// ADR 0028: Ask, Auto and Planning, chat by chat, the same for every tool.

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), 'gate-chat-modes-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'project', 'src'), { recursive: true });
  return { root, project: join(root, 'project') };
}

test('every chat starts on Ask, and a set mode outlives a restart of the Gate', async (t) => {
  const { root } = await folder(t);
  const modes = createChatModes({ gateHome: root });
  assert.equal((await modes.get('cl', 's1')).mode, 'ask');
  await modes.set('cl', 's1', 'auto', '/work');
  await modes.set('cl', 's2', 'planning', '/work');
  const again = createChatModes({ gateHome: root });
  await again.ready();
  assert.equal(again.peek('cl', 's1').mode, 'auto');
  assert.equal(again.peek('cl', 's2').mode, 'planning');
  assert.equal(again.peek('other', 's1').mode, 'ask', 'a mode belongs to one tool’s chat');
  await again.set('cl', 's1', 'ask');
  assert.equal((await again.get('cl', 's1')).mode, 'ask');
  await assert.rejects(again.set('cl', 's1', 'everything'), { code: 'bad_mode' });
});

test('Auto runs commands and edits inside the chat’s folder, and asks about the rest', async (t) => {
  const { root, project } = await folder(t);
  const auto = { mode: 'auto', root: project };
  assert.equal(await modeRuling(auto, { kind: 'command' }), 'approve');
  assert.equal(await modeRuling(auto, { kind: 'edit', paths: [join(project, 'src', 'new.ts')] }), 'approve');
  assert.equal(await modeRuling(auto, { kind: 'edit', paths: ['src/relative.ts'] }), 'approve');
  assert.equal(await modeRuling(auto, { kind: 'edit', paths: [join(root, 'elsewhere.ts')] }), null);
  assert.equal(await modeRuling(auto, { kind: 'edit', paths: ['../escape.ts'] }), null);
  assert.equal(await modeRuling(auto, { kind: 'edit', paths: [] }), null, 'an edit that names no file is asked about');
  assert.equal(await modeRuling(auto, { kind: 'other' }), null);
  assert.equal(await modeRuling(auto, undefined), null);
});

test('a linked folder cannot carry an Auto edit outside', { skip: process.platform === 'win32' }, async (t) => {
  const { root, project } = await folder(t);
  await mkdir(join(root, 'outside'));
  await symlink(join(root, 'outside'), join(project, 'link'));
  assert.equal(await insideFolder(project, join(project, 'link', 'x.ts')), false);
  assert.equal(await insideFolder(project, join(project, 'src', 'deep', 'x.ts')), true);
});

test('Planning refuses everything but reading, and Ask leaves every request to the phone', async () => {
  const planning = { mode: 'planning', root: '/work' };
  for (const kind of ['command', 'edit', 'other']) assert.equal(await modeRuling(planning, { kind, paths: ['/work/a'] }), 'deny', kind);
  assert.equal(await modeRuling(planning, { kind: 'read' }), null);
  for (const kind of ['command', 'edit', 'read']) assert.equal(await modeRuling({ mode: 'ask' }, { kind }), null);
});

test('the approval service settles a request by the chat’s mode, and still records it', async (t) => {
  const { root, project } = await folder(t);
  const modes = createChatModes({ gateHome: root });
  await modes.set('env', 'auto-chat', 'auto', project);
  await modes.set('env', 'plan-chat', 'planning', project);
  const recorded = [];
  const approvals = new ApprovalService({
    ledger: { begin: (record) => recorded.push(['begin', record.tool]), record: (_r, outcome) => recorded.push(['record', outcome]), recent: () => [], close() {} },
    chatRuling: (request) => modes.ruling(request),
  });
  const ask = (sessionId, change) => approvals.normalize({
    type: 'workspace_write', environmentId: 'env', runId: sessionId, operation: 'Bash', summary: 'npm test', change,
  });
  const ran = await ask('auto-chat', { kind: 'command' });
  assert.equal(ran.decision, 'approve');
  assert.equal(ran.byMode, 'auto');
  const refused = await ask('plan-chat', { kind: 'command' });
  assert.equal(refused.decision, 'deny');
  assert.equal(refused.byMode, 'planning');
  const asked = await ask('plain-chat', { kind: 'command' });
  assert.equal(asked.decision, 'pending', 'a chat with no mode is asked about as before');
  assert.equal(approvals.list().length, 1);
  assert.deepEqual(recorded.filter(([what]) => what === 'record').map(([, outcome]) => outcome), ['approved', 'denied']);
});

test('each tool’s request is read as a command, an edit with its files, a read or something else', () => {
  assert.deepEqual(claudeChange('Bash', { command: 'ls' }), { kind: 'command' });
  assert.deepEqual(claudeChange('Edit', { file_path: '/w/a.ts' }), { kind: 'edit', paths: ['/w/a.ts'] });
  assert.deepEqual(claudeChange('Read', {}), { kind: 'read' });
  assert.deepEqual(claudeChange('mcp__x__y', {}), { kind: 'other' });
  assert.deepEqual(codexChange('item/commandExecution/requestApproval', {}), { kind: 'command' });
  assert.deepEqual(codexChange('applyPatchApproval', { changes: { 'src/a.ts': {} } }), { kind: 'edit', paths: ['src/a.ts'] });
  assert.deepEqual(codexChange('item/fileChange/requestApproval', {}), { kind: 'edit', paths: [] });
  assert.deepEqual(openCodeChange('bash'), { kind: 'command' });
  assert.deepEqual(openCodeChange('edit', { patterns: ['src/a.ts'] }), { kind: 'edit', paths: ['src/a.ts'] });
  assert.deepEqual(openCodeChange('external_directory'), { kind: 'other' });
  assert.deepEqual(acpChange({ kind: 'execute' }), { kind: 'command' });
  assert.deepEqual(acpChange({ kind: 'edit', locations: [{ path: '/w/b.ts' }] }), { kind: 'edit', paths: ['/w/b.ts'] });
  assert.deepEqual(acpChange({ kind: 'search' }), { kind: 'read' });
});

test('what a mode decided is kept for the chat to show, and stays after the chat goes back to Ask', async (t) => {
  const { root, project } = await folder(t);
  let clock = 1_000;
  const modes = createChatModes({ gateHome: root, now: () => clock });
  await modes.set('env', 'c1', 'auto', project);
  clock = 2_000;
  assert.deepEqual(await modes.ruling({ environmentId: 'env', runId: 'c1', summary: 'Bash: {"command":"npm test"}\nmore', change: { kind: 'command' } }),
    { decision: 'approve', mode: 'auto' });
  assert.equal(await modes.ruling({ environmentId: 'env', runId: 'c1', summary: 'outside', change: { kind: 'edit', paths: ['/elsewhere/x'] } }), null,
    'a request the mode left to the phone is not listed');
  await modes.set('env', 'c1', 'planning', project);
  clock = 3_000;
  await modes.ruling({ environmentId: 'env', sessionId: 'c1', summary: 'edit src/a.ts', change: { kind: 'edit', paths: ['src/a.ts'] } });
  await modes.set('env', 'c1', 'ask');
  const again = createChatModes({ gateHome: root });
  assert.equal((await again.get('env', 'c1')).mode, 'ask');
  assert.deepEqual((await again.rulings('env', 'c1')).map((entry) => [entry.at, entry.decision, entry.mode, entry.kind, entry.summary]), [
    [2_000, 'approve', 'auto', 'command', 'Bash: {"command":"npm test"} more'],
    [3_000, 'deny', 'planning', 'edit', 'edit src/a.ts'],
  ]);
  assert.equal(await again.ruling({ environmentId: 'env', runId: 'c1', change: { kind: 'command' } }), null, 'Ask decides nothing');
});

test('what a chat must be put back to after Planning outlives a restart, and Ask', async (t) => {
  const { root } = await folder(t);
  const modes = createChatModes({ gateHome: root });
  await modes.hold('env', 'c1', { type: 'workspaceWrite' });
  await modes.set('env', 'c1', 'planning', '/work');
  await modes.set('env', 'c1', 'ask');
  const again = createChatModes({ gateHome: root });
  await again.ready();
  assert.deepEqual(again.held('env', 'c1'), { type: 'workspaceWrite' });
  await again.hold('env', 'c1', null);
  const third = createChatModes({ gateHome: root });
  await third.ready();
  assert.equal(third.held('env', 'c1'), undefined);
});

test('a tool that cannot ask offers only its own modes, and starts on one of them', async (t) => {
  const { root } = await folder(t);
  const modes = createChatModes({ gateHome: root });
  modes.limit('agy', { modes: ['planning', 'auto'], start: 'planning' });
  assert.deepEqual(modes.choices('agy'), { modes: ['planning', 'auto'], start: 'planning' });
  assert.deepEqual(modes.choices('cl'), { modes: ['ask', 'auto', 'planning'], start: 'ask' });
  assert.equal((await modes.get('agy', 's1')).mode, 'planning');
  assert.equal(modes.peek('agy', 's1').mode, 'planning');
  await assert.rejects(modes.set('agy', 's1', 'ask'), { code: 'bad_mode' });
  const command = { environmentId: 'agy', runId: 's1', summary: 'dir', change: { kind: 'command' } };
  // A chat nobody has set is on Planning, so a command is refused, not asked about.
  assert.deepEqual(await modes.ruling(command), { decision: 'deny', mode: 'planning' });
  assert.equal((await modes.rulings('agy', 's1')).length, 1);
  await modes.set('agy', 's1', 'auto', root);
  assert.deepEqual(await modes.ruling(command), { decision: 'approve', mode: 'auto' });
});
