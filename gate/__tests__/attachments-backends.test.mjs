/**
 * A photo or a file attached on the phone must reach the agent behind each CLI
 * backend, in the shape that CLI takes.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { createClaudeCodeBackend, transcriptDirFor } from '../core/cli-environments/backends/claude-code.mjs';
import { createCodexBackend } from '../core/cli-environments/backends/codex.mjs';
import { createOpenCodeBackend } from '../core/cli-environments/backends/opencode.mjs';
import { createAcpBackend } from '../core/cli-environments/backends/acp.mjs';
import { claudeCodeAdapter } from '../core/cli-environments/adapters/claude-code.mjs';
import { codexAdapter } from '../core/cli-environments/adapters/codex.mjs';
import { opencodeAdapter } from '../core/cli-environments/adapters/opencode.mjs';
import { acpAdapter } from '../core/cli-environments/adapters/acp.mjs';

const roots = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), 'attach-backend-'));
  roots.push(root);
  return root;
}

const b64 = (text) => Buffer.from(text).toString('base64');
const PHOTO = `data:image/png;base64,${b64('pixels')}`;
const images = [{ type: 'image_url', image_url: { url: PHOTO } }];
const files = [{ type: 'file', file: { filename: 'notes.md', file_data: b64('# hi') } }];

const SESSION_ID = '896a9c65-7554-453a-8e20-ccf419617968';

test('every CLI adapter tells the app it takes images and files', () => {
  for (const adapter of [claudeCodeAdapter, codexAdapter, opencodeAdapter, acpAdapter]) {
    assert.ok(adapter.capabilities.includes('image-input'), `${adapter.id} image-input`);
    assert.ok(adapter.capabilities.includes('file-input'), `${adapter.id} file-input`);
  }
});

async function claudeTurn(turn) {
  const home = await makeRoot();
  const root = await makeRoot();
  const cwd = 'C:\\Projects\\Versutus';
  await mkdir(transcriptDirFor(home, cwd), { recursive: true });
  let args = null;
  const backend = createClaudeCodeBackend({
    claudeHome: home, cwd, executablePath: 'claude.exe', attachmentRoot: root,
    spawnImpl: (_cmd, argv) => {
      args = argv;
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      setTimeout(() => {
        child.stdout.emit('data', `${JSON.stringify({ type: 'result', subtype: 'success', result: 'ok', num_turns: 1 })}\n`);
        child.emit('close', 0);
      }, 5);
      return child;
    },
  });
  await backend.sendMessage(SESSION_ID, turn);
  return { backend, args };
}

test('Claude Code is given the attachments as files it may read', async () => {
  const { backend, args } = await claudeTurn({ text: 'what is this', images, files });
  assert.equal(backend.supportsContentParts, true);
  const directory = args[args.indexOf('--add-dir') + 1];
  // --add-dir takes several values, so a flag has to follow or it eats the prompt.
  assert.match(args[args.indexOf('--add-dir') + 2], /^--/);
  const prompt = args.at(-1);
  assert.match(prompt, /^what is this\n/);
  const paths = prompt.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2));
  assert.equal(paths.length, 2);
  for (const path of paths) assert.equal(dirname(path), directory);
  assert.equal(String(await readFile(paths[0])), 'pixels');
  assert.equal(String(await readFile(paths[1])), '# hi');
});

test('a Claude Code turn with nothing attached is launched as before', async () => {
  const { args } = await claudeTurn({ text: 'hello' });
  assert.equal(args.includes('--add-dir'), false);
  assert.equal(args.at(-1), 'hello');
});

test('Codex is sent the photo inline and the file by path', async () => {
  const root = await makeRoot();
  const calls = [];
  let emit = () => {};
  const backend = createCodexBackend({
    cwd: 'C:\\ws',
    attachmentRoot: root,
    subscribe: (handler) => { emit = handler; return () => { emit = () => {}; }; },
    rpc: {
      async request(method, params) {
        calls.push({ method, params });
        if (method === 'turn/start') {
          setTimeout(() => emit({ method: 'turn/completed', params: { threadId: 'th_1' } }), 5);
          return { turnId: 'tu_1' };
        }
        return {};
      },
      notify() {},
    },
  });
  assert.equal(backend.supportsContentParts, true);
  await backend.sendMessage('th_1', { text: 'look', model: { modelId: 'gpt-x' }, images, files });
  const [text, photo, ...rest] = calls.find((call) => call.method === 'turn/start').params.input;
  assert.deepEqual(photo, { type: 'image', url: PHOTO });
  assert.equal(rest.length, 0);
  assert.equal(text.type, 'text');
  const path = text.text.split('\n').find((line) => line.startsWith('- ')).slice(2);
  assert.equal(String(await readFile(path)), '# hi');
});

const json = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers({ 'content-type': 'application/json' }),
  async text() { return JSON.stringify(body); },
  async json() { return body; },
});
const html = { ok: true, status: 200, headers: new Headers({ 'content-type': 'text/html' }), async text() { return '<!doctype html>'; } };

/** An OpenCode server that records the prompt and then refuses it, ending the turn. */
function openCodeServer(major) {
  const prompts = [];
  const fetchImpl = async (url, init = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
    if (path === '/session') return major >= 2 ? html : json([]);
    if (path === '/api/info') return json({ version: '2.1.4' });
    if (path.endsWith('/prompt') || path.endsWith('/prompt_async')) {
      prompts.push(JSON.parse(init.body));
      return json({ name: 'Refused' }, 500);
    }
    if (path.startsWith('/api/agent')) return json({ data: [{ id: 'helper', name: 'Helper', mode: 'all' }] });
    if (init.method === 'POST') return json({ data: {} });
    return json({ name: 'NotFound' }, 404);
  };
  const backend = createOpenCodeBackend({ baseUrl: 'http://127.0.0.1:4096', fetchImpl, password: 'test-only' });
  return { backend, prompts };
}

