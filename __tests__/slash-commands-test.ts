import { executeGatewaySlashCommand, getSlashCommandSuggestions } from '@/lib/gateway/slash-commands';
import { METHOD_GUIDANCE, METHOD_TO_ROUTE } from '@/lib/gateway/rpc-routes';

describe('slash commands', () => {
  test('executes local help without a gateway RPC', async () => {
    const gatewayRequest = jest.fn();
    const result = await executeGatewaySlashCommand('/help', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(result.text).toContain('Available commands');
    // Help answers entirely locally -- no wire call at all.
    expect(gatewayRequest).not.toHaveBeenCalled();
  });

  test('passes JSON parameters through /rpc', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({ ok: true });
    const result = await executeGatewaySlashCommand('/rpc models.list {"limit":5}', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(gatewayRequest).toHaveBeenCalledWith('models.list', { limit: 5 });
    expect(result.title).toBe('/rpc models.list');
  });

  test('shows the active Hermes model without unsupported config RPC', async () => {
    const gatewayRequest = jest.fn();
    const result = await executeGatewaySlashCommand('/model', {
      hello: null,
      currentModel: 'hermes-agent',
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(result.text).toContain('hermes-agent');
    expect(gatewayRequest).not.toHaveBeenCalled();
  });

  test('short-circuits commands the capability snapshot marks unavailable', async () => {
    const gatewayRequest = jest.fn();
    const result = await executeGatewaySlashCommand('/channels', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      methods: { channels: { available: false, reason: 'Not offered by this gateway' } },
    });
    expect(gatewayRequest).not.toHaveBeenCalled();
    expect(result.text).toContain('not available');
    expect(result.title).toBe('/channels');
  });

  test('still routes /channels when the snapshot is empty', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({ channels: [] });
    await executeGatewaySlashCommand('/channels', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(gatewayRequest).toHaveBeenCalledWith('channels.status', {});
  });

  test('/models reads an OpenAI-shaped {data} catalog instead of claiming nothing matched', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({
      object: 'list',
      data: [
        { id: 'nous/poolside/laguna-xs-2.1:free', provider: 'Nous Portal' },
        { id: 'opencode-zen/laguna-s-2.1-free', provider: 'OpenCode Zen' },
      ],
    });
    const result = await executeGatewaySlashCommand('/models', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(result.text).toContain('laguna-xs-2.1:free');
    expect(result.text).not.toBe('No models matched.');
  });

  test('/tools effective answers from the tools.list catalog instead of the undispatched method', async () => {
    const catalog = { toolsets: [{ name: 'shell', description: 'run commands' }] };
    const gatewayRequest = jest.fn().mockResolvedValue(catalog);
    const result = await executeGatewaySlashCommand('/tools effective', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(gatewayRequest).toHaveBeenCalledWith('tools.list', {});
    expect(gatewayRequest).not.toHaveBeenCalledWith('tools.effective', expect.anything());
    expect(result.text).toContain('- shell: run commands');
  });

  test('bare /tools still reads tools.list with byte-identical rows', async () => {
    const catalog = { toolsets: [{ name: 'shell', description: 'run commands' }] };
    const bareRequest = jest.fn().mockResolvedValue(catalog);
    const bare = await executeGatewaySlashCommand('/tools', {
      hello: null,
      gatewayRequest: bareRequest,
      runAgentCommand: jest.fn(),
    });
    expect(bareRequest).toHaveBeenCalledWith('tools.list', {});
    const effectiveRequest = jest.fn().mockResolvedValue(catalog);
    const effective = await executeGatewaySlashCommand('/tools effective', {
      hello: null,
      gatewayRequest: effectiveRequest,
      runAgentCommand: jest.fn(),
    });
    expect(effective.text).toBe(bare.text);
  });

  test('/tools effective names the failure when the catalog read is refused', async () => {
    const gatewayRequest = jest.fn().mockRejectedValue(new Error('Unknown method "tools.list"'));
    const result = await executeGatewaySlashCommand('/tools effective', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(gatewayRequest).toHaveBeenCalledWith('tools.list', {});
    expect(result.text).toContain('could not be read');
  });
});

describe('slash command palette', () => {
  test('typing / surfaces local and registry suggestions', () => {
    const suggestions = getSlashCommandSuggestions('/', null, [], {});
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.some((s) => s.value === '/help')).toBe(true);
  });

  test('filters by prefix', () => {
    const suggestions = getSlashCommandSuggestions('/model', null, [], {});
    expect(suggestions.every((s) => s.value.toLowerCase().includes('/model'))).toBe(true);
  });

  test('hides unavailable commands when live methods are known and prefix is short', () => {
    const methods = { channels: { available: false, reason: 'Not offered' } };
    const suggestions = getSlashCommandSuggestions('/ch', null, [], methods);
    expect(suggestions.every((s) => !s.unavailable)).toBe(true);
  });

  test('groups suggestions by family', () => {
    const suggestions = getSlashCommandSuggestions('/model', null, [], {});
    const families = new Set(suggestions.map((s) => s.family));
    expect(families.size).toBeGreaterThanOrEqual(1);
  });

  test('surfaces recent commands first', () => {
    const suggestions = getSlashCommandSuggestions('/', null, ['/model set foo'], {});
    expect(suggestions[0]?.value).toBe('/model set foo');
  });
});

describe('/model set override', () => {
  // Wording changed with the keep-chat rule: the pick runs in this chat now.
  test('confirmed override tells the operator the next message runs on it, in this chat', async () => {
    const setModelOverride = jest.fn();
    const result = await executeGatewaySlashCommand('/model set kimi-k3 --confirm', {
      hello: null,
      gatewayRequest: jest.fn().mockRejectedValue(new Error('no catalog')),
      runAgentCommand: jest.fn(),
      setModelOverride,
    });
    expect(setModelOverride).toHaveBeenCalledWith('kimi-k3');
    expect(result.text).toMatch(/next message runs on this model, in this chat/i);
  });
});

describe('a bare model name', () => {
  const row = (providerId: string, modelId: string, available = true) => (
    { id: `${providerId}/${modelId}`, providerId, modelId, available }
  );
  const catalogue = {
    object: 'list',
    data: [
      row('openai', 'gpt-5'),
      row('anthropic', 'opus'), row('azure', 'opus'),
      row('one', 'solo'), row('two', 'solo', false),
    ],
  };
  const run = async (command: string) => {
    const setModelOverride = jest.fn();
    const result = await executeGatewaySlashCommand(command, {
      hello: null,
      gatewayRequest: jest.fn().mockResolvedValue(catalogue),
      runAgentCommand: jest.fn(),
      setModelOverride,
    });
    return { result, setModelOverride };
  };

  // Saved bare, every later send made the Gate read the whole catalogue to find
  // the provider.
  test('is found, and saved with its full id and provider', async () => {
    const { result, setModelOverride } = await run('/model GPT-5');
    expect(setModelOverride).toHaveBeenCalledWith('openai/gpt-5', 'openai');
    expect(result.text).toContain('Model override set to openai/gpt-5');
    expect(result.text).not.toMatch(/not found/i);
  });

  test('offered by two providers sets nothing and names both', async () => {
    const { result, setModelOverride } = await run('/model opus');
    expect(setModelOverride).not.toHaveBeenCalled();
    expect(result.text).toContain('/model anthropic/opus');
    expect(result.text).toContain('/model azure/opus');
  });

  test('takes the one provider that can answer over one signed out', async () => {
    const { setModelOverride } = await run('/model solo');
    expect(setModelOverride).toHaveBeenCalledWith('one/solo', 'one');
  });

  test('is found by /model set as well', async () => {
    const preview = await run('/model set gpt-5');
    expect(preview.result.text).toContain('Catalog: openai/gpt-5');
    const confirmed = await run('/model set gpt-5 --confirm');
    expect(confirmed.setModelOverride).toHaveBeenCalledWith('openai/gpt-5', 'openai');
  });

  test('two providers under /model set asks for the full id', async () => {
    const { result, setModelOverride } = await run('/model set opus --confirm');
    expect(setModelOverride).not.toHaveBeenCalled();
    expect(result.text).toContain('/model set azure/opus --confirm');
  });
});

const SPEND_LIST = {
  object: 'list',
  data: [
    { input_tokens: 100, output_tokens: 50, actual_cost_usd: 0.5 },
    { input_tokens: 20, output_tokens: 5, estimated_cost_usd: 0.25 },
  ],
};

describe('/usage and /cost from session records', () => {
  test('/usage totals tokens and cost from sessions.list, never usage.status', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue(SPEND_LIST);
    const result = await executeGatewaySlashCommand('/usage', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(gatewayRequest).toHaveBeenCalledWith('sessions.list', expect.any(Object));
    expect(gatewayRequest).not.toHaveBeenCalledWith('usage.status', expect.anything());
    expect(result.title).toBe('/usage');
    expect(result.text).toContain('Sessions: 2');
    expect(result.text).toContain('Tokens: 175');
    expect(result.text).toContain('Cost: $0.75');
  });

  test('/cost uses the same session totals and never calls usage.cost', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue(SPEND_LIST);
    const result = await executeGatewaySlashCommand('/cost', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(gatewayRequest).toHaveBeenCalledWith('sessions.list', expect.any(Object));
    expect(gatewayRequest).not.toHaveBeenCalledWith('usage.cost', expect.anything());
    expect(result.title).toBe('/cost');
    expect(result.text).toContain('Cost: $0.75');
  });

  test('still reports spend when the snapshot says usage.status is not dispatched', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue(SPEND_LIST);
    const result = await executeGatewaySlashCommand('/usage', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      methods: { usage: { available: false, reason: 'not dispatched by this gateway' } },
    });
    expect(gatewayRequest).toHaveBeenCalledWith('sessions.list', expect.any(Object));
    expect(result.text).toContain('Tokens: 175');
    expect(result.text).not.toContain('not available');
  });

  test('a refused sessions.list is a failed read, not zero spend', async () => {
    const gatewayRequest = jest.fn().mockRejectedValue(new Error('sessions.list is not supported'));
    const result = await executeGatewaySlashCommand('/usage', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    // Corrected expectation: a refused read names its cause. The old exact
    // copy dropped the reason, so an auth failure and a timeout read the same.
    expect(result.text).toBe('Sessions could not be read: sessions.list is not supported');
    expect(result.text).not.toMatch(/Tokens: 0/);
  });

  test('an unparseable list is a failed read, not zero spend', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({ error: 'boom' });
    const result = await executeGatewaySlashCommand('/cost', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(result.text).toBe('Sessions could not be read.');
  });

  test('an empty list is empty-ok, not a failed read', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({ data: [] });
    const result = await executeGatewaySlashCommand('/usage', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(result.text).toContain('Sessions: 0');
    expect(result.text).toContain('Tokens: 0');
    expect(result.text).toContain('Cost: —');
  });
});

const GATE_HEALTH = { status: 'ok', checks: { db: 'ok', cache: { status: 'degraded', detail: 'slow' } } };

describe('/status and /diagnostics name health checks', () => {
  test('/status prints named checks from status, not a JSON blob', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue(GATE_HEALTH);
    const result = await executeGatewaySlashCommand('/status', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(gatewayRequest).toHaveBeenCalledWith('status', {});
    expect(gatewayRequest).not.toHaveBeenCalledWith('diagnostics.stability', expect.anything());
    expect(result.title).toBe('/status');
    expect(result.text).toContain('Status: ok');
    expect(result.text).toContain('db: ok');
    expect(result.text).toContain('cache: degraded');
    expect(result.text).toContain('slow');
    expect(result.text).not.toMatch(/[{}\[\]]/);
    expect(result.raw).toBeUndefined();
  });

  test('/diagnostics prints the same named checks from diagnostics.full', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue(GATE_HEALTH);
    const result = await executeGatewaySlashCommand('/diagnostics', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(gatewayRequest).toHaveBeenCalledWith('diagnostics.full', {});
    expect(gatewayRequest).not.toHaveBeenCalledWith('diagnostics.stability', expect.anything());
    expect(result.title).toBe('/diagnostics');
    expect(result.text).toContain('db: ok');
    expect(result.text).not.toBe('Diagnostics summary');
    expect(result.raw).toBeUndefined();
  });

  test('a refused health read is a failed read, never {} under a success title', async () => {
    const gatewayRequest = jest.fn().mockRejectedValue(new Error('diagnostics.full is not supported'));
    const status = await executeGatewaySlashCommand('/status', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    // Corrected expectation: the refused read keeps its summary sentence but
    // now appends the reason; the old copy hid it entirely.
    expect(status.text).toBe('Health checks could not be read: diagnostics.full is not supported');
    expect(status.text).not.toMatch(/online|\{\}/);
    expect(status.raw).toBeUndefined();

    const diagnostics = await executeGatewaySlashCommand('/diagnostics', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    // Same corrected expectation for /diagnostics: reason included.
    expect(diagnostics.text).toBe('Health checks could not be read: diagnostics.full is not supported');
    expect(diagnostics.text).not.toBe('Diagnostics summary');
  });

  test('an unparseable payload is a failed read, not Status: online', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({ error: 'boom' });
    const result = await executeGatewaySlashCommand('/status', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(result.text).toBe('Health checks could not be read.');
    expect(result.text).not.toMatch(/online/);
  });

  test('an empty checks map is empty-ok, not a failed read', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({ status: 'ok', checks: {} });
    const result = await executeGatewaySlashCommand('/diagnostics', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(result.text).toContain('Status: ok');
    expect(result.text).toContain('No health checks.');
  });
});

describe('locally answered commands bypass the snapshot block', () => {
  const BLOCKED_BY_SNAPSHOT = { available: false, reason: 'not dispatched by this gateway' };

  test('/env answers from environments.list when the snapshot marks environments undispatched', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({
      environments: [{ name: 'PGPASSWORD', status: 'set' }],
    });
    const result = await executeGatewaySlashCommand('/env', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      methods: { environments: BLOCKED_BY_SNAPSHOT },
    });
    expect(gatewayRequest).toHaveBeenCalledWith('environments.list', {});
    expect(result.text).toContain('PGPASSWORD (status: set)');
    expect(result.text).not.toContain('not available');
  });

  test('/env with a name answers from environments.check instead of blocking on the snapshot', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({
      id: 'opencode-local',
      state: 'ready',
      probe: { state: 'ready', cliVersion: '1.17.9', protocol: 'acp' },
    });
    const result = await executeGatewaySlashCommand('/env opencode-local', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      methods: { environments: BLOCKED_BY_SNAPSHOT },
    });
    expect(gatewayRequest).toHaveBeenCalledWith('environments.check', { id: 'opencode-local' });
    expect(result.text).toContain('opencode-local');
    expect(result.text).toContain('ready');
    expect(result.text).not.toContain('not available');
  });

  test('/session current answers the open session id when the snapshot marks sessions.current undispatched', async () => {
    const gatewayRequest = jest.fn();
    const result = await executeGatewaySlashCommand('/session current', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      currentSessionId: 'sess-abc',
      methods: { 'session-current': BLOCKED_BY_SNAPSHOT },
    });
    expect(gatewayRequest).not.toHaveBeenCalled();
    expect(result.text).toContain('sess-abc');
    expect(result.text).not.toContain('not available');
  });

  test('/session current without an open session keeps the snapshot block', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({ sessionId: 'sess-remote' });
    const result = await executeGatewaySlashCommand('/session current', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      methods: { 'session-current': BLOCKED_BY_SNAPSHOT },
    });
    // No local id means no local answer: the undispatched remote read stays blocked.
    expect(gatewayRequest).not.toHaveBeenCalled();
    expect(result.text).toContain('not available');
  });

  test('/run reaches the run driver even when the snapshot marks runs.create undispatched', async () => {
    // `/run` executes through the REST run driver (`context.runTask`), not an
    // RPC. The snapshot judges the registry's `runs.create`, which no Gate
    // advertises, so without the bypass a working run is refused at dispatch.
    const runTask = jest.fn().mockResolvedValue({ runId: 'run-1', status: 'succeeded', result: 'done' });
    const result = await executeGatewaySlashCommand('/run hello there', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      runTask,
      methods: { 'run-task': BLOCKED_BY_SNAPSHOT },
    });
    expect(runTask).toHaveBeenCalledWith('hello there', expect.any(Function));
    expect(result.text).toContain('Run complete');
    expect(result.text).not.toContain('not available');
  });

  test('/device answers device.info first and never asks device.list on a direct host', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({ deviceId: 'phone-1', role: 'owner' });
    const result = await executeGatewaySlashCommand('/device', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      methods: { device: BLOCKED_BY_SNAPSHOT },
    });
    expect(gatewayRequest).toHaveBeenCalledWith('device.info', {});
    expect(gatewayRequest).not.toHaveBeenCalledWith('device.list', expect.anything());
    expect(result.text).toBe('Device info');
    expect(result.text).not.toContain('not available');
  });

  test('/device falls back to device.list when device.info is not dispatched', async () => {
    const gatewayRequest = jest.fn().mockImplementation((method: string) => {
      if (method === 'device.info') return Promise.reject(new Error('device.info is not supported'));
      return Promise.resolve({ devices: [{ deviceId: 'phone-1', role: 'owner', scopes: ['operator'], issuedAtMs: 0, revoked: false }] });
    });
    const result = await executeGatewaySlashCommand('/device', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      methods: { device: BLOCKED_BY_SNAPSHOT },
    });
    expect(gatewayRequest).toHaveBeenCalledWith('device.info', {});
    expect(gatewayRequest).toHaveBeenCalledWith('device.list', {});
    expect(result.text).toContain('phone-1');
    expect(result.text).not.toContain('not available');
  });

  test('/device names the device.info failure when both reads fail', async () => {
    const gatewayRequest = jest.fn().mockRejectedValue(new Error('device.info is not supported'));
    const result = await executeGatewaySlashCommand('/device', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      methods: { device: BLOCKED_BY_SNAPSHOT },
    });
    expect(result.text).toContain('Device info could not be read');
    expect(result.text).not.toContain('not available');
  });

  test('/device repair reads device.list past the snapshot block and never calls device.repair', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({ devices: [{ deviceId: 'phone-1', role: 'owner', scopes: ['operator'], issuedAtMs: 0, revoked: false }] });
    const result = await executeGatewaySlashCommand('/device repair', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      methods: { device: BLOCKED_BY_SNAPSHOT },
    });
    expect(gatewayRequest).toHaveBeenCalledWith('device.list', {});
    expect(gatewayRequest).not.toHaveBeenCalledWith('device.repair', expect.anything());
    expect(gatewayRequest).not.toHaveBeenCalledWith('device.info', expect.anything());
    expect(gatewayRequest).not.toHaveBeenCalledWith('device.revoke', expect.anything());
    expect(result.text).toContain('phone-1');
    expect(result.text).toContain('Reconnect');
    expect(result.title).toBe('/device repair');
    expect(result.text).not.toContain('not available');
  });

  test('/device repair names the device.list failure when the registry cannot be read', async () => {
    const gatewayRequest = jest.fn().mockRejectedValue(new Error('device.list is not supported by this gateway.'));
    const result = await executeGatewaySlashCommand('/device repair', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(gatewayRequest).toHaveBeenCalledWith('device.list', {});
    expect(gatewayRequest).not.toHaveBeenCalledWith('device.repair', expect.anything());
    expect(result.text).toContain('Paired devices could not be read');
    expect(result.text).toContain('device.list is not supported');
  });

  test('device.* guidance names the device.list fallback instead of denying a registry', () => {
    expect(METHOD_TO_ROUTE['device.info']).toBeUndefined();
    expect(METHOD_TO_ROUTE['device.repair']).toBeUndefined();
    expect(METHOD_TO_ROUTE['device.revoke']).toBeUndefined();
    for (const key of ['device.info', 'device.repair', 'device.revoke'] as const) {
      expect(METHOD_GUIDANCE[key]).toMatch(/device\.list/);
      expect(METHOD_GUIDANCE[key]).toMatch(/\/v1\/capabilities\/rpc/);
      expect(METHOD_GUIDANCE[key]).toMatch(/\{devices\}/);
      expect(METHOD_GUIDANCE[key]).not.toMatch(/has no device registry REST/);
      expect(METHOD_GUIDANCE[key]).toMatch(/never rendered/);
    }
    expect(METHOD_GUIDANCE['device.revoke']).toMatch(/device\.revoke/);
  });

  test('/agents still blocks with its guidance when the snapshot marks it undispatched', async () => {
    const gatewayRequest = jest.fn();
    const result = await executeGatewaySlashCommand('/agents', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      methods: { agents: BLOCKED_BY_SNAPSHOT },
    });
    expect(gatewayRequest).not.toHaveBeenCalled();
    expect(result.text).toContain('not available');
    expect(result.text).toContain('agents are profiles');
  });
});

