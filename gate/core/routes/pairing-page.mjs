import { randomBytes, timingSafeEqual } from 'node:crypto';

import { DEVICE_SCOPES, clampGrant, scopeLabel } from '../device-scopes.mjs';
import { pairingQrMatrix } from '../qr-code.mjs';
import { qrSvg } from '../relay/qr-encode.mjs';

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

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function ago(timestamp) {
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ago`;
}

/**
 * What a pending row will actually receive before the operator taps Approve.
 *
 * The stored request is a claim, not a grant: it is clamped through the same
 * module the issue paths use, so the row shows the role and exactly the scopes
 * that would be written — never the phone's whole wish list — plus a count so
 * the breadth is visible at a glance. A request trimmed on the way in says so;
 * a role the Gate does not know says Approve will refuse it.
 */
function grantSummary(entry) {
  const grant = clampGrant(entry);
  if (!grant) {
    const named = typeof entry.role === 'string' && entry.role.trim()
      ? `Role ${escapeHtml(entry.role.trim())} — the Gate`
      : 'This request names an empty role — the Gate';
    return `<p class="grant refused">${named} does not know this role, so Approve will refuse this request.</p>`;
  }
  const count = grant.scopes.length;
  const full = count === DEVICE_SCOPES.length;
  const summary = `${count} scope${count === 1 ? '' : 's'} — ${full ? 'full ' : ''}${grant.role}`;
  const items = grant.scopes.map((scope) => {
    const label = scopeLabel(scope);
    return label === scope
      ? `<li><code>${escapeHtml(scope)}</code></li>`
      : `<li>${escapeHtml(label)} <code>${escapeHtml(scope)}</code></li>`;
  });
  const list = items.length
    ? `<ul class="scopes">${items.join('')}</ul>`
    : '<p class="scopes none">No scopes — this phone would be granted nothing.</p>';
  const dropped = grant.dropped.length
    ? `<p class="trimmed">Trimmed: ${grant.dropped.length} scope${grant.dropped.length === 1 ? '' : 's'} this Gate does not know will not be granted.</p>`
    : '';
  return `<p class="grant">${escapeHtml(summary)}</p>${list}${dropped}`;
}

function refusalPage(entry) {
  const named = typeof entry.role === 'string' && entry.role.trim() ? `the role ${entry.role.trim()}` : 'an empty role';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Request refused · Versutus Gate</title><style>:root{color-scheme:light dark;font:16px system-ui,sans-serif;background:#111827;color:#f9fafb}body{max-width:680px;margin:8vh auto;padding:0 20px}p{color:#cbd5e1}a{color:#93c5fd}</style></head><body><h1>Request refused</h1><p>The Gate does not know ${escapeHtml(named)}, so no grant was issued and the request is still waiting. Deny it, or have the phone request pairing again with a role this Gate knows.</p><p><a href="/pair">Back to pairing</a></p></body></html>`;
}

/**
 * The relay part of the page: pair a phone that will reach this Gate from any
 * network, confirm it by the code it shows, and revoke phones already paired.
 * Absent when the Gate runs without a relay.
 */
function relaySection(token, relay) {
  if (!relay) return '';
  const status = relay.pairingStatus();
  const paired = relay.listPairings();
  const hidden = `<input type="hidden" name="csrf" value="${token}">`;
  let body;
  if (status?.phone) {
    const who = status.phone.name ? `“${escapeHtml(status.phone.name)}”` : 'A phone';
    body = `<p>${who} joined. Type the 6-digit code it shows. If it doesn't show one, or it isn't your phone, cancel.</p><form method="post" action="/pair/relay/confirm" class="confirm">${hidden}<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" autofocus required aria-label="Code shown on the phone"><button class="approve" type="submit">Confirm</button></form><form method="post" action="/pair/relay/cancel">${hidden}<button class="deny" type="submit">Cancel</button></form>`;
  } else if (status) {
    const minutes = Math.max(1, Math.ceil((status.expiresAt - Date.now()) / 60_000));
    body = `<p>Scan this with your phone's camera; it opens Versutus. The code works once, for about ${minutes} more minute${minutes === 1 ? '' : 's'}.</p>${qrSvg(status.link, { label: 'QR code that pairs a phone through the relay' })}<form method="post" action="/pair/relay/cancel">${hidden}<button type="submit">Cancel</button></form>`;
  } else {
    body = `<p>Lets a phone reach this Gate from any network. Nothing on this PC opens to the internet: the Gate and the phone both connect out to your relay, and it only passes encrypted traffic it can't read.</p><form method="post" action="/pair/relay/open">${hidden}<button type="submit">Pair a phone through the relay</button></form>`;
  }
  const list = paired.length
    ? `<ul class="relay-phones">${paired.map((entry) => `<li><div class="device"><strong>${escapeHtml(entry.name)}</strong><span>paired ${escapeHtml(String(entry.pairedAt).slice(0, 10))}</span></div><form method="post" action="/pair/relay/revoke">${hidden}<input type="hidden" name="roomId" value="${escapeHtml(entry.roomId)}"><button class="deny" type="submit">Revoke</button></form></li>`).join('')}</ul>`
    : '';
  return `<section class="relay"><h2>Away from home</h2>${body}${list}</section>`;
}

