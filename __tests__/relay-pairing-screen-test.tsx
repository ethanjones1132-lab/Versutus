/** The pairing screen: what the session says, drawn, and two buttons that hold. */
import { createElement } from 'react';
import { AccessibilityInfo, BackHandler } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import RelayPairingScreen from '@/app/gateway/relay';
import type { PairingState } from '@/lib/relay/pairing-session';

const mockRouter = {
  push: jest.fn(),
  back: jest.fn(),
  replace: jest.fn(),
  dismissAll: jest.fn(),
  canDismiss: () => true,
  canGoBack: () => true,
};
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => mockParams }));
jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/components/ui', () => ({
  Button: 'Button',
  ErrorCard: 'ErrorCard',
  Icon: 'Icon',
  PressableScale: 'PressableScale',
  Screen: 'Screen',
  Text: 'Text',
}));
jest.mock('@/components/gateway/gate-line', () => ({ GateLine: 'GateLine' }));
jest.mock('@/components/tools/top-light', () => ({ TopLight: () => null }));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => ({ gateways: [] }) }));

let mockState: PairingState;
const listeners = new Set<() => void>();
const mockSession = {
  getState: () => mockState,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  cancel: jest.fn(),
  retry: jest.fn(),
};
const mockOpen = jest.fn((..._args: unknown[]) => mockSession);
jest.mock('@/lib/relay/pairing-session', () => ({
  openPairing: (...args: unknown[]) => mockOpen(...args),
  setPairingApi: () => undefined,
}));

const base: PairingState = {
  snapshot: { state: 'connecting', code: null },
  step: 'channel',
  error: null,
  stopped: false,
  unreachable: false,
  saving: false,
  gateway: null,
};
const put = (patch: Partial<PairingState>) =>
  act(async () => {
    mockState = { ...mockState, ...patch };
    for (const listener of [...listeners]) listener();
  });

let renderer: ReactTestRenderer;
let announce: jest.SpyInstance;
let back: (() => unknown) | undefined;
const draw = () => act(async () => void (renderer = create(createElement(RelayPairingScreen))));
const words = () =>
  JSON.stringify(renderer.root.findAllByType('Text' as never).map((node) => node.props.children));
const buttons = () => renderer.root.findAllByType('Button' as never).map((node) => node.props);
const button = (label: string) => buttons().find((props) => props.label === label);
const plates = () =>
  renderer.root.findAll((node) => node.props.accessibilityLabel === 'Pairing code 4 8 2 9 1 5');

beforeEach(() => {
  jest.clearAllMocks();
  listeners.clear();
  mockState = base;
  mockParams = {
    r: 'wss://relay.example',
    k: Buffer.alloc(32, 1).toString('base64url'),
    p: Buffer.alloc(16, 2).toString('base64url'),
  };
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    back = handler as unknown as () => unknown;
    return { remove: () => undefined };
  });
});
afterEach(() => act(async () => renderer.unmount()));

test('six plates, one label, announced once for each code', async () => {
  await draw();
  await put({ snapshot: { state: 'confirm', code: '482915' } });
  expect(words()).toContain('Type this on your PC');
  expect(plates().length).toBeGreaterThan(0);
  await put({ unreachable: false });
  await put({ snapshot: { state: 'confirm', code: '482915' } });
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledWith('Pairing code 4 8 2 9 1 5');
});

test('two taps on Cancel leave once', async () => {
  await draw();
  await act(async () => {
    button('Cancel')!.onPress();
    button('Cancel')!.onPress();
  });
  expect(mockSession.cancel).toHaveBeenCalledTimes(1);
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});

test('the phone’s back button is Cancel, and holds while the PC is being saved', async () => {
  await draw();
  await put({ saving: true, step: 'access' });
  expect(button('Cancel')!.disabled).toBe(true);
  await act(async () => void back!());
  expect(mockRouter.back).not.toHaveBeenCalled();
  await put({ saving: false });
  await act(async () => void back!());
  expect(mockSession.cancel).toHaveBeenCalledTimes(1);
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});

test('an ending says what happened and closes', async () => {
  await draw();
  await put({ snapshot: { state: 'closed', code: null, ended: 'expired' } });
  expect(words()).toContain('That code ran out');
  expect(words()).toContain('Show a new code on the PC and scan it.');
  await act(async () => button('Close')!.onPress());
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});

test('paired: the PC is with you, and Start talking goes to chat once', async () => {
  await draw();
  await put({
    step: 'done',
    snapshot: { state: 'ready', code: null },
    gateway: { id: 'g', name: 'Home PC', hostName: 'ethanspc', url: 'https://x', createdAt: 0 },
  });
  expect(words()).toContain('Ethanspc is with you');
  expect(button('Cancel')).toBeUndefined();
  await act(async () => {
    button('Start talking')!.onPress();
    button('Start talking')!.onPress();
  });
  expect(mockRouter.replace).toHaveBeenCalledTimes(1);
  expect(mockRouter.replace).toHaveBeenCalledWith('/chat');
  expect(mockSession.cancel).not.toHaveBeenCalled();
});

test('an incomplete link says so and still has a way out', async () => {
  mockParams = { r: 'wss://relay.example' };
  await draw();
  expect(mockOpen).not.toHaveBeenCalled();
  await act(async () => button('Close')!.onPress());
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});