test('OpenCode 2.x gets the attachments as prompt files, through a Bot too', async () => {
  const { backend, prompts } = openCodeServer(2);
  assert.equal(backend.supportsContentParts, true);
  const bot = await backend.forBot('helper');
  assert.equal(bot.supportsContentParts, true);
  await assert.rejects(bot.sendMessage('ses_1', { text: 'look', images, files }));
  assert.deepEqual(prompts, [{
    text: 'look',
    files: [
      { uri: PHOTO, name: 'image-1.png' },
      { uri: `data:text/markdown;base64,${b64('# hi')}`, name: 'notes.md' },
    ],
  }]);
});

test('OpenCode 1.x gets the attachments as file parts', async () => {
  const { backend, prompts } = openCodeServer(1);
  await assert.rejects(backend.sendMessage('ses_1', { text: 'look', images }));
  assert.deepEqual(prompts[0].parts, [
    { type: 'text', text: 'look' },
    { type: 'file', mime: 'image/png', filename: 'image-1.png', url: PHOTO },
  ]);
});

async function acpTurn(promptCapabilities, turn) {
  const root = await makeRoot();
  const calls = [];
  const backend = createAcpBackend({
    cwd: 'C:\\ws',
    attachmentRoot: root,
    record: { id: 'agent', label: 'Agent' },
    agentInfo: { agentCapabilities: { promptCapabilities } },
    rpc: {
      async request(method, params) {
        calls.push({ method, params });
        if (method === 'session/new') return { sessionId: 's1' };
        return { stopReason: 'end_turn' };
      },
      notify() {},
    },
  });
  await backend.createSession();
  await backend.sendMessage('s1', turn);
  return { backend, prompt: calls.find((call) => call.method === 'session/prompt').params.prompt };
}

test('an ACP agent that takes images and embedded files is sent both inline', async () => {
  const pdf = { type: 'file', file: { filename: 'a.pdf', file_data: b64('%PDF') } };
  const { backend, prompt } = await acpTurn(
    { image: true, embeddedContext: true },
    { text: 'look', images, files: [...files, pdf] },
  );
  assert.equal(backend.supportsContentParts, true);
  assert.deepEqual(prompt, [
    { type: 'text', text: 'look' },
    { type: 'image', mimeType: 'image/png', data: b64('pixels') },
    { type: 'resource', resource: { uri: 'file:///notes.md', mimeType: 'text/markdown', text: '# hi' } },
    { type: 'resource', resource: { uri: 'file:///a.pdf', mimeType: 'application/pdf', blob: b64('%PDF') } },
  ]);
});

test('an ACP agent that takes neither is given paths instead of nothing', async () => {
  const { prompt } = await acpTurn({}, { text: 'look', images, files });
  assert.equal(prompt.length, 1);
  const paths = prompt[0].text.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2));
  assert.equal(paths.length, 2);
  assert.equal(String(await readFile(paths[0])), 'pixels');
});

test('an ACP conversation remembers what was attached', async () => {
  const { backend } = await acpTurn({ image: true }, { text: '', images });
  const [first] = await backend.listMessages('s1');
  assert.deepEqual(first.content, [{ type: 'text', text: 'Attached: image-1.png' }]);
});

test('OpenCode and Codex pass on what each model says it can take', async () => {
  const openCode = createOpenCodeBackend({
    baseUrl: 'http://127.0.0.1:4096',
    password: 'test-only',
    fetchImpl: async (url) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
      if (path === '/session') return html;
      if (path === '/api/info') return json({ version: '2.1.4' });
      return json({ data: [
        { id: 'seer', providerID: 'opencode', capabilities: { input: ['text', 'image'] } },
        { id: 'plain', providerID: 'opencode' },
      ] });
    },
  });
  const [seer, plain] = await openCode.listModels();
  assert.deepEqual(seer.input_modalities, ['text', 'image']);
  assert.equal('input_modalities' in plain, false);

  const codex = createCodexBackend({
    cwd: 'C:\\ws',
    rpc: { async request() { return { data: [{ id: 'gpt-x', inputModalities: ['text'] }] }; }, notify() {} },
  });
  const [model] = await codex.listModels();
  assert.deepEqual(model.input_modalities, ['text']);
});
