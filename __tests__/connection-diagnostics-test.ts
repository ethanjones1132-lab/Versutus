import {
  classifyConnectionFailure,
  isTailnetAddress,
} from '@/lib/gateway/connection-diagnostics';
import type { ProbeResult } from '@/lib/gateway/probe';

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
