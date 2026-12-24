/**
 * Everything the pairing page shows: HTML, CSS and the one script. The route
 * (pairing-page.mjs) does the checks and hands over plain facts.
 *
 * Self-contained under a nonce: no outside requests, no inline handlers or
 * style attributes. The one font comes from this PC (/pair/serif.ttf).
 */
import { createHash } from 'node:crypto';

import { DEVICE_SCOPES, clampGrant, scopeLabel } from '../device-scopes.mjs';
import { pairingQrMatrix } from '../qr-code.mjs';
import { qrSvg } from '../relay/qr-encode.mjs';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Why a relay window is no longer what it was. */
const OUTCOMES = {
  codes: 'Three wrong codes, so pairing stopped.',
  expired: 'That code ran out.',
  left: 'The phone left. The code still works.',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

const count = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`;

/** "just now", "5 minutes ago", "3 hours ago", "yesterday", "12 Dec", in the PC's own time. */
function when(timestamp) {
  const now = Date.now();
  const minutes = Math.floor((now - timestamp) / 60_000);
  if (!(minutes >= 1)) return 'just now';
  if (minutes < 60) return `${count(minutes, 'minute')} ago`;
  const then = new Date(timestamp);
  const today = new Date(now);
  if (then.toDateString() === today.toDateString()) return `${count(Math.floor(minutes / 60), 'hour')} ago`;
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (then.toDateString() === yesterday.toDateString()) return 'yesterday';
  const year = then.getFullYear() === today.getFullYear() ? '' : ` ${then.getFullYear()}`;
  return `${then.getDate()} ${MONTHS[then.getMonth()]}${year}`;
}

const hidden = (token, extra = '') => `<input type="hidden" name="csrf" value="${token}">${extra}`;

function button(token, action, label, kind = '', extra = '') {
  return `<form method="post" action="${action}">${hidden(token, extra)}<button${kind ? ` class="${kind}"` : ''} type="submit">${label}</button></form>`;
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
  const scopes = grant.scopes.length;
  const full = scopes === DEVICE_SCOPES.length;
  const summary = `${count(scopes, 'scope')} — ${full ? 'full ' : ''}${grant.role}`;
  const items = grant.scopes.map((scope) => {
    const label = scopeLabel(scope);
    return label === scope
      ? `<li><code>${escapeHtml(scope)}</code></li>`
      : `<li>${escapeHtml(label)} <code>${escapeHtml(scope)}</code></li>`;
  });
  const list = items.length
    ? `<ul class="scopes">${items.join('')}</ul>`
    : '<p class="small">No scopes — this phone would be granted nothing.</p>';
  const dropped = grant.dropped.length
    ? `<p class="trimmed">Trimmed: ${count(grant.dropped.length, 'scope')} this Gate does not know will not be granted.</p>`
    : '';
  return `<p class="grant">${escapeHtml(summary)}</p>${list}${dropped}`;
}

function waitingSection(token, pending) {
  if (!pending.length) return '';
  const rows = pending.map((entry) => {
    const title = [entry.name, entry.model].filter(Boolean).join(' · ') || entry.clientId || 'Phone';
    const id = `<input type="hidden" name="requestId" value="${escapeHtml(entry.requestId)}">`;
    return `<li class="request"><div><b>${escapeHtml(title)}</b><p class="small">${escapeHtml(String(entry.deviceId).slice(0, 8))} · asked ${escapeHtml(when(entry.requestedAtMs))}</p>${grantSummary(entry)}</div><div class="actions">${button(token, '/pair/approve', 'Approve', 'primary', id)}${button(token, '/pair/deny', 'Deny', 'danger', id)}</div></li>`;
  }).join('');
  return `<section class="waiting"><h2>Waiting for approval</h2><p class="small">Approve only a phone you recognize.</p><ul class="grp">${rows}</ul></section>`;
}

function stepsSection(status) {
  const minutes = status && Math.max(1, Math.ceil((status.expiresAt - Date.now()) / 60_000));
  let scan = 'Press Show the code, then point your phone’s camera at it.';
  if (status?.phone) scan = 'Done. Your phone is connected to the relay.';
  else if (status) scan = `It works once, for about ${minutes} more minute${minutes === 1 ? '' : 's'}.`;
  return `<ol class="grp steps"><li><div><b>Scan the code</b><p>${scan}</p></div></li><li><div><b>Type the six numbers your phone shows</b><p>That proves it is your phone, and nobody in between.</p></div></li></ol>`;
}

function codePanel(token, { status, outcome }, wrong) {
  const why = OUTCOMES[outcome] ? `<p class="why" role="status">${OUTCOMES[outcome]}</p>` : '';
  if (status?.phone) {
    const who = status.phone.name ? escapeHtml(status.phone.name) : 'A phone';
    const left = `${status.triesLeft} ${status.triesLeft === 1 ? 'try' : 'tries'}`;
    let note = '';
    if (wrong) note = `<p class="wrong" role="alert">That code didn't match. ${left} left.</p>`;
    else if (status.triesLeft < 3) note = `<p class="small">${left} left.</p>`;
    return `<div class="card"><h2>${who} joined</h2>${note}<form method="post" action="/pair/relay/confirm">${hidden(token)}<label for="code">Type the six numbers it shows</label><input id="code" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" autofocus required><button class="primary" type="submit">Confirm</button></form><p class="small">If it shows none, or it isn't your phone, cancel.</p>${button(token, '/pair/relay/cancel', 'Cancel')}</div>`;
  }
  if (status) {
    return `<div class="shown">${why}<div class="qrbox">${qrSvg(status.link, { label: 'QR code that pairs a phone through the relay' })}</div>${button(token, '/pair/relay/cancel', 'Cancel')}</div>`;
  }
  return `<div class="card">${why}<p>The code works once, for five minutes.</p>${button(token, '/pair/relay/open', 'Show the code', 'primary')}</div>`;
}

