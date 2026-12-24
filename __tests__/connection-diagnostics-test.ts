import {
  classifyConnectionFailure,
  isTailnetAddress,
} from '@/lib/gateway/connection-diagnostics';
import type { ProbeResult } from '@/lib/gateway/probe';
import type { RelayState } from '@/lib/relay/connection';

jest.mock('@react-native-async-storage/async-storage', () => ({}));

describe('connection failure diagnostics', () => {
  const failed = (url: string, code: 'timeout' | 'connect-failed' | 'unreachable' | 'http-error', status?: number): ProbeResult => ({
    ok: false,
    url,
    error: status ? `HTTP ${status}` : code,
    code,
    ...(status === undefined ? {} : { status }),
  });

  test.each([
    ['tailnet timeout', failed('http://pc.example.ts.net:8760', 'timeout'), 'http://pc.example.ts.net:8760', true, false, 'tailnet-path-offline'],
    ['tailnet connect failure', failed('http://pc.example.ts.net:8760', 'connect-failed'), 'http://pc.example.ts.net:8760', true, false, 'tailnet-path-offline'],
    ['401 refusal', failed('http://pc.example.ts.net:8760', 'http-error', 401), 'http://pc.example.ts.net:8760', true, false, 'gate-refused-device'],
    ['403 refusal', failed('http://pc.example.ts.net:8760', 'http-error', 403), 'http://pc.example.ts.net:8760', true, false, 'gate-refused-device'],
    ['other HTTP error', failed('http://pc.example.ts.net:8760', 'http-error', 502), 'http://pc.example.ts.net:8760', true, false, 'gate-answered-error'],
    ['local timeout', failed('http://192.168.1.25:8760', 'timeout'), 'http://192.168.1.25:8760', true, false, 'gate-not-answering'],
    ['local unreachable', failed('http://192.168.1.25:8760', 'unreachable'), 'http://192.168.1.25:8760', true, false, 'gate-not-answering'],
    ['phone offline', failed('http://192.168.1.25:8760', 'connect-failed'), 'http://192.168.1.25:8760', false, false, 'phone-network-unreachable'],
    ['recent contact', failed('http://pc.example.ts.net:8760', 'timeout'), 'http://pc.example.ts.net:8760', true, true, 'unknown'],
  ] as const)('%s is described by the evidence', (_name, result, url, deviceNetworkUp, recentContact, cause) => {
    expect(classifyConnectionFailure({ result, url, deviceNetworkUp, recentContact }).cause).toBe(cause);
  });

  test('Tailscale hints are limited to tailnet path failures, not Gate refusals', () => {
    const tailnet = classifyConnectionFailure({
      result: failed('http://pc.example.ts.net', 'timeout'),
      url: 'http://pc.example.ts.net',
      deviceNetworkUp: true,
      recentContact: false,
    });
    const refused = classifyConnectionFailure({
      result: failed('http://pc.example.ts.net', 'http-error', 403),
      url: 'http://pc.example.ts.net',
      deviceNetworkUp: true,
      recentContact: false,
    });
    const local = classifyConnectionFailure({
      result: failed('http://192.168.1.2', 'timeout'),
      url: 'http://192.168.1.2',
      deviceNetworkUp: true,
      recentContact: false,
    });
    expect(tailnet.tailscaleHints.length).toBeGreaterThan(0);
    expect(refused.tailscaleHints).toEqual([]);
    expect(local.tailscaleHints).toEqual([]);
  });

  test('recognizes MagicDNS and only the 100.64.0.0/10 IPv4 range', () => {
    expect(isTailnetAddress('http://node.ts.net')).toBe(true);
    expect(isTailnetAddress('http://100.127.255.254')).toBe(true);
    expect(isTailnetAddress('http://100.128.0.1')).toBe(false);
    expect(isTailnetAddress('http://192.168.1.4')).toBe(false);
  });
});

describe('connection failures over the relay', () => {
  const url = 'https://' + 'ab'.repeat(16) + '.relay.versutus.invalid';
  const failed = (status?: number): ProbeResult => ({
    ok: false, url, error: 'Network request failed', code: status ? 'http-error' : 'connect-failed', ...(status ? { status } : {}),
  });
  const classify = (relayState: RelayState | null, status?: number) =>
    classifyConnectionFailure({ result: failed(status), url, relayState, recentContact: false });

  test.each([
    ['connecting', 'relay-unreachable', 'Check this phone’s Wi-Fi or mobile data. Versutus keeps trying.'],
    ['closed', 'relay-unreachable', 'Check this phone’s Wi-Fi or mobile data. Versutus keeps trying.'],
    ['waiting', 'pc-not-on-relay', 'Your phone reached the relay, but the PC isn’t there. It may be asleep, or the Gate is stopped.'],
    ['refused', 'relay-refused', 'It was removed on the PC, or its key changed. Pair it again.'],
    ['ready', 'gate-not-answering', 'The PC is there, but the Gate isn’t answering properly.'],
  ] as const)('relay %s is %s', (state, cause, reason) => {
    expect(classify(state)).toEqual({ cause, reason, tailscaleHints: [] });
  });

  test('an HTTP 401 through the relay is a refusal in the same words', () => {
    expect(classify('ready', 401)).toMatchObject({ cause: 'relay-refused' });
  });

  test('another HTTP error through the relay blames the Gate', () => {
    expect(classify('ready', 502)).toMatchObject({
      cause: 'gate-answered-error', reason: 'The PC is there, but the Gate isn’t answering properly.',
    });
  });

  test('an offline phone is still said first', () => {
    expect(classifyConnectionFailure({ result: failed(), url, relayState: 'connecting', deviceNetworkUp: false, recentContact: false }).cause)
      .toBe('phone-network-unreachable');
  });

  test('a Tailscale IPv6 address is still a Tailscale one', () => {
    expect(isTailnetAddress('http://[fd7a:115c:a1e0::1]:8760')).toBe(true);
    expect(isTailnetAddress('http://[fd00::1]:8760')).toBe(false);
  });
});
