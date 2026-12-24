import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { clampGrant } from '../device-scopes.mjs';
import { gateHostName } from '../gate-identity.mjs';
import {
  notFoundDocument, pairingDocument, pairingView, refusalDocument, relayNotReadyDocument,
} from './pairing-page-view.mjs';

const PAGE_TOKEN = randomBytes(32).toString('hex');
const MAX_FORM_BYTES = 4096;
const PAIRING_WINDOW_MS = 5 * 60 * 1000;

function isLoopback(address) {
  return address === '127.0.0.1'
    || address === '::1'
    || address === '::ffff:127.0.0.1';
}

/**
 * The Host the browser asked for must itself be loopback. A loopback socket is
 * not enough: a web page whose domain is rebound to 127.0.0.1 (DNS rebinding)
 * reaches this page from the PC's own browser with its own Host, reads the
 * CSRF token same-origin, and could approve a phone a LAN neighbour filed.
 */
function isLoopbackHost(host) {
  if (typeof host !== 'string') return false;
  const name = host.trim().toLowerCase().replace(/:\d+$/, '');
  return name === 'localhost' || name === '127.0.0.1' || name === '[::1]';
}

/** A proxy in front of the Gate (Tailscale Serve, a reverse proxy) says so in one of these. */
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'x-forwarded-host'];

/**
 * The line "{name} is paired.", per relay. Kept until the next action on the
 * page or five minutes.
 */
const notices = new WeakMap();
const NOTICE_MS = 5 * 60 * 1000;

/** The facts the page shows. Reading them opens nothing. */
async function pageModel({ pairing, relay, host }) {
  const [pending, open, code] = await Promise.all([
    pairing.listPending(),
    pairing.isWindowOpen(),
    pairing.activeCode(),
  ]);
  let relayFacts = null;
  if (relay) {
    const notice = notices.get(relay);
    relayFacts = {
      status: relay.pairingStatus(),
      // Read after the status, which may just have found the window expired.
      outcome: relay.pairingOutcome(),
      paired: relay.listPairings(),
      notice: notice && Date.now() - notice.at < NOTICE_MS ? notice.name ?? null : null,
      keyKept: Boolean(notice?.keyKept && Date.now() - notice.at < NOTICE_MS),
    };
  }
  return { token: PAGE_TOKEN, host, pending, wifi: { open, code }, relay: relayFacts };
}

/** The app's own serif, from the repo's packages, so nothing leaves the PC. */
const SERIF_PATH = new URL('../../../node_modules/@expo-google-fonts/instrument-serif/400Regular/InstrumentSerif_400Regular.ttf', import.meta.url);
const serifs = new Map();

/** The font's bytes, read once, or null when the file isn't there. */
async function readSerif(path) {
  if (!serifs.has(String(path))) {
    try {
      serifs.set(String(path), await readFile(path));
    } catch {
      return null;
    }
  }
  return serifs.get(String(path));
}

/** `document` gets this response's own nonce. */
function writeHtml(res, status, document) {
  const nonce = randomBytes(16).toString('base64');
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'`,
  });
  res.end(document(nonce));
}