const PHONE_ICON = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/></svg>';

// Said for a phone whose device is not known: its key cannot be taken with the row.
const KEY_KEPT = 'It can’t come through the relay any more. If it also connects over Wi-Fi or Tailscale, remove it in Versutus on another phone: Gateways, then Phones.';

function pairedSection(token, { paired, notice, keyKept }) {
  if (!paired.length && !notice && !keyKept) return '';
  let done = notice ? `<p class="done" role="status">${escapeHtml(notice)} is paired.</p>` : '';
  if (keyKept) done = `<p class="done" role="status">${KEY_KEPT}</p>`;
  const rows = paired.map((entry) => {
    const seen = entry.here ? 'Here now' : `Last here ${when(Date.parse(entry.lastSeenAt ?? entry.pairedAt))}`;
    const room = `<input type="hidden" name="roomId" value="${escapeHtml(entry.roomId)}">`;
    const name = escapeHtml(entry.name);
    return `<li class="phone">${PHONE_ICON}<div><b>${name}</b><p class="small">${escapeHtml(seen)}</p></div><details id="remove-${escapeHtml(entry.roomId.slice(0, 16))}"><summary>Remove<span class="unseen"> ${name}</span></summary><p class="small">${entry.known === false ? KEY_KEPT : 'It loses access until you pair it again.'}</p>${button(token, '/pair/relay/revoke', `Remove ${name}`, 'danger', room)}</details></li>`;
  }).join('');
  return `<section class="paired"><h2>Paired phones</h2>${done}${rows ? `<ul class="grp">${rows}</ul>` : ''}</section>`;
}

function wifiSection(token, { open, code }, relayMissing) {
  let shown = '';
  if (code) {
    const path = pairingQrMatrix(code)
      .flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x + 4} ${y + 4}h1v1h-1z`] : [])))
      .join('');
    shown = `<div class="wificode"><p>Enter this code in Versutus, or scan the QR code:</p><strong>${escapeHtml(code)}</strong><div class="qrbox"><svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29" role="img" aria-label="QR code for pairing code ${escapeHtml(code)}" data-payload="${escapeHtml(code)}"><rect width="29" height="29" fill="white"/><path d="${path}" fill="black"/></svg></div></div>`;
  }
  const state = open
    ? '<p class="done">The Wi-Fi pairing window is open. The next phone will be granted automatically.</p>'
    : `<p>The Wi-Fi pairing window is closed.</p>${button(token, '/pair/open', 'Open for 5 minutes')}`;
  return `<details id="wifi" class="wifi grp"${open || relayMissing ? ' open' : ''}><summary><span>On the same Wi-Fi<small>Pair without the relay</small></span></summary><div>${state}${shown}</div></details>`;
}

