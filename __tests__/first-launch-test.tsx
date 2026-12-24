/** First launch: the camera steps, and the address form behind them. */
import { createElement } from 'react';
import { BackHandler, Linking, Platform } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { OnboardingScreen } from '@/components/onboarding/onboarding-screen';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => false) };
let mockFocused = true;
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useIsFocused: () => mockFocused }));
const mockCopy = jest.fn(async (_value: string) => true);
jest.mock('expo-clipboard', () => ({ setStringAsync: (value: string) => mockCopy(value) }));
const mockCamera = jest.fn(async () => true);
jest.mock('@/lib/onboarding/open-camera', () => ({ openCamera: () => mockCamera() }));
jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/components/ui', () => ({ Icon: 'Icon', PressableScale: 'PressableScale', Screen: 'Screen', Text: 'Text' }));
jest.mock('@/components/gateway/gate-line', () => ({ GateLine: 'GateLine' }));
jest.mock('@/components/tools/top-light', () => ({ TopLight: () => null }));
jest.mock('@/components/onboarding/address-form', () => ({ AddressForm: 'AddressForm' }));
const mockGateway = {
  connectionPhase: 'idle',
  settings: {} as { tailscaleHost?: string; lastSuccessfulUrl?: string },
  gateways: [] as unknown[],
};
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));

const os = Platform.OS;
let renderer: ReactTestRenderer;
const draw = () => act(async () => void (renderer = create(createElement(OnboardingScreen))));
const again = () => act(async () => renderer.update(createElement(OnboardingScreen)));
const words = () =>
  JSON.stringify(
    renderer.root.findAllByType('Text' as never).map((node: ReactTestInstance) => node.props.children),
  );
const labelled = (label: string) => renderer.root.findAll((node) => node.props.accessibilityLabel === label)[0];
const press = (label: string) => act(async () => labelled(label).props.onPress());
const forms = () => renderer.root.findAllByType('AddressForm' as never);

beforeEach(() => {
  jest.clearAllMocks();
  mockRouter.canGoBack.mockReturnValue(false);
  mockGateway.connectionPhase = 'idle';
  mockGateway.settings = {};
  mockGateway.gateways = [];
  mockFocused = true;
  Platform.OS = 'android';
});
afterEach(async () => {
  Platform.OS = os;
  await act(async () => renderer.unmount());
});

test('the line is dark and the three steps are there', async () => {
  await draw();
  expect(renderer.root.findByType('GateLine' as never).props.view).toEqual({
    phoneCable: 'off',
    pcCable: 'off',
    pcLit: false,
  });
  for (const line of [
    'Bring your PC with you',
    'Start the Gate on your PC',
    'Already running? Go to step 2.',
    'Open this page on the PC',
    'localhost:8760/pair',
    'Scan the code it shows',
    'Your camera opens Versutus again.',
  ]) {
    expect(words()).toContain(line);
  }
  expect(forms()).toHaveLength(0);
  expect(labelled('Close')).toBeUndefined();
});

test('step 1 opens to the start command and the guide; step 2 copies the page', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await draw();
  expect(labelled('Copy the start command')).toBeUndefined();
  await press('Start the Gate on your PC');
  await press('Copy the start command');
  expect(mockCopy).toHaveBeenLastCalledWith('node gate/cli.mjs start');
  await press('Open the Gate setup guide');
  expect(openURL).toHaveBeenCalledWith('https://github.com/ethanjones1132-lab/Versutus#versutus-gate');
  await press('Copy the page address');
  expect(mockCopy).toHaveBeenLastCalledWith('http://localhost:8760/pair');
  openURL.mockRestore();
});

test('two taps open the camera once; a refusal says to open it by hand', async () => {
  let answer!: (value: boolean) => void;
  mockCamera.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  await draw();
  await act(async () => {
    void labelled('Open the camera').props.onPress();
    void labelled('Open the camera').props.onPress();
  });
  expect(mockCamera).toHaveBeenCalledTimes(1);
  await act(async () => answer(false));
  expect(words()).toContain('Open your camera and point it at the code');
  expect(labelled('Open the camera')).toBeUndefined();
});

test('where the camera cannot be opened, the words stand in its place', async () => {
  Platform.OS = 'ios';
  await draw();
  expect(words()).toContain('Open your camera and point it at the code');
  expect(labelled('Open the camera')).toBeUndefined();
});

test('the address form opens in place and closes back, keeping what it holds', async () => {
  await draw();
  await press('Use an address instead');
  expect(forms()).toHaveLength(1);
  expect(labelled('Open the camera')).toBeUndefined();
  await act(async () => forms()[0].props.onBack());
  expect(labelled('Open the camera')).toBeDefined();
  // Still mounted, out of sight: typed text and a pending approval are not lost.
  expect(forms()).toHaveLength(1);
});

test('a clean install whose search finds nothing stays on the camera steps', async () => {
  mockGateway.connectionPhase = 'failed';
  await draw();
  expect(forms()).toHaveLength(0);
});

test('the phone’s back button is left to a screen opened on top of the form', async () => {
  const add = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  await draw();
  await press('Use an address instead');
  expect(add).toHaveBeenCalledTimes(1);
  mockFocused = false;
  add.mockClear();
  await again();
  expect(add).not.toHaveBeenCalled();
  add.mockRestore();
});

test.each(['failed', 'pairing'])('a launch that is %s opens the form by itself and stays', async (phase) => {
  mockGateway.connectionPhase = phase;
  mockGateway.settings = { tailscaleHost: 'pc.tailnet.ts.net' };
  await draw();
  expect(forms()).toHaveLength(1);
  mockGateway.connectionPhase = 'searching';
  await again();
  expect(forms()).toHaveLength(1);
  expect(labelled('Open the camera')).toBeUndefined();
});

test('a browser gets the address form first', async () => {
  Platform.OS = 'web';
  await draw();
  expect(forms()).toHaveLength(1);
});

test('someone who came from inside the app has a way back', async () => {
  mockRouter.canGoBack.mockReturnValue(true);
  await draw();
  await press('Close');
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});