describe('/model auth from the providers registry', () => {
  const READY_SNAPSHOT = {
    id: 'openai',
    label: 'OpenAI',
    providerType: 'openai',
    mode: 'api_key',
    auth: { state: 'ready', credentialCustodian: 'gate' },
    readiness: { state: 'ready', checkedAt: '2026-09-03T00:00:00.000Z' },
    catalog: {
      state: 'fresh',
      source: 'live',
      generation: 1,
      models: [{ providerId: 'openai', id: 'gpt-5', available: true }],
    },
  };
  const MISSING_SNAPSHOT = {
    id: 'xai',
    label: 'xAI',
    providerType: 'xai',
    mode: 'api_key',
    auth: { state: 'missing', credentialCustodian: 'gate' },
    readiness: { state: 'unavailable', checkedAt: '2026-09-03T00:00:00.000Z' },
    catalog: { state: 'unavailable', source: 'last_known_good', generation: 0, models: [] },
  };

  test('/model auth answers from providers.list even when the snapshot blocks model-auth', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({ providers: [READY_SNAPSHOT, MISSING_SNAPSHOT] });
    const result = await executeGatewaySlashCommand('/model auth', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      methods: { 'model-auth': { available: false, reason: 'not dispatched by this gateway' } },
    });
    expect(gatewayRequest).toHaveBeenCalledWith('providers.list', {});
    expect(gatewayRequest).not.toHaveBeenCalledWith('models.authStatus', expect.anything());
    expect(result.title).toBe('/model auth');
    // Per-provider lines render the Providers screen state (providerUiState).
    expect(result.text).toContain('OpenAI');
    expect(result.text).toContain('Ready');
    expect(result.text).toContain('xAI');
    expect(result.text).toContain('Not configured');
    expect(result.text).not.toContain('not available');
  });

  test('/model auth answers from providers.list with no snapshot at all', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({ providers: [READY_SNAPSHOT] });
    const result = await executeGatewaySlashCommand('/model auth', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(gatewayRequest).toHaveBeenCalledWith('providers.list', {});
    expect(gatewayRequest).not.toHaveBeenCalledWith('models.authStatus', expect.anything());
    expect(result.text).toContain('Ready');
  });

  test('/model auth names the providers.list failure instead of the snapshot block', async () => {
    const gatewayRequest = jest.fn().mockRejectedValue(new Error('providers.list is not supported by this gateway.'));
    const result = await executeGatewaySlashCommand('/model auth', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
      methods: { 'model-auth': { available: false, reason: 'not dispatched by this gateway' } },
    });
    expect(gatewayRequest).toHaveBeenCalledWith('providers.list', {});
    expect(result.text).toContain('Model auth could not be read');
    expect(result.text).toContain('providers.list is not supported');
  });

  test('/model auth says none reported when the registry is empty', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({ providers: [] });
    const result = await executeGatewaySlashCommand('/model auth', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(result.text).toContain('none reported');
  });
});