/**
 * The page's content under <body>.
 * relay is null when the Gate runs without one.
 */
function pairingBody({ token, host, pending, wifi, relay }, wrong) {
  const name = host ? host[0].toUpperCase() + host.slice(1) : 'this PC';
  let lead = '';
  let main = '<p class="norelay">The relay isn\'t set up, so a phone can only pair on the same Wi-Fi. See <code>relay/README.md</code>.</p>';
  if (relay) {
    lead = relay.status?.phone
      ? 'One more step: type the six numbers.'
      : 'Point your phone’s camera at the code. It opens Versutus.';
    main = `<div class="pair">${stepsSection(relay.status)}${codePanel(token, relay, wrong)}${pairedSection(token, relay)}</div>`;
  }
  const foot = `This page only opens on this PC.${relay ? " The relay passes along encrypted traffic it can't read." : ''}`;
  return `<main><header><h1>Pair a phone with ${escapeHtml(name)}</h1>${lead ? `<p>${lead}</p>` : ''}</header>${waitingSection(token, pending)}${main}${wifiSection(token, wifi, !relay)}<p class="foot">${foot}</p></main>`;
}

/**
 * What the page shows, as `<phone waiting>.<everything>` hashes. The first part
 * is empty unless a phone waits for its numbers, and changes with each code it
 * is given; the script keeps typed digits while it stays the same.
 */
export function pairingView(model) {
  const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 24);
  const status = model.relay?.status;
  const field = status?.phone ? hash(`${status.expiresAt}:${status.turn}`).slice(0, 8) : '';
  return `${field}.${hash(pairingBody(model, false))}`;
}

// Reloads when /pair/state changes. Open <details> survive the reload, typed
// digits are never thrown away while their phone still waits, and nothing is
// reloaded over a form that is on its way.
const SCRIPT = `(function () {
  var view = document.body.dataset.view;
  var sending = false;
  document.addEventListener('submit', function (event) {
    if (sending) event.preventDefault();
    sending = true;
  });
  try {
    JSON.parse(sessionStorage.getItem('open') || '[]').forEach(function (id) {
      var part = document.getElementById(id);
      if (part) part.open = true;
    });
    sessionStorage.setItem('open', '[]');
  } catch (error) {}
  function keep() {
    try {
      var open = Array.from(document.querySelectorAll('details[open]'), function (part) { return part.id; });
      sessionStorage.setItem('open', JSON.stringify(open));
    } catch (error) {}
  }
  async function check() {
    try {
      var answer = await fetch('/pair/state', { cache: 'no-store' });
      var next = answer.ok ? (await answer.json()).view : view;
      var field = document.getElementById('code');
      var typing = field && field.value && next.split('.')[0] === view.split('.')[0];
      if (next !== view && !typing && !sending) {
        keep();
        if (location.pathname === '/pair') location.reload();
        else location.replace('/pair');
        return;
      }
    } catch (error) {}
    setTimeout(check, 2000);
  }
  setTimeout(check, 2000);
}());`;