function htmlPage(token, pending, windowOpen, pairingCode, relay = null) {
  const forms = pending.length
    ? pending.map((entry) => {
      const title = [entry.name, entry.model].filter(Boolean).join(' · ')
        || entry.clientId
        || 'Phone';
      return `<li><div class="device"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(String(entry.deviceId).slice(0, 8))} · ${escapeHtml(ago(entry.requestedAtMs))}</span>${grantSummary(entry)}</div><div class="actions"><form method="post" action="/pair/approve"><input type="hidden" name="csrf" value="${token}"><input type="hidden" name="requestId" value="${escapeHtml(entry.requestId)}"><button class="approve" type="submit">Approve</button></form><form method="post" action="/pair/deny"><input type="hidden" name="csrf" value="${token}"><input type="hidden" name="requestId" value="${escapeHtml(entry.requestId)}"><button class="deny" type="submit">Deny</button></form></div></li>`;
    }).join('')
    : '<li class="empty">No phones are waiting.</li>';
  const windowControl = windowOpen
    ? '<p class="window open">Pairing window is open. The next phone will be granted automatically.</p>'
    : `<p class="window">Pairing window is closed.</p><form method="post" action="/pair/open"><input type="hidden" name="csrf" value="${token}"><button type="submit">Open for 5 minutes</button></form>`;
  const pairing = pairingCode
    ? (() => {
      const matrix = pairingQrMatrix(pairingCode);
      const path = matrix.flatMap((row, y) => row.flatMap((dark, x) => dark ? [`M${x + 4} ${y + 4}h1v1h-1z`] : [])).join('');
      return `<section class="pairing-code"><h2>Pairing code</h2><p>Enter this code in Versutus, or scan the QR code:</p><strong>${escapeHtml(pairingCode)}</strong><svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29" role="img" aria-label="QR code for pairing code ${escapeHtml(pairingCode)}" data-payload="${escapeHtml(pairingCode)}"><rect width="29" height="29" fill="white"/><path d="${path}" fill="black"/></svg></section>`;
    })()
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${relay?.pairingStatus()?.phone ? '' : '<meta http-equiv="refresh" content="3">'}<title>Pair a phone · Versutus Gate</title><style>
    :root{color-scheme:light dark;font:16px system-ui,sans-serif;background:#111827;color:#f9fafb}body{max-width:680px;margin:8vh auto;padding:0 20px}h1{font-size:1.7rem;margin-bottom:.35rem}.sub,.device span{color:#aab4c5}ul{list-style:none;padding:0;margin:1.5rem 0}li{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 0;border-bottom:1px solid #374151}.device{display:grid;gap:5px;min-width:0}.device strong{overflow-wrap:anywhere}.actions{display:flex;gap:8px}button{border:0;border-radius:7px;padding:10px 15px;background:#374151;color:white;font:inherit;font-weight:650;cursor:pointer}.approve{background:#16834a}.deny{background:#8b3030}.window{margin:1.5rem 0 .6rem}.open{color:#68d391}.empty{color:#aab4c5;border:0}.grant{margin:.3rem 0 0;font-weight:650}.refused{color:#f6a6a6;font-weight:600}.scopes{margin:.15rem 0 0;padding-left:1.1rem;list-style:disc;color:#cbd5e1}.scopes li{display:list-item;padding:1px 0;border:0;justify-content:initial;gap:0}.scopes code{color:#aab4c5;font-size:.92em}.none{color:#aab4c5}.trimmed{margin:.3rem 0 0;color:#f6c177;font-size:.92em}.pairing-code{display:grid;justify-items:start;gap:8px;margin:1rem 0;padding:16px;border:1px solid #374151;border-radius:8px}.pairing-code h2,.pairing-code p{margin:0}.pairing-code strong{font:700 1.5rem ui-monospace,monospace;letter-spacing:.12em}.qr{width:190px;height:190px;image-rendering:pixelated}.relay{display:grid;gap:10px;margin:2rem 0;padding:16px;border:1px solid #374151;border-radius:8px}.relay h2,.relay p{margin:0}.relay .qr{width:260px;height:260px}.confirm{display:flex;gap:8px}.confirm input{font:700 1.3rem ui-monospace,monospace;letter-spacing:.2em;width:8ch;padding:8px;border-radius:7px;border:1px solid #4b5563;background:#0b1220;color:inherit}.relay-phones{margin:.5rem 0 0}@media(max-width:520px){li{align-items:flex-start;flex-direction:column}.actions{width:100%}.actions form{flex:1}.actions button{width:100%}}
  </style></head><body><h1>Pair a phone</h1><p class="sub">Approve only a phone you recognize. This page is available from this PC only.</p>${pairing}<ul>${forms}</ul>${windowControl}${relaySection(token, relay)}</body></html>`;
}

function writeHtml(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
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
export async function handlePairingPage({ req, res, pathname, method, pairing, deviceTokens, relay = null, port }) {
  if (pathname !== '/pair' && !pathname.startsWith('/pair/')) return false;

  if (!isLoopback(req.socket?.remoteAddress)
      || !isLoopbackHost(req.headers.host)
      || PROXY_HEADERS.some((name) => Object.hasOwn(req.headers, name))
      || Object.keys(req.headers).some((name) => name.startsWith('tailscale-'))) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }

  if (method === 'GET' && pathname === '/pair') {
    const [pending, windowOpen, pairingCode] = await Promise.all([
      pairing.listPending(),
      pairing.isWindowOpen(),
      pairing.activeCode(),
    ]);
    writeHtml(res, 200, htmlPage(PAGE_TOKEN, pending, windowOpen, pairingCode, relay));
    return true;
  }

  const relayPaths = ['/pair/relay/open', '/pair/relay/confirm', '/pair/relay/cancel', '/pair/relay/revoke'];
  if (method !== 'POST' || ![...relayPaths, '/pair/approve', '/pair/deny', '/pair/open'].includes(pathname)
      || (relayPaths.includes(pathname) && !relay)) {
    writeHtml(res, 404, 'Not found');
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

  if (relayPaths.includes(pathname)) {
    if (pathname === '/pair/relay/open') {
      try {
        await relay.openPairing();
      } catch (error) {
        writeHtml(res, 503, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Relay not ready · Versutus Gate</title><style>:root{color-scheme:dark;font:16px system-ui,sans-serif;background:#111827;color:#f9fafb}body{max-width:680px;margin:8vh auto;padding:0 20px}a{color:#93c5fd}</style></head><body><h1>The relay isn't ready</h1><p>${escapeHtml(error?.message ?? 'The relay did not start.')}</p><p><a href="/pair">Back to pairing</a></p></body></html>`);
        return true;
      }
    } else if (pathname === '/pair/relay/confirm') {
      if (!(await relay.confirmPairing(form.get('code')))) {
        writeHtml(res, 400, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Code didn't match · Versutus Gate</title><style>:root{color-scheme:dark;font:16px system-ui,sans-serif;background:#111827;color:#f9fafb}body{max-width:680px;margin:8vh auto;padding:0 20px}a{color:#93c5fd}</style></head><body><h1>That code didn't match</h1><p>Check the code on the phone and try again. After three wrong codes the pairing stops and you can start over.</p><p><a href="/pair">Back to pairing</a></p></body></html>`);
        return true;
      }
    } else if (pathname === '/pair/relay/cancel') await relay.cancelPairing();
    else if (pathname === '/pair/relay/revoke') await relay.revoke(form.get('roomId') ?? '');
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
        writeHtml(res, 403, refusalPage(pending));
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
