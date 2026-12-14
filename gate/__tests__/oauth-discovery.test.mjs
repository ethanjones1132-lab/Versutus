import { test, after } from 'node:test';
import assert from 'node:assert/strict';

import { fakeOAuthIssuer } from './fixtures/oauth-issuer.mjs';
import { discoverIssuer } from '../core/providers/oauth/discovery.mjs';

test('discovers token and device endpoints from a pinned issuer', async () => {
  const issuer = await fakeOAuthIssuer();
  after(() => issuer.close());
  const metadata = await discoverIssuer(issuer.issuer);
  assert.equal(metadata.token_endpoint, `${issuer.issuer}/token`);
  assert.equal(metadata.device_authorization_endpoint, `${issuer.issuer}/device`);
});

test('rejects discovery that leaves the issuer host', async () => {
  await assert.rejects(
    () => discoverIssuer('https://evil.example'),
    /issuer|host|pin/i,
  );
});

// A vendor that accepts the socket and never answers used to hold discovery --
// and `begin()` behind it -- until the process ended, because the only signal
// the fetch carried was the caller's and `begin()` has none. The deadline now
// ends it, and says which deadline it was.
test('a hung issuer discovery ends with a named timeout error', async () => {
  const signals = [];
  const neverAnswers = (_url, init = {}) => {
    signals.push(init.signal);
    return new Promise((_resolve, reject) => {
      // What a real fetch does when its signal aborts: reject with the reason.
      init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    });
  };

  await assert.rejects(
    () => discoverIssuer('http://127.0.0.1:8080', { fetchImpl: neverAnswers, timeoutMs: 25 }),
    (error) => {
      assert.equal(error.code, 'issuer_discovery_timeout');
      assert.match(error.message, /timed out after 25ms/);
      return true;
    },
  );
  assert.equal(signals.length, 1, 'discovery did not reach the issuer');
  assert.equal(signals[0].aborted, true, 'the deadline never reached the request');
});

// The caller's own cancellation is still the caller's: a chat that stops keeps
// rejecting with its reason instead of being relabelled as a discovery timeout.
test('a caller\'s abort still wins over the discovery deadline', async () => {
  const controller = new AbortController();
  let started;
  const reached = new Promise((resolve) => { started = resolve; });
  const neverAnswers = (_url, init = {}) => {
    started();
    return new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    });
  };
  const pending = discoverIssuer('http://127.0.0.1:8080', {
    fetchImpl: neverAnswers,
    signal: controller.signal,
    timeoutMs: 60_000,
  });
  await reached;
  controller.abort(new Error('chat stopped'));
  await assert.rejects(pending, /chat stopped/);
});
