import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildManifest } from '../core/manifest.mjs';

const capabilityKinds = [
  { id: 'provider', label: 'Model provider', family: 'provider', configFields: [{ key: 'flavor', label: 'Flavor', type: 'enum', required: true, options: ['openai', 'anthropic', 'custom'] }] },
];

const capabilityInstances = [
  {
    id: 'claude',
    kind: 'provider',
    label: 'Claude',
    family: 'provider',
    manifestEntry: { id: 'claude', label: 'Claude', basePath: '/p/claude', models: ['claude-opus-5'], capabilities: { chat: true, streaming: true } },
  },
];

test('declares the manifest spec version and kind', () => {
  const manifest = buildManifest({ name: "Ethan's Gate", capabilityKinds, capabilityInstances });
  assert.equal(manifest.manifest, 'versutus-gateway/v1');
  assert.equal(manifest.kind, 'versutus-gate');
  assert.equal(manifest.name, "Ethan's Gate");
});

test('routine editing is advertised only by a backend that supports it', () => {
  const plain = buildManifest({ name: 'Gate', backends: [{ capabilities: ['cron'] }] });
  assert.equal(plain.endpoints.jobUpdate, undefined);
  const editing = buildManifest({ name: 'Gate', backends: [{ capabilities: ['cron', 'cron-edit'] }] });
  assert.equal(editing.endpoints.jobUpdate, '/v1/jobs/{id}');
});

test('describes a backend by identity, capability and health, never by its workspace path', () => {
  const backend = {
    id: 'opencode-local',
    label: 'OpenCode',
    kind: 'environment',
    adapterId: 'opencode',
    capabilities: ['sessions', 'tools', 'models'],
    workspaceRoot: 'C:\\Projects\\Versutus',
    state: 'ready',
    cliVersion: '1.18.18',
  };
  const manifest = buildManifest({ name: 'Gate', capabilityKinds, capabilityInstances, backends: [backend] });

  // The public manifest is answered without a device grant, so the parts of a
  // backend a phone legitimately needs are still there...
  assert.deepEqual(manifest.backends, [{
    id: 'opencode-local',
    label: 'OpenCode',
    kind: 'environment',
    adapterId: 'opencode',
    capabilities: ['sessions', 'tools', 'models'],
    state: 'ready',
    cliVersion: '1.18.18',
  }]);
  // ...and the local directory the environment may write to is not.
  assert.equal(manifest.backends[0].workspaceRoot, undefined);
  const serialized = JSON.stringify(manifest);
  assert.equal(JSON.stringify(manifest.backends).includes('workspaceRoot'), false);
  assert.equal(serialized.includes(JSON.stringify(backend.workspaceRoot)), false, 'the local workspace path must not be published');
});

test('keeps advertising the backend-driven endpoints and capabilities without the workspace path', () => {
  const manifest = buildManifest({
    name: 'Gate',
    backends: [{ id: 'opencode-local', label: 'OpenCode', capabilities: ['sessions'], workspaceRoot: 'C:\\Projects' }],
  });
  assert.equal(manifest.endpoints.backends, '/v1/backends');
  assert.equal(manifest.capabilities.sessions, true);
  assert.equal(manifest.backends.length, 1);
  assert.equal(manifest.backends[0].label, 'OpenCode');
});

test('advertises tailnet IPv4s on transport when given, and omits an empty list', () => {
  const withIp = buildManifest({
    name: 'Gate',
    capabilityKinds,
    capabilityInstances,
    ipv4: ['100.101.102.103', '100.101.102.103'],
  });
  assert.deepEqual(withIp.transport, { primary: 'http', ipv4: ['100.101.102.103'] });
  const without = buildManifest({ name: 'Gate', capabilityKinds, capabilityInstances });
  assert.equal(without.transport.ipv4, undefined);
});

test('publishes only validated tailnet IPv4s, dropping hostnames, LAN IPs, and malformed entries', () => {
  const manifest = buildManifest({
    name: 'Gate',
    capabilityKinds,
    capabilityInstances,
    ipv4: [
      '100.101.102.103',
      '100.101.102.103',
      'gate.example.ts.net',
      '192.168.1.30',
      '127.0.0.1',
      '100.64',
      '299.1.1.1',
      '100.64.0.1',
      '',
      'not-an-ip',
      42,
    ],
  });
  assert.deepEqual(manifest.transport, { primary: 'http', ipv4: ['100.101.102.103', '100.64.0.1'] });
});

