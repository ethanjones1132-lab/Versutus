import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAlertStore } from '../core/alerts/store.mjs';
import { tellPhone } from '../core/alerts/notices.mjs';

test('an unreadable file is not saved over and sends nothing', async (t) => {
  const gateHome = await mkdtemp(join(tmpdir(), 'alerts-'));
  t.after(() => rm(gateHome, { recursive: true, force: true }));
  const dir = join(gateHome, 'alerts');
  await mkdir(dir);
  const path = join(dir, 'state.json');
  await writeFile(path, '{');
  const store = createAlertStore({ gateHome });
  assert.equal(await store.read(), null);
  await store.update(() => assert.fail('unreadable'));
  assert.equal(await readFile(path, 'utf8'), '{');
});

test('a phone hears each notice once, also after the store is read again', async (t) => {
  const gateHome = await mkdtemp(join(tmpdir(), 'alerts-'));
  t.after(() => rm(gateHome, { recursive: true, force: true }));
  const store = createAlertStore({ gateHome });
  const sends = [];
  const options = { now: 100, notify: async (event) => { sends.push(event); return { ok: true, sent: 1 }; } };
  await store.update((state) => tellPhone(state, 'phone', { enabled: true }, options));
  await store.update(async (state) => {
    state.routines.job = { name: 'Job', failedAt: 50 };
    await tellPhone(state, 'phone', { enabled: true }, options);
  });
  await createAlertStore({ gateHome }).update((state) => tellPhone(state, 'phone', { enabled: true }, options));
  assert.equal(sends.length, 1);
});