const CSS = `
@font-face{font-family:'Instrument Serif';src:url(/pair/serif.ttf) format('truetype');font-display:swap}
:root{color-scheme:dark;--ink:#F5F7FA;--soft:#B4BAC6;--dim:#8A8F98;--night:#0A0A0B;--v:139 124 255;--lit:#A79BFF;--ok:#63D7A6;--no:#E98080;--amber:#D6B76A;--card:rgb(28 28 34/.72);--serif:'Instrument Serif',Georgia,serif}
*{box-sizing:border-box;margin:0;padding:0;min-width:0}
body{min-height:100vh;background:radial-gradient(80% 420px at 50% -40px,rgb(var(--v)/.4),transparent 76%) no-repeat,var(--night);color:var(--ink);font:1rem/1.42 system-ui,sans-serif;padding:2rem 1rem;overflow-wrap:anywhere}
main{max-width:920px;margin:0 auto;display:grid;gap:1.5rem}
h1,h2{font-family:var(--serif);font-weight:400;letter-spacing:-.01em}
h1{font-size:clamp(2.5rem,9vw,3.25rem);line-height:1.05}
h2{font-size:1.75rem;line-height:1.1;margin-bottom:.5rem}
header,.card,.shown,.norelay,.message{text-align:center}
p{color:var(--soft)}
header p,.small,.foot,.steps p{color:var(--soft);font-size:.9rem}
header p{font-size:1rem;margin-top:.4rem}
b{font-weight:600;display:block}
ul,ol{list-style:none}
.grp{border-radius:20px;background:var(--card);box-shadow:inset 0 1px 0 #ffffff12;padding:.25rem 0}
.pair{display:grid;grid-template-columns:minmax(0,1fr) 330px;grid-template-rows:auto 1fr;gap:1.25rem 3.4rem;align-items:start}
.steps{grid-column:1;counter-reset:step;padding:.5rem .25rem}
.steps li{counter-increment:step;display:flex;gap:.85rem;padding:.8rem .95rem}
.steps li::before{content:counter(step);font:1.5625rem/1 var(--serif);color:var(--lit);width:1.1rem;flex:none;text-align:center}
.card,.shown{grid-column:2;grid-row:1/span 2;display:grid;gap:.9rem;justify-items:center}
.card{border-radius:26px;background:var(--card);box-shadow:inset 0 1px 0 #ffffff12,0 0 70px rgb(var(--v)/.22);padding:2rem 1.25rem;align-content:center;min-height:330px}
.card form{display:grid;gap:.75rem;justify-items:center;width:100%}
.qrbox{width:min(330px,100%);aspect-ratio:1;padding:12px;border-radius:26px;background:#fff;box-shadow:0 0 90px rgb(var(--v)/.5)}
.qr{display:block;width:100%;height:100%}
label{color:var(--soft)}
input[name=code]{width:100%;max-width:17rem;min-height:66px;border-radius:14px;border:1px solid rgb(167 155 255/.7);background:linear-gradient(180deg,rgb(var(--v)/.34),rgb(var(--v)/.08));color:var(--ink);font:2.5rem/1 var(--serif);letter-spacing:.3em;text-align:center;padding:.25rem 0 .25rem .3em}
button{min-height:44px;border:0;border-radius:26px;padding:.6rem 1.35rem;background:#222228;box-shadow:inset 0 1px 0 #ffffff14;color:var(--ink);font:500 1rem/1.3 system-ui,sans-serif;cursor:pointer;max-width:100%}
button.primary{min-height:52px;min-width:12rem;font-weight:600;color:#fff;background:linear-gradient(170deg,#6A59EC,#5443D6);box-shadow:inset 0 1px 0 #ffffff55,0 10px 30px rgb(var(--v)/.34)}
button.danger{color:var(--no)}
:focus-visible{outline:2px solid #CFC7FF;outline-offset:3px}
summary{min-height:44px;display:flex;align-items:center;cursor:pointer;border-radius:12px}
.paired{grid-column:1}
.phone{display:flex;flex-wrap:wrap;align-items:center;gap:0 .85rem;min-height:60px;padding:.5rem .9rem}
.phone>div{flex:1}
.icon{width:22px;height:22px;flex:none;color:var(--lit)}
.phone summary{color:var(--no);font-size:.95rem;list-style:none;padding:0 .5rem;min-width:44px;justify-content:center}
.phone summary::-webkit-details-marker{display:none}
.phone details[open]{flex-basis:100%;display:grid;justify-items:start;gap:.5rem}
.phone details[open]>summary{justify-content:flex-start;padding:0}
.phone details p{margin:.25rem 0 .6rem}
.unseen{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.request{display:flex;flex-wrap:wrap;gap:1rem;justify-content:space-between;align-items:flex-start;padding:.9rem 1rem}
.request>div:first-child{flex:1 1 16rem}
.actions{display:flex;gap:.6rem;flex-wrap:wrap;align-items:center}
.actions form{display:flex}
.actions button{height:44px;min-height:44px;min-width:6.5rem}
.waiting>.small{margin-bottom:10px}
.grant{margin-top:.4rem;font-weight:600;color:var(--ink)}
.scopes{padding-left:1.1rem;list-style:disc;color:var(--soft);font-size:.9rem}
code{font-family:ui-monospace,monospace;font-size:.92em}
.refused,.wrong{color:var(--no)}
.trimmed,.why{color:var(--amber)}
.done{color:var(--ok);margin-bottom:.5rem}
.wifi{padding:.25rem 1rem}
.wifi summary{font:1.75rem/1.2 var(--serif);gap:1rem;list-style:none;padding:.5rem 0}
.wifi summary::-webkit-details-marker{display:none}
.wifi summary::after{content:"";flex:none;width:.6rem;height:.6rem;margin:0 .3rem 0 auto;border:solid var(--lit);border-width:0 2px 2px 0;transform:rotate(-45deg)}
.wifi[open]>summary::after{transform:rotate(45deg)}
.wifi small{display:block;font:.9rem/1.4 system-ui,sans-serif;color:var(--dim)}
.wifi[open] small{display:none}
.wifi>div{display:grid;gap:.75rem;justify-items:start;padding:.5rem 0 .9rem}
.wificode{display:grid;gap:.6rem;justify-items:start;width:100%}
.wificode strong{font:700 1.5rem ui-monospace,monospace;letter-spacing:.12em}
.wificode .qrbox{width:min(214px,100%);box-shadow:none;border-radius:18px}
.foot{color:var(--dim);padding:0 .25rem}
.message{max-width:34rem;margin:8vh auto;display:grid;gap:1rem;justify-items:center}
.message .reason{color:var(--dim);font-size:.9rem}
a{color:var(--lit);display:inline-flex;align-items:center;min-height:44px;padding:0 .5rem;border-radius:12px}
@media(max-width:759px){.pair{grid-template-columns:minmax(0,1fr);grid-template-rows:none}.steps,.card,.shown,.paired{grid-column:1;grid-row:auto}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
`;

