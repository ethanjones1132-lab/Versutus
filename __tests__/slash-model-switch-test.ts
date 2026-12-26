import { executeGatewaySlashCommand } from '@/lib/gateway/slash-commands';

/**
 * The bare form `/model <name>` should switch directly through the existing
 * `setModelOverride` path -- it does not require the `set` verb nor the
 * `--confirm` flag. Picking a model is not destructive, and this composer
 * path is live for both Hermes (override) and OpenClaw (config.patch), not
 * dead in favour of the sheet. The legacy `set <name> --confirm` form must
 * keep parsing so anything that scripts it does not break.
 *
 * The confirmation wording changed with the keep-chat rule (task 3): a pick
 * no longer reopens the session on a Gate, so these pins read the new line.
 */
describe('/model <name> direct switch', () => {
  test('bare form with a Hermes setModelOverride dispatches the switch without --confirm', async () => {
    const setModelOverride = jest.fn().mockResolvedValue(undefined);
    const gatewayRequest = jest.fn().mockRejectedValue(new Error('no catalog'));
    const result = await executeGatewaySlashCommand('/model grok-4', {
      hello: null,
      currentModel: 'gateway-default',
      gatewayRequest,
      runAgentCommand: jest.fn(),
      setModelOverride,
    });
    expect(setModelOverride).toHaveBeenCalledWith('grok-4');
    expect(result.text).toMatch(/next message runs on this model/i);
  });

  test('the owner in the catalogue goes along, and a chat that cannot be kept is not promised', async () => {
    const setModelOverride = jest.fn().mockResolvedValue({ keptChat: false });
    const gatewayRequest = jest.fn(async () => ({ models: [{ id: 'grok-4', providerId: 'xai', available: true }] }));
    const result = await executeGatewaySlashCommand('/model grok-4', {
      hello: null,
      currentModel: 'gateway-default',
      gatewayRequest: gatewayRequest as never,
      runAgentCommand: jest.fn(),
      setModelOverride,
    });
    expect(setModelOverride).toHaveBeenCalledWith('grok-4', 'xai');
    expect(result.text).toMatch(/next message starts a new chat on this model/i);
    expect(result.text).not.toMatch(/in this chat/i);
  });

  test('bare form without setModelOverride falls through to config.patch (OpenClaw path)', async () => {
    const gatewayRequest = jest.fn().mockResolvedValue({
      hash: 'h1',
      config: { agents: { defaults: { model: { primary: 'gateway-default' } } } },
    });
    gatewayRequest.mockImplementation((method: string) => {
      if (method === 'config.get') {
        return Promise.resolve({
          hash: 'h1',
          config: { agents: { defaults: { model: { primary: 'gateway-default' } } } },
        });
      }
      if (method === 'models.list') {
        return Promise.resolve({ models: [{ id: 'grok-4', name: 'grok-4' }] });
      }
      if (method === 'config.patch') {
        return Promise.resolve({ ok: true, hash: 'h2' });
      }
      return Promise.reject(new Error(`unexpected: ${method}`));
    });
    const result = await executeGatewaySlashCommand('/model grok-4', {
      hello: null,
      currentModel: 'gateway-default',
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(gatewayRequest).toHaveBeenCalledWith('config.patch', expect.objectContaining({
      baseHash: 'h1',
    }));
    expect(result.text).toContain('Default model updated to grok-4');
  });

  test('legacy /model set <name> --confirm still parses and dispatches', async () => {
    const setModelOverride = jest.fn().mockResolvedValue(undefined);
    const gatewayRequest = jest.fn().mockRejectedValue(new Error('no catalog'));
    const result = await executeGatewaySlashCommand('/model set kimi-k3 --confirm', {
      hello: null,
      currentModel: 'gateway-default',
      gatewayRequest,
      runAgentCommand: jest.fn(),
      setModelOverride,
    });
    expect(setModelOverride).toHaveBeenCalledWith('kimi-k3');
    expect(result.text).toMatch(/next message runs on this model/i);
  });

  test('/model with no args still reports the active model', async () => {
    const result = await executeGatewaySlashCommand('/model', {
      hello: null,
      currentModel: 'hermes-agent',
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
    });
    expect(result.text).toContain('hermes-agent');
  });

  test('a bare /model <name> reports progress when the catalog cannot be read', async () => {
    const setModelOverride = jest.fn().mockResolvedValue(undefined);
    const gatewayRequest = jest.fn().mockResolvedValue({ models: [] });
    const result = await executeGatewaySlashCommand('/model qwen-3', {
      hello: null,
      currentModel: 'gateway-default',
      gatewayRequest,
      runAgentCommand: jest.fn(),
      setModelOverride,
    });
    // Empty catalog is treated as unknown -- we still dispatch through
    // setModelOverride rather than refusing, because picking a model is
    // not destructive and the operator already typed the name.
    expect(setModelOverride).toHaveBeenCalledWith('qwen-3');
    expect(result.text).toMatch(/next message runs on this model|override/i);
  });

  test('a bare /model <unknown-id> warns it is not in the live catalog but still sets the override', async () => {
    const setModelOverride = jest.fn().mockResolvedValue(undefined);
    const gatewayRequest = jest.fn().mockResolvedValue({
      models: [{ id: 'grok-4', name: 'grok-4' }],
    });
    const result = await executeGatewaySlashCommand('/model unknown-id', {
      hello: null,
      currentModel: 'gateway-default',
      gatewayRequest,
      runAgentCommand: jest.fn(),
      setModelOverride,
    });
    expect(setModelOverride).toHaveBeenCalledWith('unknown-id');
    expect(result.text).toContain('Not found in the live catalog');
    expect(result.text).toMatch(/next message runs on this model/i);
  });

  test('/model fallbacks reads the catalogue once for every id in one command', async () => {
    // One 241 KB `models.list` per id used to cross the relayed link to answer
    // a yes/no question; a memoised read shared by the whole command is one.
    let modelsListCalls = 0;
    const gatewayRequest = jest.fn();
    gatewayRequest.mockImplementation(async (method: string) => {
      if (method === 'models.list') {
        modelsListCalls += 1;
        return { models: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
      }
      if (method === 'config.get') {
        return { hash: 'h1', config: { agents: { defaults: { model: { fallbacks: [] } } } } };
      }
      throw new Error(`unexpected: ${method}`);
    });
    await executeGatewaySlashCommand('/model fallbacks a,b,c', {
      hello: null,
      gatewayRequest,
      runAgentCommand: jest.fn(),
    });
    expect(modelsListCalls).toBe(1);
  });

  test('a bare /model <known-id> sets the override with no warning', async () => {
    const setModelOverride = jest.fn().mockResolvedValue(undefined);
    const gatewayRequest = jest.fn().mockResolvedValue({
      models: [{ id: 'grok-4', name: 'grok-4' }],
    });
    const result = await executeGatewaySlashCommand('/model grok-4', {
      hello: null,
      currentModel: 'gateway-default',
      gatewayRequest,
      runAgentCommand: jest.fn(),
      setModelOverride,
    });
    expect(setModelOverride).toHaveBeenCalledWith('grok-4');
    expect(result.text).not.toContain('Not found in the live catalog');
    expect(result.text).toMatch(/next message runs on this model/i);
  });
});

/**
 * `/model fallbacks` and `/model set-agent` have their own handlers further
 * down runModelCommand. With a Hermes setModelOverride wired, the bare
 * `/model <name>` branch used to swallow them and switch the session to a
 * model literally named after the verb, so those handlers never ran.
 */
describe('/model subcommands are not bare model ids', () => {
  test('/model fallbacks reaches its own handler when setModelOverride is wired', async () => {
    const setModelOverride = jest.fn().mockResolvedValue(undefined);
    const gatewayRequest = jest.fn().mockImplementation(async (method: string) => {
      if (method === 'config.get') {
        return { hash: 'h1', config: { agents: { defaults: { model: { fallbacks: [] } } } } };
      }
      if (method === 'models.list') return { models: [{ id: 'a' }, { id: 'b' }] };
      if (method === 'config.patch') return { ok: true, hash: 'h2' };
      throw new Error(`unexpected: ${method}`);
    });
    const result = await executeGatewaySlashCommand('/model fallbacks a,b --confirm', {
      hello: null,
      currentModel: 'gateway-default',
      gatewayRequest,
      runAgentCommand: jest.fn(),
      setModelOverride,
    });
    expect(setModelOverride).not.toHaveBeenCalled();
    expect(gatewayRequest).toHaveBeenCalledWith('config.patch', expect.objectContaining({
      replacePaths: ['agents.defaults.model.fallbacks'],
    }));
    expect(result.title).toBe('/model fallbacks');
    expect(result.text).toContain('Default model fallbacks updated');
  });

  test('/model set-agent reaches its own handler when setModelOverride is wired', async () => {
    const setModelOverride = jest.fn().mockResolvedValue(undefined);
    const gatewayRequest = jest.fn().mockImplementation(async (method: string) => {
      if (method === 'config.get') {
        return { hash: 'h1', config: { agents: { list: [{ id: 'main', model: 'gateway-default' }] } } };
      }
      if (method === 'models.list') return { models: [{ id: 'grok-4' }] };
      if (method === 'config.patch') return { ok: true, hash: 'h2' };
      throw new Error(`unexpected: ${method}`);
    });
    const result = await executeGatewaySlashCommand('/model set-agent main grok-4 --confirm', {
      hello: null,
      currentModel: 'gateway-default',
      gatewayRequest,
      runAgentCommand: jest.fn(),
      setModelOverride,
    });
    expect(setModelOverride).not.toHaveBeenCalled();
    expect(gatewayRequest).toHaveBeenCalledWith('config.patch', expect.objectContaining({ baseHash: 'h1' }));
    expect(result.title).toBe('/model set-agent');
    expect(result.text).toContain('Agent main model updated to grok-4');
  });
});