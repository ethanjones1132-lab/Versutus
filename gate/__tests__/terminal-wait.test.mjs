import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createGate } from '../core/server.mjs';
import { DeviceTokenStore } from '../core/device-tokens.mjs';
import { createPtySessions } from '../core/cli-environments/pty-terminal.mjs';
import { fakePtyRuntime } from './fixtures/fake-pty-runtime.mjs';

// A shell that waits outlives its stream, so who may find it again, join it or
// end it has to be decided on the real routes.

const kindModulePath = fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url));
const cleanups = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function makeGate(scopesByDevice = {}) {
  const root = await mkdtemp(join(tmpdir(), 'gate-terminal-wait-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(kindModulePath, join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });

  const store = new DeviceTokenStore(join(root, '.device-tokens.json'));
  const tokens = {};
  for (const [deviceId, scopes] of Object.entries(scopesByDevice)) {
    tokens[deviceId] = await store.issue(deviceId, { role: 'operator', scopes });
  }

  const fake = fakePtyRuntime();
  const ptySessions = createPtySessions({ runtime: fake, shell: () => ({ command: 'fake', args: [] }) });
  const gate = await createGate({ root, port: 0, gateHome: join(root, '.gate-home'), ptySessions });
  let closing = null;
  const close = () => (closing ??= gate.close());
  cleanups.push(close);

  const base = `http://127.0.0.1:${gate.port}`;
  const headers = (token) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token ?? gate.token}` });

  /** One stream as the phone reads it: named events in order, null at the end. */
  async function stream(query, token) {
    const controller = new AbortController();
    const response = await fetch(`${base}/v1/terminal/stream?${query}`, { headers: headers(token), signal: controller.signal });
    assert.equal(response.status, 200);
    cleanups.push(() => controller.abort());
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const next = async () => {
      for (;;) {
        const end = buffer.indexOf('\n\n');
        if (end !== -1) {
          const lines = buffer.slice(0, end).split('\n');
          buffer = buffer.slice(end + 2);
          const data = lines.find((line) => line.startsWith('data: '));
          if (!data) continue;
          const event = lines.find((line) => line.startsWith('event: '));
          return { event: event?.slice(7), data: JSON.parse(data.slice(6)) };
        }
        const { done, value } = await reader.read();
        if (done) return null;
        buffer += decoder.decode(value, { stream: true });
      }
    };
    return { next, drop: () => controller.abort() };
  }

  const request = async (method, path, body, token) => {
    const response = await fetch(`${base}${path}`, {
      method, headers: headers(token), ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  const list = async (token) => (await request('GET', '/v1/terminal/sessions', null, token)).body.sessions;

  return { gate, close, base, ptySessions, children: fake.children, tokens, stream, request, list };
}

async function until(check, what, ms = 5_000) {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function nextScreen(stream, accept = () => true) {
  for (;;) {
    const frame = await stream.next();
    assert.ok(frame, 'the stream ended while a screen was expected');
    if (frame.event === 'screen' && accept(frame.data)) return frame.data;
  }
}

const rows = (screen) => screen.lines.map((line) => line.runs.map((run) => run.t).join(''));

const OPEN = 'mode=pty&wait=1&cols=40&rows=8';

test('a waiting shell lives through a closed stream and gives its screen back', async () => {
  const { stream, request, list, children, ptySessions } = await makeGate();
  const first = await stream(OPEN);
  const { data: opened } = await first.next();
  assert.equal(opened.mode, 'pty');
  await request('POST', '/v1/terminal/input', { sid: opened.sid, data: 'make\r' });
  assert.deepEqual(children[0].written, ['make\r']);
  children[0].print('building');
  await nextScreen(first, (screen) => rows(screen).includes('building'));
  first.drop();
  await until(() => ptySessions.get(opened.sid)?.attached === false, 'the shell to be let go');

  // A send that crosses the reconnect still lands.
  const late = await request('POST', '/v1/terminal/input', { sid: opened.sid, data: 'y' });
  assert.equal(late.status, 200);
  assert.equal((await list())[0].attached, false);

  const second = await stream(`mode=pty&wait=1&sid=${opened.sid}&cols=60&rows=10`);
  assert.deepEqual(await second.next(), { event: 'session', data: { sid: opened.sid, mode: 'pty', cols: 60, rows: 10 } });
  const screen = await nextScreen(second);
  assert.equal(screen.full, true);
  assert.equal(screen.cols, 60, 'the new size is applied before the first full frame');
  assert.ok(rows(screen).includes('building'));
  assert.equal(children[0].killed, false);
  assert.equal(children.length, 1);
});

test('an older app\'s shell still ends with its stream', async () => {
  const { stream, children, list } = await makeGate();
  const first = await stream('mode=pty');
  await first.next();
  first.drop();
  await until(() => children[0].killed, 'the shell to end');
  assert.deepEqual(await list(), []);
});

test('another device cannot see, join or close it', async () => {
  const { stream, request, list, children, tokens } = await makeGate({
    mine: ['terminal:use'], theirs: ['terminal:use'],
  });
  const first = await stream(OPEN, tokens.mine);
  const { data: { sid } } = await first.next();

  assert.deepEqual(await list(tokens.theirs), []);
  const joined = await stream(`mode=pty&wait=1&sid=${sid}`, tokens.theirs);
  const refused = await joined.next();
  assert.equal(refused.event, 'session');
  assert.equal(refused.data.code, 'unknown_session');
  assert.ok(refused.data.error);
  assert.equal(await joined.next(), null);
  for (const [path, body] of [['/v1/terminal/input', { sid, data: 'x' }], ['/v1/terminal/close', { sid }]]) {
    const answer = await request('POST', path, body, tokens.theirs);
    assert.equal(answer.status, 404, path);
    assert.equal(answer.body.error.code, 'unknown_session', path);
  }
  assert.deepEqual(children[0].written, []);
  assert.equal(children[0].killed, false);
  assert.equal(children.length, 1, 'a refused join opens nothing');

  assert.equal((await list(tokens.mine))[0].sid, sid);
  const closed = await request('POST', '/v1/terminal/close', { sid }, tokens.mine);
  assert.deepEqual(closed.body, { ok: true });
  assert.equal(children[0].killed, true);
  assert.equal(await nextEnd(first), null, 'the closed shell\'s stream ends');
});

/** Read past any screen frames to the end of the stream. */
async function nextEnd(stream) {
  let frame = await stream.next();
  while (frame?.event === 'screen') frame = await stream.next();
  return frame;
}

test('an unknown sid is refused rather than opened', async () => {
  const { stream, children } = await makeGate();
  const joined = await stream('mode=pty&wait=1&sid=gone');
  assert.equal((await joined.next()).data.code, 'unknown_session');
  assert.equal(children.length, 0);
});

test('a second stream takes the shell and the first closing does not detach it', async () => {
  const { stream, children, ptySessions } = await makeGate();
  const first = await stream(OPEN);
  const { data: { sid } } = await first.next();
  const second = await stream(`mode=pty&wait=1&sid=${sid}`);
  await second.next();

  let frame = await first.next();
  while (frame?.event === 'screen') frame = await first.next();
  assert.equal(frame.event, 'detached');
  assert.equal(await first.next(), null);
  first.drop();
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.equal(ptySessions.get(sid).attached, true);
  assert.equal(children[0].killed, false);
  children[0].print('still here');
  await nextScreen(second, (screen) => rows(screen).includes('still here'));
});

test('revoking the device ends its shells', async () => {
  const { stream, request, ptySessions, children, tokens } = await makeGate({ lost: ['terminal:use'] });
  const watched = await stream(OPEN, tokens.lost);
  await watched.next();
  const left = await stream(OPEN, tokens.lost);
  const { data: { sid } } = await left.next();
  left.drop();
  await until(() => ptySessions.get(sid)?.attached === false, 'the shell to be let go');

  const revoked = await request('POST', '/v1/capabilities/rpc', { method: 'device.revoke', params: { deviceId: 'lost' } });
  assert.equal(revoked.status, 200);
  assert.deepEqual(ptySessions.list('lost'), []);
  assert.deepEqual(children.map((child) => child.killed), [true, true]);
  assert.equal(await nextEnd(watched), null, 'the revoked phone stops being sent to');
});

test('closing the Gate ends waiting shells', async () => {
  const { stream, close, ptySessions, children } = await makeGate();
  const first = await stream(OPEN);
  const { data: { sid } } = await first.next();
  first.drop();
  await until(() => ptySessions.get(sid)?.attached === false, 'the shell to be let go');
  await close();
  assert.equal(children[0].killed, true);
  assert.equal(ptySessions.size, 0);
});

test('these routes refuse a grant without terminal:use', async () => {
  const { base, request, tokens, children } = await makeGate({ chat: ['chat:send'] });
  const response = await fetch(`${base}/v1/terminal/stream?${OPEN}&sid=any`, {
    headers: { Authorization: `Bearer ${tokens.chat}` },
  });
  assert.equal(response.status, 403);
  await response.body?.cancel();
  for (const [method, path, body] of [['GET', '/v1/terminal/sessions'], ['POST', '/v1/terminal/close', { sid: 'any' }]]) {
    const answer = await request(method, path, body, tokens.chat);
    assert.equal(answer.status, 403, path);
    assert.equal(answer.body.error.code, 'scope_required', path);
  }
  assert.equal(children.length, 0);
});