function readForm(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    req.on('data', (chunk) => {
      length += chunk.length;
      if (length > MAX_FORM_BYTES) {
        reject(new Error('Form too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

function validToken(value) {
  const expected = Buffer.from(PAGE_TOKEN, 'hex');
  const supplied = /^[a-f0-9]{64}$/i.test(value ?? '')
    ? Buffer.from(value, 'hex')
    : Buffer.alloc(expected.length);
  const matches = timingSafeEqual(expected, supplied);
  return matches && /^[a-f0-9]{64}$/i.test(value ?? '');
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite !== undefined && fetchSite !== 'same-origin') return false;
  if (origin !== undefined) {
    try {
      const parsed = new URL(origin);
      return parsed.origin === `http://${req.headers.host}`;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Handle the loopback-only operator page before general middleware can read a
 * request body. The token is process-local and never shared with a device.
 */
export async function handlePairingPage({ req, res, pathname, method, pairing, deviceTokens, removeDevice, relay = null, port, host = gateHostName(), serifPath = SERIF_PATH }) {
  if (pathname !== '/pair' && !pathname.startsWith('/pair/')) return false;

  if (!isLoopback(req.socket?.remoteAddress)
      || !isLoopbackHost(req.headers.host)
      || PROXY_HEADERS.some((name) => Object.hasOwn(req.headers, name))
      || Object.keys(req.headers).some((name) => name.startsWith('tailscale-'))) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }

  if (method === 'GET' && pathname === '/pair/serif.ttf') {
    const font = await readSerif(serifPath);
    if (!font) {
      writeHtml(res, 404, notFoundDocument);
      return true;
    }
    res.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    res.end(font);
    return true;
  }

  if (method === 'GET' && (pathname === '/pair' || pathname === '/pair/state')) {
    const model = await pageModel({ pairing, relay, host });
    if (pathname === '/pair') {
      writeHtml(res, 200, (nonce) => pairingDocument(nonce, model));
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify({ view: pairingView(model) }));
    }
    return true;
  }

  const relayPaths = ['/pair/relay/open', '/pair/relay/confirm', '/pair/relay/cancel', '/pair/relay/revoke'];
  if (method !== 'POST' || ![...relayPaths, '/pair/approve', '/pair/deny', '/pair/open'].includes(pathname)
      || (relayPaths.includes(pathname) && !relay)) {
    writeHtml(res, 404, notFoundDocument);
    return true;
  }

  if (!sameOrigin(req)) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }

  let form;
  try {
    form = await readForm(req);
  } catch {
    res.writeHead(400);
    res.end('Invalid form');
    return true;
  }
  if (!validToken(form.get('csrf'))) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }

  // A Confirm with no phone waiting is the second half of a double tap, or a
  // page left behind: it does nothing, and leaves the last line standing.
  const joined = pathname === '/pair/relay/confirm' ? relay.pairingStatus()?.phone : null;
  if (relay && (pathname !== '/pair/relay/confirm' || joined)) notices.delete(relay);

  if (relayPaths.includes(pathname)) {
    if (pathname === '/pair/relay/open') {
      try {
        await relay.openPairing();
      } catch (error) {
        writeHtml(res, 503, (nonce) => relayNotReadyDocument(nonce, error?.message));
        return true;
      }
    } else if (pathname === '/pair/relay/confirm') {
      if (joined) {
        if (await relay.confirmPairing(form.get('code'))) {
          notices.set(relay, { name: joined.name || 'Phone', at: Date.now() });
        } else {
          const model = await pageModel({ pairing, relay, host });
          writeHtml(res, 400, (nonce) => pairingDocument(nonce, model, { wrong: true }));
          return true;
        }
      }
    } else if (pathname === '/pair/relay/cancel') await relay.cancelPairing();
    else if (pathname === '/pair/relay/revoke') {
      // Its key too, or it would still get in over Wi-Fi or Tailscale.
      const roomId = form.get('roomId') ?? '';
      const deviceId = relay.deviceFor?.(roomId);
      const unknown = relay.listPairings?.().find((entry) => entry.roomId === roomId)?.known === false;
      try {
        // The key first: if that fails the phone stays listed, to try again.
        if (deviceId) await removeDevice(deviceId);
        await relay.revoke(roomId);
        if (unknown) notices.set(relay, { keyKept: true, at: Date.now() });
      } catch (error) {
        console.error(`[gate] could not remove a phone: ${error.message}`);
      }
    }
  } else if (pathname === '/pair/open') {
    // Opening the window issues no grant here: it only times-stamps the store,
    // and the next phone's automatic grant is clamped in the public access
    // route before it is written.
    await pairing.openWindow(PAIRING_WINDOW_MS);
  } else {
    const requestId = form.get('requestId') ?? '';
    if (pathname === '/pair/approve') {
      const pending = (await pairing.listPending()).find((entry) => entry.requestId === requestId);
      // A pending row is a phone's claim, not a grant. Refuse a role this Gate
      // does not know before consuming the request, so it stays on screen and
      // the operator can deny it.
      if (pending && !clampGrant(pending)) {
        writeHtml(res, 403, (nonce) => refusalDocument(nonce, pending));
        return true;
      }
    }
    const entry = await pairing.takePending(requestId);
    if (entry && pathname === '/pair/approve') {
      // Issue only what the Gate knows, whatever the stored claim said. Deny
      // removes the request without ever reaching this clamp.
      const grant = clampGrant(entry);
      if (grant) {
        // Deliberately discard the secret: only the signed phone status route
        // can deliver the issued token.
        await deviceTokens.issue(entry.deviceId, { role: grant.role, scopes: grant.scopes });
      }
    }
  }
  res.writeHead(303, { Location: '/pair' });
  res.end();
  return true;
}
