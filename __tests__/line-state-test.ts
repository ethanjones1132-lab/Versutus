import { gatewayRoute, lineView } from '@/lib/gateway/line-state';
import type { RelayState } from '@/lib/relay/connection';
import { relayBaseUrl } from '@/lib/relay/connection';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
  removeItem: jest.fn(async () => undefined),
}));

const RELAY = relayBaseUrl('ab'.repeat(32));
const NOW = 100_000;

type Input = Parameters<typeof lineView>[0];

function view(over: Partial<Input> & { state?: RelayState; ago?: number } = {}) {
  const { state, ago = 0, ...rest } = over;
  return lineView({
    name: 'Studio',
    url: RELAY,
    status: 'connected',
    authRefused: false,
    relay: state ? { state, sinceMs: NOW - ago } : null,
    now: NOW,
    ...rest,
  });
}

describe('the line, over the relay', () => {
  test('connected', () => {
    expect(view({ state: 'ready' })).toEqual({
      route: 'relay', phoneCable: 'lit', pcCable: 'lit', pcLit: true,
      title: 'Studio', body: 'Connected through your relay', tone: 'ok', action: null,
    });
  });

  test('the socket is opening, under 5 s', () => {
    expect(view({ state: 'connecting', status: 'connecting', ago: 4_900 })).toMatchObject({
      phoneCable: 'trying', pcCable: 'off', pcLit: false,
      title: 'Studio', body: 'Reaching the relay', tone: 'busy', action: null,
    });
  });

  test('the socket is not open at 5 s', () => {
    expect(view({ state: 'connecting', status: 'reconnecting', ago: 5_000 })).toMatchObject({
      phoneCable: 'cut', pcCable: 'off', pcLit: false,
      title: 'Can’t reach the relay',
      body: 'Check this phone’s Wi-Fi or mobile data. Versutus keeps trying.',
      tone: 'broken', action: 'retry',
    });
  });

  test('a client the app closed reads as connecting', () => {
    expect(view({ state: 'closed', status: 'connecting', ago: 100 })).toMatchObject({ body: 'Reaching the relay' });
  });

  test('the PC is absent under 3 s', () => {
    expect(view({ state: 'waiting', status: 'reconnecting', ago: 2_900 })).toMatchObject({
      phoneCable: 'lit', pcCable: 'trying', pcLit: false,
      title: 'Studio', body: 'Looking for Studio', tone: 'busy', action: null,
    });
  });

  test('the PC is absent after 3 s', () => {
    expect(view({ state: 'waiting', status: 'reconnecting', ago: 3_000 })).toMatchObject({
      phoneCable: 'lit', pcCable: 'cut', pcLit: false,
      title: 'Studio isn’t answering',
      body: 'Your phone reached the relay, but the PC isn’t there. It may be asleep, or the Gate is stopped.',
      tone: 'broken', action: 'retry',
    });
  });

  test.each(['handshaking', 'confirm'] as const)('securing while %s', (state) => {
    expect(view({ state, status: 'connecting', ago: 9_000 })).toMatchObject({
      phoneCable: 'lit', pcCable: 'trying', title: 'Studio', body: 'Securing the connection', tone: 'busy', action: null,
    });
  });

  test.each(['connecting', 'reconnecting'] as const)('a ready relay with the Gate %s is still securing', (status) => {
    expect(view({ state: 'ready', status })).toMatchObject({ pcCable: 'trying', body: 'Securing the connection', action: null });
  });

  const REFUSED = {
    phoneCable: 'lit', pcCable: 'cut',
    title: 'Studio doesn’t know this phone',
    body: 'It was removed on the PC, or its key changed. Pair it again.',
    tone: 'broken', action: 'pair',
  };

  test('the relay says the PC refused this phone', () => {
    expect(view({ state: 'refused', status: 'disconnected' })).toMatchObject(REFUSED);
  });

  test('the Gate refused the token with the relay ready', () => {
    expect(view({ state: 'ready', status: 'disconnected', authRefused: true })).toMatchObject(REFUSED);
  });

  test('the relay is ready but the Gate gives errors', () => {
    expect(view({ state: 'ready', status: 'disconnected' })).toMatchObject({
      phoneCable: 'lit', pcCable: 'trying',
      title: 'Studio is having trouble',
      body: 'The PC is there, but the Gate isn’t answering properly.',
      tone: 'broken', action: 'retry',
    });
  });

  test('before the relay has said anything it claims nothing broken', () => {
    expect(view({ status: 'connecting' })).toMatchObject({ phoneCable: 'trying', body: 'Reaching the relay' });
    expect(view({ status: 'connected' })).toMatchObject({ phoneCable: 'lit', pcCable: 'lit' });
  });
});