test('omits the ipv4 transport key when no entry is a valid tailnet IP', () => {
  const manifest = buildManifest({
    name: 'Gate',
    capabilityKinds,
    capabilityInstances,
    ipv4: ['gate.example.ts.net', '192.168.1.30', ''],
  });
  assert.deepEqual(manifest.transport, { primary: 'http' });
  assert.equal(manifest.transport.ipv4, undefined);
});

test('advertises design-spec transport, endpoints, and capabilities', () => {
  const manifest = buildManifest({ name: 'Gate', capabilityKinds, capabilityInstances });
  assert.deepEqual(manifest.transport, { primary: 'http' });
  assert.deepEqual(manifest.endpoints, {
    health: '/health',
    models: '/v1/models',
    chat: '/v1/chat/completions',
    // A streamed turn can outlive its socket, so Stop is a route of its own.
    chatCancel: '/v1/chat/cancel',
    // And the turn itself is durable, so what it did is readable and replayable.
    turns: '/v1/turns',
    turnEvents: '/v1/turns/{turnId}/events',
    automations: '/v1/automations',
    results: '/v1/results',
    providers: '/v1/providers',
    environments: '/v1/environments',
    capabilitiesRpc: '/v1/capabilities/rpc',
    // The shell is the Gate's own process, so it needs no backend attached.
    terminal: '/v1/terminal/stream',
    terminalSessions: '/v1/terminal/sessions',
    commandRuns: '/v1/commands/runs',
    folders: '/v1/folders',
    folderUpload: '/v1/folders/{id}/files',
    systemHealth: '/v1/system/health',
    filesRecent: '/v1/files/recent',
    work: '/v1/work',
  });
  // One entry per endpoint above. Claiming only chat+models made the Gate
  // render as featureless in the app despite serving all of these.
  assert.deepEqual(manifest.capabilities, {
    chat: true,
    streaming: true,
    models: true,
    providers: true,
    environments: true,
    capabilityRegistry: true,
    terminal: true,
  });
});

test('derives providers[] from capabilityInstances of kind provider, in the legacy shape', () => {
  const manifest = buildManifest({ name: 'Gate', capabilityKinds, capabilityInstances });
  assert.equal(manifest.providers.length, 1);
  assert.deepEqual(manifest.providers[0], {
    id: 'claude',
    label: 'Claude',
    basePath: '/p/claude',
    models: ['claude-opus-5'],
    capabilities: { chat: true, streaming: true },
  });
});

test('excludes non-provider instances from the legacy providers[] array', () => {
  const mixed = [
    ...capabilityInstances,
    { id: 'standup', kind: 'cron', label: 'Standup', family: 'cron', manifestEntry: { id: 'standup', schedule: '0 9 * * 1-5' } },
  ];
  const manifest = buildManifest({ name: 'Gate', capabilityKinds, capabilityInstances: mixed });
  assert.equal(manifest.providers.length, 1);
  assert.equal(manifest.providers[0].id, 'claude');
});

test('advertises capabilityKinds and capabilityInstances verbatim', () => {
  const manifest = buildManifest({ name: 'Gate', capabilityKinds, capabilityInstances });
  assert.deepEqual(manifest.capabilityKinds, capabilityKinds);
  assert.deepEqual(manifest.capabilityInstances, capabilityInstances);
});

test('never leaks the API key env var name or base URL to the client', () => {
  const manifest = buildManifest({ name: 'Gate', capabilityKinds, capabilityInstances });
  const serialized = JSON.stringify(manifest);
  assert.equal(serialized.includes('ANTHROPIC_API_KEY'), false);
  assert.equal(serialized.includes('api.anthropic.com'), false);
});

test('advertises the signed access path so the app can pair', () => {
  const manifest = buildManifest({ name: 'Gate', capabilityKinds, capabilityInstances });
  assert.equal(manifest.auth.grantPath, '/.well-known/gateway/access');
  assert.ok(manifest.auth.schemes.includes('bearer'));
});

test('serves a valid manifest with nothing configured', () => {
  const manifest = buildManifest({ name: 'Gate', capabilityKinds: [], capabilityInstances: [] });
  assert.deepEqual(manifest.providers, []);
  assert.deepEqual(manifest.capabilityKinds, []);
  assert.deepEqual(manifest.capabilityInstances, []);
  assert.equal(manifest.manifest, 'versutus-gateway/v1');
});
