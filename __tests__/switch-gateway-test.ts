import { cancelSwitch, switchGateway } from '@/lib/gateway/switch-gateway';
import type { ProbeResult } from '@/lib/gateway/probe';
import type { GatewayProfile } from '@/lib/gateway/types';

jest.mock('@react-native-async-storage/async-storage', () => ({}));

const pc = (id: string, over: Partial<GatewayProfile> = {}): GatewayProfile => ({
  id,
  name: id,
  url: `http://192.168.1.${id.length}:8760`,
  createdAt: 0,
  ...over,
});
const up: ProbeResult = { ok: true, url: 'x', latencyMs: 1 };
const down: ProbeResult = { ok: false, url: 'x', error: 'no', code: 'timeout' };

test('a PC that does not answer is not switched to', async () => {
  const connect = jest.fn(async () => undefined);
  await expect(
    switchGateway({ target: pc('studio'), previous: pc('desk'), probe: async () => down, connect }),
  ).rejects.toThrow('Check that the PC is awake');
  expect(connect).not.toHaveBeenCalled();
});

test('a PC that refuses this phone is not switched to', async () => {
  const connect = jest.fn(async () => undefined);
  const refused: ProbeResult = { ok: false, url: 'x', error: 'HTTP 401', status: 401, code: 'http-error' };
  await expect(
    switchGateway({ target: pc('studio'), previous: pc('desk'), probe: async () => refused, connect }),
  ).rejects.toThrow('Pair it again');
  expect(connect).not.toHaveBeenCalled();
});

test('one that answers is connected', async () => {
  const connect = jest.fn(async () => undefined);
  await switchGateway({ target: pc('studio'), previous: pc('desk'), probe: async () => up, connect });
  expect(connect.mock.calls).toEqual([[pc('studio')]]);
});

test('another address of the same PC is tried before giving up', async () => {
  const connect = jest.fn(async () => undefined);
  const probe = jest.fn(async (url: string) => (url.includes('10.0.0.9') ? up : down));
  await switchGateway({ target: pc('studio', { alternateIpv4: ['10.0.0.9'] }), previous: null, probe, connect });
  expect(probe).toHaveBeenCalledTimes(2);
  expect(connect).toHaveBeenCalledTimes(1);
});

test('a refused connect goes back to the earlier choice and keeps its reason', async () => {
  const connect = jest.fn(async (gateway: GatewayProfile) => {
    if (gateway.id === 'studio') throw new Error('HTTP 401 Unauthorized');
  });
  await expect(
    switchGateway({ target: pc('studio'), previous: pc('desk'), probe: async () => up, connect }),
  ).rejects.toThrow('401');
  expect(connect.mock.calls.map(([gateway]) => gateway.id)).toEqual(['studio', 'desk']);
});

test('OpenClaw has no health route and is connected straight away', async () => {
  const connect = jest.fn(async () => undefined);
  const probe = jest.fn(async () => down);
  await switchGateway({ target: pc('claw', { kind: 'openclaw' }), previous: null, probe, connect });
  expect(probe).not.toHaveBeenCalled();
  expect(connect).toHaveBeenCalledTimes(1);
});

/** A probe that answers when told to. */
const slow = () => {
  let answer!: (result: ProbeResult) => void;
  const probe = () => new Promise<ProbeResult>((resolve) => (answer = resolve));
  return { probe, answer: (result: ProbeResult) => answer(result) };
};

test.each([up, down])('a cancelled switch does nothing after its probe (ok: $ok)', async (result) => {
  const connect = jest.fn(async () => undefined);
  const held = slow();
  const running = switchGateway({ target: pc('studio'), previous: pc('desk'), probe: held.probe, connect });
  cancelSwitch();
  held.answer(result);
  await expect(running).resolves.toBeUndefined();
  expect(connect).not.toHaveBeenCalled();
});

test('starting another switch cancels the one that runs', async () => {
  const connect = jest.fn(async (_gateway: GatewayProfile) => undefined);
  const held = slow();
  const first = switchGateway({ target: pc('studio'), previous: null, probe: held.probe, connect });
  await switchGateway({ target: pc('den'), previous: null, probe: async () => up, connect });
  held.answer(up);
  await first;
  expect(connect.mock.calls.map(([gateway]) => gateway.id)).toEqual(['den']);
});

/** A connect to studio that is refused when told to. */
const refusedLater = () => {
  let refuse!: () => void;
  const connect = jest.fn((gateway: GatewayProfile) =>
    gateway.id === 'studio'
      ? new Promise<void>((_, reject) => (refuse = () => reject(new Error('HTTP 401'))))
      : Promise.resolve(),
  );
  return { connect, refuse: () => refuse() };
};

test('a switch refused after a newer one started does not go back', async () => {
  const { connect, refuse } = refusedLater();
  const probe = async () => up;
  const first = switchGateway({ target: pc('studio'), previous: pc('desk'), probe, connect });
  await Promise.resolve();
  await Promise.resolve();
  await switchGateway({ target: pc('den'), previous: pc('studio'), probe, connect });
  refuse();
  await expect(first).rejects.toThrow('401');
  expect(connect.mock.calls.map(([gateway]) => gateway.id)).toEqual(['studio', 'den']);
});

test('a switch refused after its sheet closed still goes back', async () => {
  const { connect, refuse } = refusedLater();
  const running = switchGateway({ target: pc('studio'), previous: pc('desk'), probe: async () => up, connect });
  await Promise.resolve();
  await Promise.resolve();
  cancelSwitch();
  refuse();
  await expect(running).rejects.toThrow('401');
  expect(connect.mock.calls.map(([gateway]) => gateway.id)).toEqual(['studio', 'desk']);
});