describe('/workflow runs stored step sequences', () => {
  const workflows = [
    {
      id: 'w1',
      name: 'Digest',
      steps: [
        { id: 's1', prompt: 'Read {{input}}' },
        { id: 's2', prompt: 'Summarize' },
      ],
    },
  ];

  test('lists stored workflows when given no name', async () => {
    const result = await executeGatewaySlashCommand('/workflow', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
    });
    expect(result.text).toContain('Digest: 2 steps');
  });

  test('a moved backup stays out of the empty list and still runs by name', async () => {
    const runWorkflow = jest.fn(async () => 'done');
    const hidden = await executeGatewaySlashCommand('/workflow', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      hiddenWorkflowIds: new Set(['w1']),
      runWorkflow,
    });
    expect(hidden.text).toBe('These routines are on your PC now. Open Routines to run them.');
    const ran = await executeGatewaySlashCommand('/workflow Digest', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      hiddenWorkflowIds: new Set(['w1']),
      runWorkflow,
    });
    expect(runWorkflow).toHaveBeenCalled();
    expect(ran.text).toContain('Digest');
  });

  test('runs a named workflow step by step with the input substituted', async () => {
    const calls: string[] = [];
    const runTask = jest.fn().mockImplementation(async (prompt: string) => {
      calls.push(prompt);
      return { runId: 'r', status: 'succeeded', result: 'ok' };
    });
    const result = await executeGatewaySlashCommand('/workflow digest the mail', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      runTask,
    });
    expect(calls).toEqual(['Read the mail', 'Summarize']);
    expect(result.text).toContain('ok');
  });

  test('a failing step stops the workflow and names it', async () => {
    const runTask = jest
      .fn()
      .mockResolvedValueOnce({ runId: 'r1', status: 'failed', error: 'boom' })
      .mockResolvedValue({ runId: 'r2', status: 'succeeded', result: 'ok' });
    const result = await executeGatewaySlashCommand('/workflow Digest', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      runTask,
    });
    expect(runTask).toHaveBeenCalledTimes(1);
    expect(result.text).toContain('Stopped at step s1');
  });

  test('a step whose run never resolved stops the workflow, is not recorded as a run, and says so', async () => {
    // The client stopped polling before the run reached a terminal status: the
    // step's outcome is unknown, so step 2 must not run and the run must not
    // tally as completed.
    const runTask = jest
      .fn()
      .mockResolvedValueOnce({ runId: 'r1', status: 'unknown', unresolved: true, error: 'poll timed out' })
      .mockResolvedValue({ runId: 'r2', status: 'succeeded', result: 'ok' });
    const onWorkflowsChanged = jest.fn();
    const result = await executeGatewaySlashCommand('/workflow Digest', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      runTask,
      onWorkflowsChanged,
    });
    expect(runTask).toHaveBeenCalledTimes(1);
    expect(result.text).toContain('Step s1 did not finish');
    expect(result.text).toContain('status is unknown (poll timed out)');
    expect(result.text).toContain('Stopped at step s1');
    expect(onWorkflowsChanged).not.toHaveBeenCalled();
  });

  test('an unknown name is refused without running anything', async () => {
    const runTask = jest.fn();
    const result = await executeGatewaySlashCommand('/workflow nope', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      runTask,
    });
    expect(runTask).not.toHaveBeenCalled();
    expect(result.text).toContain('Unknown workflow: nope');
  });

  test('a completed run tallies into the stored set; a stopped one does not', async () => {
    const onWorkflowsChanged = jest.fn();
    const succeeded = { runId: 'r', status: 'succeeded', result: 'ok' };
    await executeGatewaySlashCommand('/workflow Digest', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      runTask: jest.fn().mockResolvedValue(succeeded),
      onWorkflowsChanged,
    });
    expect(onWorkflowsChanged).toHaveBeenCalledTimes(1);
    expect(onWorkflowsChanged.mock.calls[0][0][0].runCount).toBe(1);
    expect(typeof onWorkflowsChanged.mock.calls[0][0][0].lastRunAt).toBe('number');

    // A failing step stops the workflow — that is not a run of it.
    onWorkflowsChanged.mockClear();
    const failing = jest
      .fn()
      .mockResolvedValueOnce({ runId: 'r1', status: 'failed', error: 'boom' });
    await executeGatewaySlashCommand('/workflow Digest', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      runTask: failing,
      onWorkflowsChanged,
    });
    expect(onWorkflowsChanged).not.toHaveBeenCalled();

    // A list can be tallied without a save path; nothing is written.
    onWorkflowsChanged.mockClear();
    await executeGatewaySlashCommand('/workflow Digest', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      runTask: jest.fn().mockResolvedValue(succeeded),
    });
    expect(onWorkflowsChanged).not.toHaveBeenCalled();
  });

  test('the list names a workflow its run count and last stamp', async () => {
    const tallied = [
      {
        id: 'w1',
        name: 'Digest',
        steps: [{ id: 's1', prompt: 'p' }],
        runCount: 2,
        lastRunAt: 1758000000000,
      },
    ];
    const result = await executeGatewaySlashCommand('/workflow', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows: tallied,
    });
    expect(result.text).toContain('Digest: 1 step — run 2 times');
    expect(result.text).toContain('last');
  });
});

