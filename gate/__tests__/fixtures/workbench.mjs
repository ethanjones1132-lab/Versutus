import { mkdir, mkdtemp, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGate } from '../../core/server.mjs';
import { DeviceTokenStore } from '../../core/device-tokens.mjs';

export async function workbench(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'gate-workbench-'));
  const kind = 'core/capabilities/provider/kind.mjs';
  await mkdir(join(root, 'core/capabilities/provider'), { recursive: true });
  await copyFile(new URL('../../' + kind, import.meta.url), join(root, kind));
  await mkdir(join(root, 'registry'));
  const store = new DeviceTokenStore(join(root, '.device-tokens.json'));
  const devices = {};
  for (const id of ['one', 'two', 'reader']) {
    devices[id] = await store.issue(id, { role: 'operator', scopes: id === 'reader' ? ['operator.read'] : ['terminal:use'] });
  }
  const gate = await createGate({ root, port: 0, gateHome: join(root, 'home'), ...options });
  devices.admin = gate.token;
  t.after(async () => {
    await gate.close();
    await rm(root, { recursive: true, force: true });
  });
  async function request(method, path, body, id = 'one') {
    const response = await fetch('http://127.0.0.1:' + gate.port + path, {
      method, body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + devices[id] },
    });
    return { status: response.status, ...await response.json() };
  }
  /** A request whose body is the bytes themselves. */
  async function sendBytes(path, bytes, id = 'one') {
    const response = await fetch('http://127.0.0.1:' + gate.port + path, {
      method: 'POST', body: bytes,
      headers: { 'Content-Type': 'application/octet-stream', Authorization: 'Bearer ' + devices[id] },
    });
    return { status: response.status, ...await response.json() };
  }
  return { root, request, sendBytes };
}
