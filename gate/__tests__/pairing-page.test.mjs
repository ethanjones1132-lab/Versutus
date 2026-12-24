import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { runInNewContext } from 'node:vm';

import { handlePairingPage } from '../core/routes/pairing-page.mjs';
import { PairingStore } from '../core/pairing.mjs';
import { pairingQrMatrix } from '../core/qr-code.mjs';
import { DeviceTokenStore } from '../core/device-tokens.mjs';
import { handlePublicRoute } from '../core/routes/public.mjs';

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'gate-pairing-page-'));
  return {
    pairing: new PairingStore(join(dir, 'pairing.json')),
    deviceTokens: new DeviceTokenStore(join(dir, 'device-tokens.json')),
  };
}

function request({ method = 'GET', url = '/pair', address = '127.0.0.1', headers = {}, body = '' } = {}) {
  const req = Readable.from(body ? [Buffer.from(body)] : []);
  req.url = url;
  req.method = method;
  req.headers = { host: 'localhost:8760', ...headers };
  req.socket = { remoteAddress: address };
  return req;
}

function response() {
  const res = new EventEmitter();
  res.writeHead = (status, headers = {}) => {
    res.statusCode = status;
    res.headers = headers;
  };
  res.end = (body = '') => { res.body = String(body); };
  return res;
}

async function getPage({ pairing, deviceTokens }, options = {}) {
  const res = response();
  await handlePairingPage({
    req: request(options),
    res,
    pathname: '/pair',
    method: 'GET',
    pairing,
    deviceTokens,
    port: 8760,
  });
  return res;
}