describe('/workflow names may hold spaces', () => {
  const workflows = [
    { id: 'w1', name: 'Morning', steps: [{ id: 'm1', prompt: 'Morning {{input}}' }] },
    { id: 'w2', name: 'Morning Brief', steps: [{ id: 'b1', prompt: 'Brief {{input}}' }] },
  ];

  const run = async (input: string, runTask: jest.Mock) =>
    executeGatewaySlashCommand(input, {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      runTask,
    });

  test('the longest stored name the text opens with runs, with the rest as its input', async () => {
    const runTask = jest.fn().mockResolvedValue({ runId: 'r', status: 'succeeded', result: 'ok' });
    await run('/workflow Morning Brief hello', runTask);
    expect(runTask.mock.calls.map((call) => call[0])).toEqual(['Brief hello']);
  });

  test('a shorter name still runs when the text does not open with the longer one', async () => {
    const runTask = jest.fn().mockResolvedValue({ runId: 'r', status: 'succeeded', result: 'ok' });
    await run('/workflow morning x', runTask);
    expect(runTask.mock.calls.map((call) => call[0])).toEqual(['Morning x']);
  });

  test('a multi-word name matches case-insensitively and runs with no input', async () => {
    const runTask = jest.fn().mockResolvedValue({ runId: 'r', status: 'succeeded', result: 'ok' });
    await run('/workflow morning BRIEF', runTask);
    expect(runTask.mock.calls.map((call) => call[0])).toEqual(['Brief {{input}}']);
  });

  test('a multi-word name that matches nothing still names the first token as unknown', async () => {
    const runTask = jest.fn();
    const result = await executeGatewaySlashCommand('/workflow Evening Brief', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows: [workflows[1]],
      runTask,
    });
    expect(runTask).not.toHaveBeenCalled();
    expect(result.text).toContain('Unknown workflow: Evening');
  });
});

