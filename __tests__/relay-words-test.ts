// Tailscale is named only for a gateway whose own address is a Tailscale one.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

import { humanizeGatewayError } from '@/lib/gateway/error-humanizer';
import { categorizeProbeError } from '@/lib/gateway/probe';
import { inspectGatewayTransport, cleartextRefusalMessage } from '@/lib/gateway/security';
import { savedAddressUnreachableCopy } from '@/lib/gateway/web-origin';
import { handsfreeStartResultCopy } from '@/lib/voice/handsfree-call-copy';
import { VOICE_ENGINE_ROWS } from '@/lib/voice/voice-engine-copy';

const RELAY = 'https://0123456789abcdef0123456789abcdef.relay.versutus.invalid';
const failed = (url: string) => categorizeProbeError({ ok: false, url, error: 'fetch failed', code: 'connect-failed' });

test('a failed probe names Tailscale only for a Tailscale address', () => {
  expect(failed(RELAY)).toBe('Could not reach the gateway host. Check your network.');
  expect(failed('http://192.168.1.5:8760')).toBe('Could not reach the gateway host. Check your network.');
  expect(failed('http://100.82.1.5:8760')).toBe('Could not reach the gateway host. Check network/Tailscale.');
});

test('the saved-address line follows the address that was typed', () => {
  expect(savedAddressUnreachableCopy({ web: false, address: '192.168.1.5' })).toBe(
    'Saved your address, but could not reach the gateway. Make sure it is running and this phone can reach it.',
  );
  expect(savedAddressUnreachableCopy({ web: false, address: 'pc.example.ts.net' })).toContain('Tailscale');
});

test('a probe hint and the saved-address line read as two sentences', () => {
  const hint = categorizeProbeError({ ok: false, url: 'http://192.168.1.5:8760', error: 'x', code: 'connect-failed' });
  const line = savedAddressUnreachableCopy({ web: false, address: '192.168.1.5', hint });
  expect(line).toContain('Check your network. Saved your address');
  // A raw error carries its own trailing space; it must not become two.
  expect(savedAddressUnreachableCopy({ web: false, address: '192.168.1.5', hint: 'Boom. ' })).toContain('Boom. Saved');
});

test('a lookup miss names Tailscale only for a ts.net name', () => {
  const miss = (host: string) =>
    humanizeGatewayError(new Error(`fetch failed: java.net.UnknownHostException: Unable to resolve host "${host}"`)).next;
  expect(miss('pc.example.com')).not.toMatch(/tailscale|tailnet/i);
  expect(miss('pc.example.ts.net')).toContain('Tailscale');
});

test('transport and call words do not send a person to Tailscale', () => {
  const lines = [
    inspectGatewayTransport('http://192.168.1.5:8760').detail,
    inspectGatewayTransport('http://example.com').detail,
    cleartextRefusalMessage('http://example.com'),
    handsfreeStartResultCopy('insecure-media-url'),
    ...VOICE_ENGINE_ROWS.map((row) => row.disclosure),
  ];
  for (const line of lines) expect(line).not.toMatch(/tailscale/i);
});
