import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fakeOAuthIssuer } from './fixtures/oauth-issuer.mjs';
import { OAuthManager } from '../core/providers/oauth/refresh.mjs';
import { CredentialVault } from '../core/credentials/vault.mjs';

const cleanups = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

async function manager({ stored } = {}) {
  const issuer = await fakeOAuthIssuer();
  const gateHome = await mkdtemp(join(tmpdir(), 'gate-oauth-'));
  const vault = new CredentialVault({
    gateHome,
    backend: {
      protect: async (plain) => Buffer.from(plain),
      unprotect: async (cipher) => Buffer.from(cipher),
    },
  });
  await vault.set('oauth/fake-oauth', JSON.stringify(stored ?? {
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    expiresAt: new Date(Date.now() - 1000).toISOString(),
  }));
  const oauth = new OAuthManager({
    vault,
    profiles: new Map([['fake-oauth', {
      id: 'fake-oauth',
      issuer: issuer.issuer,
      clientId: 'public',
    }]]),
  });
  cleanups.push(async () => {
    await issuer.close();
    await rm(gateHome, { recursive: true, force: true });
  });
  return { oauth, issuer };
}

test('rotating refresh is single-flight and persists the newest token', async () => {
  const { oauth, issuer } = await manager();
  const [first, second] = await Promise.all([
    oauth.getAccess('fake-oauth'),
    oauth.getAccess('fake-oauth'),
  ]);
  assert.equal(issuer.refreshCalls, 1);
  assert.equal(first.accessToken, second.accessToken);
  assert.equal(first.accessToken, 'access-2');
});

test('invalid_grant deletes unusable tokens and records needs_reauth', async () => {
  const { oauth, issuer } = await manager();
  issuer.failRefreshWith('invalid_grant', 400);
  await assert.rejects(() => oauth.getAccess('fake-oauth'), /needs_reauth|invalid_grant/);
  assert.equal(await oauth.readTokens('fake-oauth'), undefined);
});

test('429 retains the grant and records a retryable failure', async () => {
  const { oauth, issuer } = await manager();
  issuer.failRefreshWith('temporarily_unavailable', 429);
  await assert.rejects(() => oauth.getAccess('fake-oauth'), /temporarily_unavailable|429/);
  const stored = await oauth.readTokens('fake-oauth');
  assert.equal(stored.refreshToken, 'refresh-1');
});

// `refresh_token: stored.refreshToken` serialised to the literal string
// "undefined" when a grant had no refresh token, and the vendor's answer to
// that was folded into whatever it happened to be -- never "sign in again".
test('a grant with no refresh token fails as needs_reauth and sends nothing', async () => {
  const { oauth, issuer } = await manager({
    stored: {
      accessToken: 'access-1',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    },
  });

  await assert.rejects(() => oauth.getAccess('fake-oauth'), (error) => {
    assert.equal(error.code, 'needs_reauth', 'a grant with no refresh token was not sent to sign in again');
    return true;
  });
  assert.equal(issuer.refreshCalls, 0, 'the token endpoint was asked with refresh_token=undefined');
});

// `begin` handed the phone an attempt whose `authorizationUrl` was null when an
// issuer advertised no authorization endpoint; the sheet had nothing to open
// and the attempt could only die on its TTL.
test('begin refuses an issuer that advertises no authorization endpoint', async () => {
  const issuer = 'http://127.0.0.1:8080';
  const oauth = new OAuthManager({
    vault: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => {},
    },
    profiles: new Map([['fake-oauth', { issuer, clientId: 'public' }]]),
    // The issuer's metadata document, minus the endpoint this test is about.
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ token_endpoint: `${issuer}/token` }),
    }),
  });

  await assert.rejects(() => oauth.begin('fake-oauth'), (error) => {
    assert.equal(error.code, 'missing_authorization_endpoint');
    return true;
  });
  assert.equal(oauth.attempts.attempts.size, 0, 'an attempt with nowhere to go was left behind');
});
