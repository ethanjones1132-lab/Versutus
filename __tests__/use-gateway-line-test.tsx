import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { useGatewayLine } from '@/hooks/use-gateway-line';
import { useRelayWatch } from '@/hooks/use-relay-watch';
import type { LineView } from '@/lib/gateway/line-state';
import type { RelayState } from '@/lib/relay/connection';

type Snapshot = { state: RelayState; sinceMs: number };

const mockWatchers = new Map<string, Set<(s: Snapshot) => void>>();
const mockGateway = {
  activeGateway: null as null | { name: string; url: string; hostName?: string },
  status: 'connected',
  authRefused: false,
  settings: { tailscaleHost: undefined as string | undefined },
};

jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));
jest.mock('@/lib/relay/registry', () => ({
  ...jest.requireActual('@/lib/relay/registry'),
  watchRelay: (url: string, listener: (s: Snapshot) => void) => {
    const set = mockWatchers.get(url) ?? new Set();
    mockWatchers.set(url, set.add(listener));
    return () => { set.delete(listener); };
  },
}));

const URL_A = `https://${'a'.repeat(32)}.relay.versutus.invalid`;
const URL_B = `https://${'b'.repeat(32)}.relay.versutus.invalid`;

function emit(url: string, state: RelayState, sinceMs = Date.now()) {
  act(() => { for (const listener of [...(mockWatchers.get(url) ?? [])]) listener({ state, sinceMs }); });
}
const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
const watching = (url: string) => mockWatchers.get(url)?.size ?? 0;

let line: LineView | null = null;
function ShowLine() {
  const next = useGatewayLine();
  React.useEffect(() => { line = next; });
  return null;
}

let renderer: TestRenderer.ReactTestRenderer;
const render = (element: React.ReactElement) => act(() => { renderer = TestRenderer.create(element); });

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(10_000);
  mockWatchers.clear();
  line = null;
  mockGateway.activeGateway = { name: 'Studio', url: URL_A };
  mockGateway.status = 'connected';
  mockGateway.authRefused = false;
  mockGateway.settings = { tailscaleHost: undefined };
});
afterEach(() => {
  act(() => renderer.unmount());
  jest.useRealTimers();
});

describe('useGatewayLine', () => {
  test('is null with no gateway chosen', () => {
    mockGateway.activeGateway = null;
    render(<ShowLine />);
    expect(line).toBeNull();
  });

  test('turns on the threshold with one timer, cleared on unmount', () => {
    render(<ShowLine />);
    emit(URL_A, 'ready');
    expect(line?.body).toBe('Connected through your relay');
    expect(jest.getTimerCount()).toBe(0);

    emit(URL_A, 'waiting');
    expect(line?.body).toBe('Looking for Studio');
    expect(jest.getTimerCount()).toBe(1);
    advance(2_999);
    expect(line?.body).toBe('Looking for Studio');
    advance(1);
    expect(line?.title).toBe('Studio isn’t answering');
    expect(jest.getTimerCount()).toBe(0);

    emit(URL_A, 'connecting');
    expect(line?.body).toBe('Reaching the relay');
    advance(5_000);
    expect(line?.title).toBe('Can’t reach the relay');

    emit(URL_A, 'waiting');
    act(() => renderer.unmount());
    expect(jest.getTimerCount()).toBe(0);
    expect(watching(URL_A)).toBe(0);
  });

  test('a new gateway starts clean, without the old one’s relay state', () => {
    render(<ShowLine />);
    emit(URL_A, 'refused');
    expect(line?.action).toBe('pair');
    mockGateway.activeGateway = { name: 'Home PC (relay)', hostName: 'ethanspc', url: URL_B };
    act(() => renderer.update(<ShowLine />));
    expect(line).toMatchObject({ title: 'Ethanspc', action: null });
    expect(watching(URL_A)).toBe(0);
    expect(watching(URL_B)).toBe(1);
  });

  test('a bare name saved as the Tailscale host is Tailscale', () => {
    mockGateway.activeGateway = { name: 'Studio', url: 'http://studio:8760' };
    render(<ShowLine />);
    expect(line?.route).toBe('wifi');
    mockGateway.settings = { tailscaleHost: 'Studio:8760' };
    act(() => renderer.update(<ShowLine />));
    expect(line).toMatchObject({ route: 'tailscale', body: 'Connected over Tailscale' });
  });
});

describe('useRelayWatch', () => {
  const calls: string[] = [];
  const on = { onLost: () => calls.push('lost'), onBack: () => calls.push('back'), onRefused: () => calls.push('refused') };
  function Watch({ url }: { url?: string }) {
    useRelayWatch(url, on);
    return null;
  }
  beforeEach(() => { calls.length = 0; });

  test('a flap under 3 s changes nothing', () => {
    render(<Watch url={URL_A} />);
    emit(URL_A, 'ready');
    emit(URL_A, 'connecting');
    advance(2_999);
    emit(URL_A, 'waiting');
    emit(URL_A, 'ready');
    advance(10_000);
    expect(calls).toEqual([]);
  });

  test('3 s away is lost once, and ready again is back once', () => {
    render(<Watch url={URL_A} />);
    emit(URL_A, 'ready');
    emit(URL_A, 'connecting');
    advance(2_000);
    emit(URL_A, 'waiting');
    emit(URL_A, 'handshaking');
    advance(1_000);
    expect(calls).toEqual(['lost']);
    emit(URL_A, 'connecting');
    advance(10_000);
    emit(URL_A, 'ready');
    emit(URL_A, 'ready');
    expect(calls).toEqual(['lost', 'back']);
  });

  test('refused is said at once, and accepted again is back', () => {
    render(<Watch url={URL_A} />);
    emit(URL_A, 'waiting');
    emit(URL_A, 'refused');
    advance(10_000);
    expect(calls).toEqual(['refused']);
    emit(URL_A, 'ready');
    expect(calls).toEqual(['refused', 'back']);
  });

  test('follows the gateway and leaves nothing behind', () => {
    render(<Watch url={URL_A} />);
    emit(URL_A, 'waiting');
    act(() => renderer.update(<Watch url={URL_B} />));
    advance(10_000);
    expect(calls).toEqual([]);
    expect([watching(URL_A), watching(URL_B)]).toEqual([0, 1]);
    emit(URL_B, 'waiting');
    act(() => renderer.update(<Watch />));
    advance(10_000);
    expect(calls).toEqual([]);
    expect(watching(URL_B)).toBe(0);
  });

  test('a client the app closed is not an outage', () => {
    render(<Watch url={URL_A} />);
    emit(URL_A, 'ready');
    emit(URL_A, 'closed');
    advance(10_000);
    expect(calls).toEqual([]);
  });
});