describe('the line, to a direct address', () => {
  test.each([
    ['http://192.168.1.20:8760', 'wifi', 'Connected on your Wi-Fi'],
    ['http://pc.tail1234.ts.net:8760', 'tailscale', 'Connected over Tailscale'],
    ['https://gate.example.com', 'direct', 'Connected directly'],
  ])('%s connected', (url, route, body) => {
    expect(view({ url })).toEqual({
      route, phoneCable: 'lit', pcCable: null, pcLit: true, title: 'Studio', body, tone: 'ok', action: null,
    });
  });

  test('a Tailscale address that is not answering names Tailscale', () => {
    expect(view({ url: 'http://100.101.1.2:8760', status: 'reconnecting' })).toMatchObject({
      phoneCable: 'cut', pcCable: null, pcLit: false,
      title: 'Studio isn’t answering',
      body: 'Check that Tailscale is on, on this phone and the PC.',
      tone: 'broken', action: 'retry',
    });
  });

  test('any other address does not', () => {
    expect(view({ url: 'http://192.168.1.20:8760', status: 'disconnected' })).toMatchObject({
      phoneCable: 'cut', title: 'Studio isn’t answering',
      body: 'Check that the PC is awake, the Gate is running, and this phone is on the same network.',
      action: 'retry',
    });
  });

  test('a first attempt is not yet broken', () => {
    expect(view({ url: 'http://192.168.1.20:8760', status: 'connecting' })).toMatchObject({
      phoneCable: 'trying', tone: 'busy', action: null,
    });
  });

  test('a refused key asks for the new one', () => {
    expect(view({ url: 'http://192.168.1.20:8760', status: 'disconnected', authRefused: true })).toMatchObject({
      phoneCable: 'cut', pcCable: null, title: 'Studio didn’t accept your key', action: 'key',
    });
  });

  test('a caller may say which route a bare name is', () => {
    expect(view({ url: 'http://studio:8760', route: 'tailscale' })).toMatchObject({ body: 'Connected over Tailscale' });
  });
});

describe('gatewayRoute', () => {
  test.each([
    [RELAY, 'relay'],
    ['http://100.64.0.1:8760', 'tailscale'],
    ['http://100.127.255.254', 'tailscale'],
    ['http://[fd7a:115c:a1e0::1]:8760', 'tailscale'],
    ['https://pc.example.ts.net', 'tailscale'],
    ['http://100.128.0.1', 'direct'],
    ['http://10.0.0.4', 'wifi'],
    ['http://172.20.1.1', 'wifi'],
    ['http://192.168.0.9', 'wifi'],
    ['http://169.254.3.3', 'wifi'],
    ['http://[fe80::1]', 'wifi'],
    ['http://[fd00::2]', 'wifi'],
    ['http://studio.local:8760', 'wifi'],
    ['http://studio:8760', 'wifi'],
    ['http://127.0.0.1:8760', 'direct'],
    ['http://localhost:8760', 'direct'],
    ['http://[::1]:8760', 'direct'],
    ['http://8.8.8.8', 'direct'],
    ['http://[2001:db8::1]', 'direct'],
    ['https://gate.example.com', 'direct'],
    ['not a url', 'direct'],
  ])('%s is %s', (url, route) => {
    expect(gatewayRoute(url)).toBe(route);
  });
});

describe('nothing tried yet is not a failure', () => {
  const DIRECT = 'http://192.168.1.5:8760';

  test.each([RELAY, DIRECT])('idle and disconnected: not connected, nothing cut (%s)', (url) => {
    const line = view({ url, status: 'disconnected', phase: 'idle' });
    expect(line).toMatchObject({
      phoneCable: 'off', pcLit: false, title: 'Studio', body: 'Not connected', tone: 'idle', action: 'connect',
    });
    expect(line.pcCable).toBe(url === RELAY ? 'off' : null);
  });

  test.each(['booting', 'searching', 'connecting'] as const)('still looking (%s): reaching, not broken', (phase) => {
    expect(view({ url: DIRECT, status: 'disconnected', phase })).toMatchObject({
      phoneCable: 'trying', tone: 'busy', title: 'Studio', body: 'Looking for Studio', action: null,
    });
    expect(view({ status: 'disconnected', phase })).toMatchObject({ tone: 'busy', body: 'Reaching the relay' });
  });

  test.each(['booting', 'searching', 'connecting'] as const)('the PC is on the relay but not asked yet (%s): not trouble', (phase) => {
    const relay = { state: 'ready' as const, sinceMs: 0 };
    expect(view({ status: 'disconnected', phase, relay })).toMatchObject({ tone: 'busy', body: 'Securing the connection' });
    expect(view({ status: 'disconnected', phase: 'failed', relay })).toMatchObject({ tone: 'broken' });
  });

  test('a failed attempt is still broken', () => {
    expect(view({ url: DIRECT, status: 'disconnected', phase: 'failed' })).toMatchObject({ tone: 'broken' });
  });

  test('a direct address that refused the key asks for the key, not a pairing', () => {
    expect(view({ url: DIRECT, status: 'disconnected', authRefused: true, phase: 'idle' })).toMatchObject({
      title: 'Studio didn’t accept your key', body: 'It may have been changed on the server.',
      tone: 'broken', action: 'key', phoneCable: 'cut',
    });
    expect(view({ authRefused: true, status: 'disconnected', phase: 'idle' })).toMatchObject({
      title: 'Studio doesn’t know this phone', action: 'pair',
    });
  });
});
