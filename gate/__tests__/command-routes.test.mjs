import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workbench } from './fixtures/workbench.mjs';

test('command routes check scope, location, device and Gate safety', async (t) => {
  const { request, root } = await workbench(t);
  const path = '/v1/commands/runs';
  const payload = { runId: 'a', name: 'Try', command: 'echo ok', location: { environmentId: 'missing', root: 0 } };
  for (const [method, suffix] of [['GET', ''], ['GET', '/a'], ['POST', ''], ['POST', '/a/stop']]) {
    assert.equal((await request(method, path + suffix, method === 'POST' ? payload : undefined, 'reader')).status, 403);
  }
  const missing = await request('POST', path, payload);
  assert.equal(missing.run.status, 'failed');
  assert.match(missing.run.lastLine, /folder is missing/);
  const { folders } = await request('PUT', '/v1/folders', { paths: [root] });
  payload.location.environmentId = 'folder:' + folders[0].id;
  payload.runId = 'b';
  assert.equal((await request('POST', path, { ...payload, command: 'node gate/cli.mjs service restart' })).error.code, 'stops_the_gate');
  assert.equal((await request('POST', path, payload, 'two')).run.status, 'failed');
  payload.command = process.platform === 'win32' ? 'Start-Sleep 15' : 'sleep 15';
  payload.runId = 'c';
  assert.equal((await request('POST', path, payload)).run.status, 'running');
  assert.equal((await request('GET', path + '/c?after=0')).run.status, 'running');
  assert.equal((await request('GET', path + '/c', undefined, 'two')).status, 404);
  assert.equal((await request('POST', path + '/c/stop', {}, 'two')).status, 404);
  assert.equal((await request('POST', path + '/c/stop', {})).run.status, 'stopped');
  assert.equal((await request('GET', path)).runs.length, 2);
  payload.runId = 'tap:123';
  payload.command = 'echo ok';
  const result = await request('POST', path, payload);
  assert.equal(result.run.status, 'running');
  assert.equal((await request('GET', path + '/tap%3A123')).run?.runId, payload.runId);
  payload.runId = 'd';
  payload.command = process.platform === 'win32' ? 'Start-Sleep 15' : 'sleep 15';
  assert.equal((await request('POST', path, payload)).run.status, 'running');
  assert.equal((await request('POST', '/v1/capabilities/rpc', { method: 'device.revoke', params: { deviceId: 'one' } }, 'admin')).status, 200);
  assert.equal((await request('GET', path)).status, 401);
});