function htmlDocument(nonce, title, body, bodyAttributes = '', script = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Versutus Gate</title><style nonce="${nonce}">${CSS}</style></head><body${bodyAttributes}>${body}${script ? `<script nonce="${nonce}">${script}</script>` : ''}</body></html>`;
}

/** The pairing page itself. `wrong` adds the line for a code that didn't match. */
export function pairingDocument(nonce, model, { wrong = false } = {}) {
  return htmlDocument(nonce, 'Pair a phone', pairingBody(model, wrong), ` data-view="${pairingView(model)}"`, SCRIPT);
}

function messageDocument(nonce, heading, text, reason = '') {
  return htmlDocument(nonce, escapeHtml(heading), `<main class="message"><h1>${escapeHtml(heading)}</h1>${text ? `<p>${text}</p>` : ''}${reason ? `<p class="reason">${escapeHtml(reason)}</p>` : ''}<a href="/pair">Back to pairing</a></main>`);
}

export function refusalDocument(nonce, entry) {
  const named = typeof entry.role === 'string' && entry.role.trim() ? `the role ${entry.role.trim()}` : 'an empty role';
  return messageDocument(nonce, 'Request refused', `The Gate does not know ${escapeHtml(named)}, so no grant was issued and the request is still waiting. Deny it, or have the phone request pairing again with a role this Gate knows.`);
}

export function relayNotReadyDocument(nonce, message) {
  return messageDocument(nonce, "The relay isn't ready", 'The relay did not start. Check that it is set up, then try again.', message);
}

export function notFoundDocument(nonce) {
  return messageDocument(nonce, 'Not found', '');
}