describe('the palette completes stored workflow names', () => {
  test('each stored workflow is a `/workflow <name>` row', () => {
    const rows = getSlashCommandSuggestions(
      '/workflow ',
      null,
      [],
      {},
      [],
      12,
      [],
      [
        {
          id: 'w1',
          name: 'Digest',
          steps: [{ id: 's1', prompt: 'p' }],
          runCount: 2,
          lastRunAt: 1758000000000,
        },
        { id: 'w2', name: 'Triage bugs', steps: [{ id: 's1', prompt: 'p' }] },
      ],
    );
    const digest = rows.find((row) => row.value === '/workflow Digest ');
    expect(digest).toBeDefined();
    expect(digest?.family).toBe('Workflow');
    expect(digest?.description).toContain('run 2 times');
    const triage = rows.find((row) => row.value === '/workflow Triage bugs ');
    expect(triage?.description).toContain('1 step');
  });

  test('without stored workflows the palette is unchanged', () => {
    expect(getSlashCommandSuggestions('/workflow ', null, [], {}, [], 12, [])).toHaveLength(0);
  });
});

describe('/workflow management', () => {
  test('new creates a workflow from pipe-separated steps', async () => {
    const onWorkflowsChanged = jest.fn();
    const result = await executeGatewaySlashCommand('/workflow new Digest | read mail | summarize', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows: [],
      onWorkflowsChanged,
    });
    const next = onWorkflowsChanged.mock.calls[0][0];
    expect(next).toHaveLength(1);
    expect(next[0].name).toBe('Digest');
    expect(next[0].steps.map((step: { prompt: string }) => step.prompt)).toEqual([
      'read mail',
      'summarize',
    ]);
    expect(result.text).toContain('Saved Digest');
  });

  test('delete and rename fold the stored set', async () => {
    const workflows = [{ id: 'w1', name: 'Digest', steps: [{ id: 's1', prompt: 'p' }] }];
    const onWorkflowsChanged = jest.fn();
    await executeGatewaySlashCommand('/workflow delete Digest', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      onWorkflowsChanged,
    });
    expect(onWorkflowsChanged.mock.calls[0][0]).toEqual([]);

    onWorkflowsChanged.mockClear();
    const renamed = await executeGatewaySlashCommand('/workflow rename Digest | Morning', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      onWorkflowsChanged,
    });
    expect(onWorkflowsChanged.mock.calls[0][0][0].name).toBe('Morning');
    expect(renamed.text).toContain('Morning');
  });

  test('without a save path the management command refuses', async () => {
    const result = await executeGatewaySlashCommand('/workflow delete Digest', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows: [],
    });
    expect(result.text).toContain('cannot save');
  });

  test('a store that could not be read refuses with that reason, without a save path', async () => {
    // The provider passes no onWorkflowsChanged when the read failed, so an
    // empty snapshot can never be written back over the stored set.
    const result = await executeGatewaySlashCommand('/workflow new Digest | read mail', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows: [],
      workflowsUnavailable: "Could not read this device's saved workflows, so nothing was changed.",
    });
    expect(result.text).toBe(
      "Could not read this device's saved workflows, so nothing was changed.",
    );
  });

  test('a save that fails is reported, not announced as done', async () => {
    const workflows = [{ id: 'w1', name: 'Digest', steps: [{ id: 's1', prompt: 'p' }] }];
    const onWorkflowsChanged = jest.fn().mockRejectedValue(new Error('disk full'));
    const removed = await executeGatewaySlashCommand('/workflow delete Digest', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      onWorkflowsChanged,
    });
    expect(removed.text).toBe('Could not save workflows: disk full');

    const created = await executeGatewaySlashCommand('/workflow new Morning | read mail', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      onWorkflowsChanged,
    });
    expect(created.text).toBe('Could not save workflows: disk full');
  });

  test('new refuses a name another workflow holds, and saves nothing', async () => {
    const workflows = [{ id: 'w1', name: 'Digest', steps: [{ id: 's1', prompt: 'p' }] }];
    const onWorkflowsChanged = jest.fn();
    const result = await executeGatewaySlashCommand('/workflow new  digest  | read mail', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      onWorkflowsChanged,
    });
    expect(result.text).toContain('A workflow named Digest already exists.');
    expect(onWorkflowsChanged).not.toHaveBeenCalled();
  });

  test('rename refuses a name another workflow holds, but allows its own name in a new case', async () => {
    const workflows = [
      { id: 'w1', name: 'Digest', steps: [{ id: 's1', prompt: 'p' }] },
      { id: 'w2', name: 'Morning', steps: [{ id: 's2', prompt: 'q' }] },
    ];
    const onWorkflowsChanged = jest.fn();
    const clash = await executeGatewaySlashCommand('/workflow rename Morning | digest', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      onWorkflowsChanged,
    });
    expect(clash.text).toContain('A workflow named Digest already exists.');
    expect(onWorkflowsChanged).not.toHaveBeenCalled();

    const sameName = await executeGatewaySlashCommand('/workflow rename Digest | digest', {
      hello: null,
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      workflows,
      onWorkflowsChanged,
    });
    expect(sameName.text).toContain('Renamed Digest to digest.');
    expect(onWorkflowsChanged.mock.calls[0][0][0].name).toBe('digest');
  });
});