async function post({ pairing, deviceTokens }, action, body, headers = {}) {
  const res = response();
  await handlePairingPage({
    req: request({
      method: 'POST',
      url: `/pair/${action}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body,
    }),
    res,
    pathname: `/pair/${action}`,
    method: 'POST',
    pairing,
    deviceTokens,
    port: 8760,
  });
  return res;
}

function csrf(page) {
  return page.body.match(/name="csrf" value="([a-f0-9]{64})"/)?.[1];
}

async function addRequest(pairing, deviceId = 'phone-12345678') {
  return await pairing.addPending({
    deviceId,
    publicKeyB64Url: 'public-key-must-not-render',
    clientId: 'versutus-mobile',
    name: 'Ethan’s phone',
    model: 'Pixel',
    role: 'operator',
    scopes: ['chat:send'],
  });
}

// Every scope a fresh Versutus pairing asks for: the acting scopes from the
// Gate's DEVICE_ACT_SCOPES/DEVICE_RPC_SCOPES tables plus the two read scopes.
const ALL_KNOWN_SCOPES = [
  'chat:send', 'chat:read', 'runs:start', 'runs:read', 'terminal:use', 'sessions:manage',
  'providers:manage', 'environments:manage', 'routines:manage', 'capabilities:manage',
  'devices:manage', 'voice:manage', 'bots:manage',
];

function accessBody(overrides = {}) {
  return {
    device: { id: 'phone-window', publicKey: 'phone-key', clientId: 'versutus-mobile' },
    signature: 'signature',
    signedAtMs: Date.now(),
    role: 'operator',
    scopes: ['chat:send'],
    ...overrides,
  };
}

async function access(state, body) {
  let status;
  let payload;
  await handlePublicRoute({
    req: { url: '/.well-known/gateway/access', headers: {} },
    res: {
      writeHead(code) { status = code; },
      end(value) { payload = value; },
    },
    pathname: '/.well-known/gateway/access',
    method: 'POST',
    pairing: state.pairing,
    deviceTokens: state.deviceTokens,
    verifySignedAccessRequest: () => ({ ok: true }),
    readJsonBody: async () => body,
  });
  return { status, body: JSON.parse(payload) };
}

test('loopback GET lists a pending phone without exposing credentials or tokens', async () => {
  const state = await fixture();
  await addRequest(state.pairing);
  const page = await getPage(state);

  assert.equal(page.statusCode, 200);
  assert.match(page.body, /Ethan’s phone/);
  assert.match(page.body, /Pixel/);
  assert.match(page.body, /phone-12/);
  assert.match(page.body, /Approve/);
  assert.match(page.body, /Deny/);
  assert.match(page.body, /pairing window is closed/i);
  assert.doesNotMatch(page.body, /public-key-must-not-render/);
  // The page's own CSRF token (64 hex chars) is expected; nothing else that
  // looks like a device token or key may appear.
  const withoutCsrf = page.body.replace(/name="csrf" value="[a-f0-9]{64}"/g, 'name="csrf" value=""');
  assert.doesNotMatch(withoutCsrf, /[A-Za-z0-9_-]{43}/);
  assert.doesNotMatch(page.body, /http-equiv="refresh"/);
  assert.match(page.body, /\/pair\/state/, 'the page follows the state by script');
  assert.ok(csrf(page));
});

test('non-loopback and forwarded requests are forbidden', async () => {
  const state = await fixture();
  const remote = await getPage(state, { address: '192.168.1.20' });
  assert.equal(remote.statusCode, 403);
  const forwarded = await getPage(state, { headers: { 'x-forwarded-for': '127.0.0.1' } });
  assert.equal(forwarded.statusCode, 403);
  const standardForwarded = await getPage(state, { headers: { forwarded: 'for=127.0.0.1' } });
  assert.equal(standardForwarded.statusCode, 403);
});

// DNS rebinding: a page whose domain now resolves to 127.0.0.1 reaches the Gate
// over loopback from the PC's own browser, with its own Host. The socket alone
// cannot tell, so the Host must be loopback too; proxies say so in headers.
test('a loopback socket with a non-loopback Host, or a proxy header, is forbidden', async () => {
  const state = await fixture();
  for (const host of ['evil.example:8760', 'ethanspc.tail3a.ts.net:8760', '192.168.1.20:8760']) {
    const rebound = await getPage(state, { headers: { host } });
    assert.equal(rebound.statusCode, 403, host);
  }
  for (const headers of [{ 'x-real-ip': '10.0.0.5' }, { 'tailscale-user-login': 'someone@example.com' }]) {
    const proxied = await getPage(state, { headers });
    assert.equal(proxied.statusCode, 403, JSON.stringify(headers));
  }
  for (const host of ['localhost:8760', '127.0.0.1:8760', '[::1]:8760']) {
    const ok = await getPage(state, { headers: { host } });
    assert.equal(ok.statusCode, 200, host);
  }
});

test('approve refuses missing or incorrect CSRF tokens without changing pending state', async () => {
  const state = await fixture();
  const requestId = await addRequest(state.pairing);
  const noToken = await post(state, 'approve', `requestId=${requestId}`);
  const wrongToken = await post(state, 'approve', `csrf=${'0'.repeat(64)}&requestId=${requestId}`);

  assert.equal(noToken.statusCode, 403);
  assert.equal(wrongToken.statusCode, 403);
  assert.equal((await state.pairing.listPending()).length, 1);
  assert.deepEqual(await state.deviceTokens.list(), []);
});

test('valid CSRF approval issues a device grant, available to the phone access route only', async () => {
  const state = await fixture();
  const requestId = await addRequest(state.pairing);
  const page = await getPage(state);
  const token = csrf(page);
  assert.ok(token);
  const approved = await post(
    state,
    'approve',
    new URLSearchParams({ csrf: token, requestId }).toString(),
    { origin: 'http://localhost:8760', 'sec-fetch-site': 'same-origin' },
  );

  assert.equal(approved.statusCode, 303);
  assert.deepEqual(await state.pairing.listPending(), []);
  const grants = await state.deviceTokens.list();
  assert.equal(grants.length, 1);
  assert.equal(grants[0].deviceId, 'phone-12345678');

  let status;
  let body;
  await handlePublicRoute({
    req: { url: '/.well-known/gateway/access', headers: {} },
    res: {
      writeHead(code) { status = code; },
      end(value) { body = value; },
    },
    pathname: '/.well-known/gateway/access',
    method: 'POST',
    pairing: state.pairing,
    deviceTokens: state.deviceTokens,
    verifySignedAccessRequest: () => ({ ok: true }),
    readJsonBody: async () => ({
      device: { id: 'phone-12345678', publicKey: 'phone-key' },
      signature: 'signature',
      signedAtMs: Date.now(),
      role: 'operator',
      scopes: ['chat:send'],
    }),
  });
  const phoneAnswer = JSON.parse(body);
  assert.equal(status, 200);
  assert.equal(phoneAnswer.status, 'granted');
  assert.equal(phoneAnswer.token, grants[0].token);

  const refreshedPage = await getPage(state);
  assert.doesNotMatch(refreshedPage.body, new RegExp(grants[0].token));
});

test('deny removes a pending request without issuing a device token', async () => {
  const state = await fixture();
  const requestId = await addRequest(state.pairing);
  const page = await getPage(state);
  const denied = await post(
    state,
    'deny',
    new URLSearchParams({ csrf: csrf(page), requestId }).toString(),
    { origin: 'http://localhost:8760' },
  );

  assert.equal(denied.statusCode, 303);
  assert.deepEqual(await state.pairing.listPending(), []);
  assert.deepEqual(await state.deviceTokens.list(), []);
});

test('same-origin checks reject cross-site POSTs even when the token is valid', async () => {
  const state = await fixture();
  const requestId = await addRequest(state.pairing);
  const page = await getPage(state);
  const denied = await post(
    state,
    'approve',
    new URLSearchParams({ csrf: csrf(page), requestId }).toString(),
    { origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' },
  );

  assert.equal(denied.statusCode, 403);
  assert.equal((await state.pairing.listPending()).length, 1);
});

test('a pending row shows the role, a count and every scope, and Approve issues exactly the clamped set', async () => {
  const state = await fixture();
  const requestId = await state.pairing.addPending({
    deviceId: 'phone-full',
    publicKeyB64Url: 'public-key-must-not-render',
    clientId: 'versutus-mobile',
    name: 'Ethan’s phone',
    model: 'Pixel',
    role: 'operator',
    scopes: [...ALL_KNOWN_SCOPES, 'root:everything'],
  });

  const page = await getPage(state);
  // The count carries the breadth in one phrase, before the list.
  assert.match(page.body, /13 scopes — full operator/);
  for (const scope of ALL_KNOWN_SCOPES) {
    assert.ok(page.body.includes(scope), `the row must name ${scope}`);
  }
  // Acting scopes carry the plain words of the Gate's own tables.
  assert.match(page.body, /open a shell/);
  assert.match(page.body, /send a chat turn/);
  assert.match(page.body, /revoke a paired device/);
  // The unknown scope is trimmed, not rendered, and the row says so.
  assert.doesNotMatch(page.body, /root:everything/);
  assert.match(page.body, /trimmed/i);

  const approved = await post(
    state,
    'approve',
    new URLSearchParams({ csrf: csrf(page), requestId }).toString(),
    { origin: 'http://localhost:8760' },
  );
  assert.equal(approved.statusCode, 303);
  const grants = await state.deviceTokens.list();
  assert.equal(grants.length, 1);
  assert.equal(grants[0].role, 'operator');
  assert.deepEqual(grants[0].scopes, ALL_KNOWN_SCOPES);
});

test('a role the Gate does not know is refused at approve, and the request stays for the operator', async () => {
  const state = await fixture();
  const rootId = await state.pairing.addPending({
    deviceId: 'phone-root', publicKeyB64Url: 'key', clientId: 'versutus-mobile', role: 'root', scopes: ['chat:send'],
  });
  const emptyId = await state.pairing.addPending({
    deviceId: 'phone-empty-role', publicKeyB64Url: 'key', clientId: 'versutus-mobile', role: '', scopes: [],
  });

  const page = await getPage(state);
  assert.match(page.body, /does not know this role/i);
  assert.match(page.body, /Approve will refuse/);

  const token = csrf(page);
  for (const requestId of [rootId, emptyId]) {
    const refused = await post(
      state,
      'approve',
      new URLSearchParams({ csrf: token, requestId }).toString(),
      { origin: 'http://localhost:8760' },
    );
    assert.equal(refused.statusCode, 403, requestId);
  }
  assert.deepEqual(await state.deviceTokens.list(), []);
  assert.equal((await state.pairing.listPending()).length, 2, 'a refused approve must not consume the request');
});

test('the open-window grant is clamped at the Gate and refuses an unknown role', async () => {
  const state = await fixture();
  const code = await state.pairing.openWindow(60_000);

  const granted = await access(state, accessBody({ code, scopes: [...ALL_KNOWN_SCOPES, 'root:everything'] }));
  assert.equal(granted.status, 200);
  assert.equal(granted.body.status, 'granted');
  assert.equal(granted.body.role, 'operator');
  assert.deepEqual(granted.body.scopes, ALL_KNOWN_SCOPES);
  const grants = await state.deviceTokens.list();
  assert.equal(grants.length, 1);
  assert.deepEqual(grants[0].scopes, ALL_KNOWN_SCOPES);

  const dedupeCode = await state.pairing.openWindow(60_000);
  const deduped = await access(state, accessBody({
    device: { id: 'phone-dupes', publicKey: 'phone-key', clientId: 'versutus-mobile' },
    code: dedupeCode,
    scopes: ['runs:read', 'chat:send', 'runs:read'],
  }));
  assert.equal(deduped.status, 200);
  assert.deepEqual(deduped.body.scopes, ['runs:read', 'chat:send'], 'order is kept and duplicates collapse');

  for (const role of ['root', '']) {
    const roleCode = await state.pairing.openWindow(60_000);
    const refused = await access(state, accessBody({
      device: { id: `phone-${role || 'empty'}`, publicKey: 'phone-key', clientId: 'versutus-mobile' },
      code: roleCode,
      role,
      scopes: ['chat:send'],
    }));
    assert.equal(refused.status, 403);
    assert.equal(refused.body.status, 'denied');
  }
  assert.equal((await state.deviceTokens.list()).length, 2, 'no grant rides an unknown role');
});

test('the live pairing page renders its QR payload without consuming or rotating the single-use code', async () => {
  const state = await fixture();
  const code = await state.pairing.openWindow(60_000);
  const expectedQrPath = pairingQrMatrix(code)
    .flatMap((row, y) => row.flatMap((dark, x) => dark ? [`M${x + 4} ${y + 4}h1v1h-1z`] : []))
    .join('');

  for (let render = 0; render < 2; render += 1) {
    const page = await getPage(state);
    assert.equal(page.statusCode, 200);
    assert.match(page.body, new RegExp(`<strong>${code}</strong>`));
    assert.match(page.body, new RegExp(`<svg[^>]*data-payload="${code}"`));
    assert.match(page.body, new RegExp(`aria-label="QR code for pairing code ${code}"`));
    assert.ok(page.body.includes(`<path d="${expectedQrPath}" fill="black"/>`), 'the QR modules encode the displayed pairing string');
    assert.equal(await state.pairing.activeCode(), code, 'rendering is read-only');
  }

  const granted = await access(state, accessBody({ code }));
  assert.equal(granted.status, 200, 'the code shown by the QR still works once');
  assert.equal(await state.pairing.activeCode(), null, 'successful use consumes the code');
  const afterUse = await getPage(state);
  assert.doesNotMatch(afterUse.body, /data-payload=/, 'a consumed code is no longer rendered');
});

test('a closed-window request is queued clamped, and one that asked for nothing grants nothing', async () => {
  const state = await fixture();

  const queued = await access(state, accessBody({ scopes: [...ALL_KNOWN_SCOPES, 'root:everything'] }));
  assert.equal(queued.status, 202);
  const [pending] = await state.pairing.listPending();
  assert.equal(pending.role, 'operator');
  assert.deepEqual(pending.scopes, ALL_KNOWN_SCOPES);

  const nothing = await access(state, accessBody({
    device: { id: 'phone-nothing', publicKey: 'phone-key', clientId: 'versutus-mobile' },
    scopes: [],
  }));
  assert.equal(nothing.status, 202);
  const emptyPending = (await state.pairing.listPending()).find((entry) => entry.deviceId === 'phone-nothing');
  assert.deepEqual(emptyPending.scopes, [], 'asking for nothing stays a grant of nothing');

  const page = await getPage(state);
  const approved = await post(
    state,
    'approve',
    new URLSearchParams({ csrf: csrf(page), requestId: nothing.body.requestId }).toString(),
    { origin: 'http://localhost:8760' },
  );
  assert.equal(approved.statusCode, 303);
  const grant = (await state.deviceTokens.list()).find((entry) => entry.deviceId === 'phone-nothing');
  assert.deepEqual(grant.scopes, []);
});

function stubRelay() {
  const calls = [];
  let status = null;
  let outcome = null;
  let paired = [];
  return {
    calls,
    setStatus(value) { status = value; },
    setOutcome(value) { outcome = value; },
    setPaired(value) { paired = value; },
    pairingStatus: () => status,
    pairingOutcome: () => outcome,
    listPairings: () => paired,
    async openPairing() { calls.push(['open']); outcome = null; status = { link: 'versutus://relay?r=wss%3A%2F%2Fr.example&k=K&p=P', expiresAt: Date.now() + 300_000, phone: null, triesLeft: 3, turn: 0 }; },
    async confirmPairing(code) {
      calls.push(['confirm', code]);
      if (!status?.phone) return false;
      if (code === '123456') { status = null; return true; }
      status = { ...status, triesLeft: status.triesLeft - 1 };
      if (status.triesLeft === 0) { status = null; outcome = 'codes'; }
      return false;
    },
    async cancelPairing() { calls.push(['cancel']); status = null; outcome = null; },
    async revoke(roomId) { calls.push(['revoke', roomId]); paired = paired.filter((entry) => entry.roomId !== roomId); return true; },
  };
}

const joinedStatus = (name = 'Pixel', over = {}) => ({
  link: 'versutus://relay?x', expiresAt: Date.now() + 240_000, phone: { name }, triesLeft: 3, turn: 1, ...over,
});

const ROOM = 'r'.repeat(64);
const phoneRow = (over = {}) => ({
  roomId: ROOM, name: 'Pixel', pairedAt: '2026-12-21T10:00:00.000Z', lastSeenAt: new Date(Date.now() - 5 * 60_000).toISOString(), here: false, ...over,
});

async function relayCall(state, relay, { method = 'GET', action = '', body = '', headers = {}, address, host, removeDevice } = {}) {
  const res = response();
  const pathname = action ? `/pair/${action}` : '/pair';
  await handlePairingPage({
    req: request({ method, url: pathname, address, headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body }),
    res,
    pathname,
    method,
    pairing: state.pairing,
    deviceTokens: state.deviceTokens,
    relay,
    removeDevice,
    port: 8760,
    ...(host === undefined ? {} : { host }),
  });
  return res;
}

async function relayPage(t) {
  const state = await fixture();
  const relay = stubRelay();
  const get = (options) => relayCall(state, relay, options);
  const token = csrf(await get());
  const send = (action, fields = {}) => get({ method: 'POST', action: `relay/${action}`, body: new URLSearchParams({ csrf: token, ...fields }).toString() });
  const view = async () => JSON.parse((await get({ action: 'state' })).body).view;
  return { state, relay, get, send, view, token };
}

const wifiPart = (body) => body.match(/<details[^>]*id="wifi"[^>]*>/)?.[0] ?? '';
const nonceOf = (res) => res.headers['Content-Security-Policy']?.match(/style-src 'nonce-([^']+)'/)?.[1];

test('every page is self-contained under a nonce that is fresh each time', async (t) => {
  const { get, state, token } = await relayPage(t);
  const first = await get();
  const second = await get();
  const nonce = nonceOf(first);
  assert.ok(nonce);
  assert.notEqual(nonceOf(second), nonce);
  assert.equal(first.headers['Content-Security-Policy'],
    `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'`);
  assert.equal(first.headers['Cache-Control'], 'no-store');
  assert.ok(first.body.includes(`<style nonce="${nonce}">`));
  assert.ok(first.body.includes(`<script nonce="${nonce}">`));
  assert.match(first.body, /color-scheme:dark/);

  const unknown = await get({ method: 'PUT' });
  assert.equal(unknown.statusCode, 404);
  const requestId = await state.pairing.addPending({ deviceId: 'phone-root', publicKeyB64Url: 'key', clientId: 'c', role: 'root', scopes: [] });
  const refused = await get({ method: 'POST', action: 'approve', body: `csrf=${token}&requestId=${requestId}` });
  assert.equal(refused.statusCode, 403);
  for (const res of [first, unknown, refused, await get()]) {
    assert.ok(res.body.includes(`<style nonce="${nonceOf(res)}">`), 'the same dress');
    assert.match(res.body, /Instrument Serif/);
    assert.doesNotMatch(res.body, /<[^>]+\s(style|on[a-z]+)=/i, 'nothing inline');
    assert.doesNotMatch(res.body, /(src|href)="https?:|url\(\s*['"]?https?:|@import/, 'no outside requests');
  }
});

test('the title names the PC, capitalised and escaped', async (t) => {
  const { get } = await relayPage(t);
  assert.match((await get({ host: 'ethanspc' })).body, /<h1>Pair a phone with Ethanspc<\/h1>/);
  const odd = await get({ host: '<pc>' });
  assert.match(odd.body, /<h1>Pair a phone with &lt;pc&gt;<\/h1>/);
  assert.match((await get()).body, /<h1>Pair a phone with [^<]+<\/h1>/);
});

test('without a relay one line says so, the Wi-Fi part is open and the relay routes do not exist', async () => {
  const state = await fixture();
  const page = await getPage(state);
  assert.match(page.body, /relay isn't set up/i);
  assert.match(page.body, /relay\/README\.md/);
  assert.match(wifiPart(page.body), / open/);
  assert.doesNotMatch(page.body, /Show the code|Paired phones|\/pair\/relay\//);
  const res = await post(state, 'relay/open', `csrf=${csrf(page)}`);
  assert.equal(res.statusCode, 404);
});

test('opening the page starts nothing; Show the code does', async (t) => {
  const { get, send, relay, state } = await relayPage(t);
  let page = await get();
  assert.match(page.body, /action="\/pair\/relay\/open"/);
  assert.match(page.body, /Show the code/);
  assert.doesNotMatch(wifiPart(page.body), / open/);
  assert.match(page.body, /On the same Wi-Fi/);
  assert.deepEqual(relay.calls, []);
  assert.equal(await state.pairing.isWindowOpen(), false);

  assert.equal((await get({ method: 'POST', action: 'relay/open', body: 'csrf=' })).statusCode, 403);
  assert.deepEqual(relay.calls, []);
  const opened = await send('open');
  assert.equal(opened.statusCode, 303);
  assert.equal(opened.headers.Location, '/pair');
  page = await get();
  assert.match(page.body, /<svg class="qr"[^>]*aria-label="QR code that pairs a phone through the relay"/);
  assert.match(page.body, /about 5 more minutes/);
  assert.match(page.body, /action="\/pair\/relay\/cancel"/);
});

test('waiting phones come first, then the steps, the paired phones and the Wi-Fi part', async (t) => {
  const { get, relay, state } = await relayPage(t);
  relay.setPaired([phoneRow()]);
  assert.doesNotMatch((await get()).body, /Waiting for approval/);
  await addRequest(state.pairing);
  const { body } = await get();
  const order = ['Pair a phone with', 'Waiting for approval', 'Scan the code', 'Show the code', 'Paired phones', 'On the same Wi-Fi'].map((text) => body.indexOf(text));
  assert.ok(order.every((at) => at >= 0), order.join());
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('a joined phone gets a focused six-digit field, and a wrong code says how many tries are left', async (t) => {
  const { get, send, relay } = await relayPage(t);
  relay.setStatus(joinedStatus('<b>Pixel</b>'));
  let page = await get();
  assert.match(page.body, /&lt;b&gt;Pixel&lt;\/b&gt;/);
  assert.match(page.body, /<input id="code" name="code"[^>]*maxlength="6"[^>]*autofocus/);
  assert.match(page.body, /action="\/pair\/relay\/confirm"/);
  assert.match(page.body, /action="\/pair\/relay\/cancel"/);
  assert.doesNotMatch(page.body, /didn't match/);
  const before = page.body.match(/data-view="([^"]+)"/)[1];

  const wrong = await send('confirm', { code: '000000' });
  assert.equal(wrong.statusCode, 400);
  assert.match(wrong.body, /That code didn't match\. 2 tries left\./);
  assert.match(wrong.body, /<input id="code"/, 'on the same page');
  const after = wrong.body.match(/data-view="([^"]+)"/)[1];
  assert.equal(after.split('.')[0], before.split('.')[0], 'the same phone');
  assert.equal(JSON.parse((await get({ action: 'state' })).body).view, after, 'so the error page is not reloaded away');

  assert.match((await send('confirm', { code: '000000' })).body, /1 try left\./);
  const third = await send('confirm', { code: '000000' });
  assert.equal(third.statusCode, 400);
  assert.match(third.body, /Three wrong codes, so pairing stopped\./);
  assert.match(third.body, /Show the code/);
});

test('a window that ended says why once, until a new code is shown', async (t) => {
  const { get, send, relay } = await relayPage(t);
  relay.setOutcome('expired');
  assert.match((await get()).body, /That code ran out\./);
  relay.setOutcome('codes');
  assert.match((await get()).body, /Three wrong codes, so pairing stopped\./);
  await send('open');
  assert.doesNotMatch((await get()).body, /ran out|Three wrong codes/);
  relay.setOutcome('left');
  const left = await get();
  assert.match(left.body, /The phone left\. The code still works\./);
  assert.match(left.body, /<svg class="qr"/);
});

test('after pairing the page names the phone, until the next action or five minutes', async (t) => {
  const { get, send, relay, state } = await relayPage(t);
  relay.setStatus(joinedStatus('Galaxy <A54>'));
  assert.equal((await send('confirm', { code: '123456' })).statusCode, 303);
  relay.setPaired([phoneRow({ name: 'Galaxy <A54>' })]);
  assert.match((await get()).body, /Galaxy &lt;A54&gt; is paired\./);

  // The second half of a double tap finds nothing to confirm and undoes nothing.
  const again = await send('confirm', { code: '123456' });
  assert.equal(again.statusCode, 303);
  assert.match((await get()).body, /is paired\./);

  const later = Date.now() + 5 * 60_000 + 1;
  const clock = t.mock.method(Date, 'now', () => later);
  assert.doesNotMatch((await get()).body, /is paired\./);
  clock.mock.restore();

  relay.setStatus(joinedStatus());
  await send('confirm', { code: '123456' });
  assert.match((await get()).body, /Pixel is paired\./);
  await relayCall(state, relay, { method: 'POST', action: 'open', body: `csrf=${csrf(await get())}` });
  assert.doesNotMatch((await get()).body, /is paired\./);
});

test('paired phones say when they were last here', async (t) => {
  const { get, relay } = await relayPage(t);
  const now = new Date(2026, 11, 24, 12, 0, 0).getTime();
  t.mock.method(Date, 'now', () => now);
  const at = (ms) => new Date(ms).toISOString();
  for (const [over, words] of [
    [{ here: true, lastSeenAt: at(now - 9 * 86_400_000) }, 'Here now'],
    [{ lastSeenAt: at(now - 10_000) }, 'Last here just now'],
    [{ lastSeenAt: at(now - 60_000) }, 'Last here 1 minute ago'],
    [{ lastSeenAt: at(now - 5 * 60_000) }, 'Last here 5 minutes ago'],
    [{ lastSeenAt: at(now - 3 * 3_600_000) }, 'Last here 3 hours ago'],
    [{ lastSeenAt: at(new Date(2026, 11, 23, 8).getTime()) }, 'Last here yesterday'],
    [{ lastSeenAt: at(new Date(2026, 11, 12, 8).getTime()) }, 'Last here 12 Dec'],
    [{ lastSeenAt: at(new Date(2025, 11, 12, 8).getTime()) }, 'Last here 12 Dec 2025'],
  ]) {
    relay.setPaired([phoneRow(over)]);
    assert.ok((await get()).body.includes(`>${words}<`), words);
  }
});

test('Remove asks once more, and cross-site posts are refused', async (t) => {
  const { get, send, relay, token } = await relayPage(t);
  relay.setPaired([phoneRow()]);
  const page = await get();
  assert.match(page.body, /<details[^>]*><summary[^>]*>Remove[\s\S]*?It loses access until you pair it again\.[\s\S]*?action="\/pair\/relay\/revoke"[\s\S]*?<\/details>/);
  const cross = await get({ method: 'POST', action: 'relay/revoke', body: `csrf=${token}&roomId=${ROOM}`, headers: { origin: 'https://evil.example' } });
  assert.equal(cross.statusCode, 403);
  assert.deepEqual(relay.calls, []);
  assert.equal((await send('revoke', { roomId: ROOM })).statusCode, 303);
  assert.deepEqual(relay.calls, [['revoke', ROOM]]);
});

test('a phone whose key could not be taken stays listed, so Remove can be pressed again', async (t) => {
  const { get, relay, token } = await relayPage(t);
  relay.deviceFor = () => 'phone-1';
  t.mock.method(console, 'error', () => {});
  const res = await get({
    method: 'POST', action: 'relay/revoke', body: `csrf=${token}&roomId=${ROOM}`,
    removeDevice: async () => { throw new Error('EBUSY'); },
  });
  assert.equal(res.statusCode, 303);
  assert.deepEqual(relay.calls, []);
});

test('the Wi-Fi part shows its own window and code, whatever the relay is doing', async (t) => {
  const { get, relay, state } = await relayPage(t);
  relay.setStatus(joinedStatus());
  let { body } = await get();
  assert.doesNotMatch(wifiPart(body), / open/);
  assert.match(body, /pairing window is closed/i);
  assert.doesNotMatch(body, /data-payload=/);
  const code = await state.pairing.openWindow(60_000);
  ({ body } = await get());
  assert.match(wifiPart(body), / open/);
  assert.ok(body.includes(`<strong>${code}</strong>`));
});

test('/pair/state says only that something changed, under the same checks', async (t) => {
  const { get, view, relay, state } = await relayPage(t);
  relay.setStatus(joinedStatus('Secret Name'));
  relay.setPaired([phoneRow({ name: 'Other Name' })]);
  const res = await get({ action: 'state' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.deepEqual(Object.keys(JSON.parse(res.body)), ['view']);
  assert.match(res.body, /^\{"view":"[a-f0-9]*\.[a-f0-9]+"\}$/);
  const page = await get();
  assert.ok(page.body.includes(`data-view="${await view()}"`));

  const same = await view();
  assert.equal(await view(), same);
  relay.setStatus(joinedStatus('Secret Name', { turn: 2 }));
  const rejoined = await view();
  assert.notEqual(rejoined.split('.')[0], same.split('.')[0], 'a new code on the phone');
  await addRequest(state.pairing);
  const waiting = await view();
  assert.notEqual(waiting, rejoined);
  assert.equal(waiting.split('.')[0], rejoined.split('.')[0], 'the field stays');
  relay.setStatus(null);
  assert.equal((await view()).split('.')[0], '');
  const code = await state.pairing.openWindow(60_000);
  assert.ok(!(await get({ action: 'state' })).body.includes(code));

  for (const options of [{ address: '192.168.1.20' }, { headers: { host: 'evil.example' } }, { headers: { 'x-forwarded-for': '1.2.3.4' } }]) {
    assert.equal((await get({ action: 'state', ...options })).statusCode, 403, JSON.stringify(options));
  }
});

// A response that keeps the body as bytes.
async function serif(state, options = {}) {
  const { serifPath, ...rest } = options;
  const res = response();
  res.end = (body = '') => { res.body = body; };
  await handlePairingPage({
    req: request({ url: '/pair/serif.ttf', ...rest }),
    res,
    pathname: '/pair/serif.ttf',
    method: 'GET',
    pairing: state.pairing,
    deviceTokens: state.deviceTokens,
    ...(serifPath ? { serifPath } : {}),
  });
  return res;
}

test('the page serves its own serif from this PC, under the same checks', async () => {
  const state = await fixture();
  const file = await readFile(new URL('../../node_modules/@expo-google-fonts/instrument-serif/400Regular/InstrumentSerif_400Regular.ttf', import.meta.url));
  const res = await serif(state);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'font/ttf');
  assert.equal(res.headers['Cache-Control'], 'private, max-age=86400');
  assert.ok(file.equals(res.body));
  assert.equal((await serif(state)).body, res.body, 'read once and kept');

  const page = await getPage(state);
  assert.match(page.body, /@font-face\{font-family:'Instrument Serif';src:url\(\/pair\/serif\.ttf\) format\('truetype'\);font-display:swap\}/);

  for (const options of [{ address: '192.168.1.20' }, { headers: { host: 'evil.example' } }, { headers: { 'x-forwarded-for': '1.2.3.4' } }]) {
    assert.equal((await serif(state, options)).statusCode, 403, JSON.stringify(options));
  }
});

test('without the font file the serif is a 404, and the page falls back to Georgia', async () => {
  const state = await fixture();
  const res = await serif(state, { serifPath: join(tmpdir(), 'no-such-font.ttf') });
  assert.equal(res.statusCode, 404);
  assert.match((await getPage(state)).body, /--serif:'Instrument Serif',Georgia,serif/);
});

// The page's own script, run against a stand-in document.
async function runScript(body, { value = '', next }) {
  const script = body.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1];
  const view = body.match(/data-view="([^"]+)"/)[1];
  const timers = [];
  const listeners = {};
  let reloaded = 0;
  const field = { value };
  runInNewContext(script, {
    document: {
      body: { dataset: { view } },
      getElementById: (id) => (id === 'code' ? field : null),
      querySelectorAll: () => [],
      addEventListener: (name, listener) => { listeners[name] = listener; },
    },
    sessionStorage: { getItem: () => null, setItem() {} },
    location: { pathname: '/pair', reload() { reloaded += 1; }, replace() { reloaded += 1; } },
    fetch: async () => ({ ok: true, json: async () => ({ view: next(view) }) }),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); },
  });
  return {
    listeners,
    async tick() {
      const timer = timers.shift();
      assert.equal(timer?.ms, 2000);
      await timer.fn();
      return reloaded;
    },
  };
}

test('the script reloads on a change, but not over typed digits while the same phone waits', async (t) => {
  const { get, relay } = await relayPage(t);
  relay.setStatus(joinedStatus());
  const { body } = await get();
  const otherRest = (view) => `${view.split('.')[0]}.0000`;

  assert.equal(await (await runScript(body, { next: (view) => view })).tick(), 0);
  assert.equal(await (await runScript(body, { next: otherRest })).tick(), 1);
  assert.equal(await (await runScript(body, { value: '12', next: otherRest })).tick(), 0);
  assert.equal(await (await runScript(body, { value: '12', next: () => '.0000' })).tick(), 1, 'the phone left or the window ended');

  const sending = await runScript(body, { next: () => '.0000' });
  let prevented = 0;
  const submit = () => sending.listeners.submit({ preventDefault() { prevented += 1; } });
  submit();
  submit();
  assert.equal(prevented, 1, 'a second tap sends nothing');
  assert.equal(await sending.tick(), 0, 'a reload would cut off the form on its way');
});

test('a relay that cannot open a pairing says so instead of failing the page', async (t) => {
  const { get, send, relay } = await relayPage(t);
  relay.openPairing = async () => { throw new Error('the relay is <not> running'); };
  const res = await send('open');
  assert.equal(res.statusCode, 503);
  assert.match(res.body, /<p>The relay did not start\. Check that it is set up, then try again\.<\/p><p class="reason">the relay is &lt;not&gt; running<\/p>/);
  assert.ok(res.body.includes(`<style nonce="${nonceOf(res)}">`));
  assert.equal((await get()).statusCode, 200);
});
