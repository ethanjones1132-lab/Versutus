import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Platform, StyleSheet } from 'react-native';
import { TerminalFull } from '@/components/tools/terminal-full';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockKeyboard = 0;
const mockShell = {
  mode: 'pty' as 'pty' | 'line', phase: 'live', screen: { lines: [], cursor: { x: 0, y: 0, visible: true }, title: '' },
  lines: [], open: jest.fn(), send: jest.fn(), resize: jest.fn(), history: jest.fn(), end: jest.fn(),
  dismiss: jest.fn(), keysLost: false,
};
jest.mock('@/components/ui/BaseSheet', () => ({ useKeyboardHeight: () => mockKeyboard }));
jest.mock('@/context/shell-provider', () => ({ useShell: () => mockShell }));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => ({ status: 'connected' }) }));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({}) }));
jest.mock('react-native-reanimated', () => ({
  useReducedMotion: () => true, Easing: { bezier: () => (v: number) => v, elastic: () => (v: number) => v },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 34 }) }));
jest.mock('@/lib/haptics', () => ({ haptics: {} }));
jest.mock('@/components/ui', () => ({
  Button: 'Button', Card: 'Card', Chip: 'Chip', ConfirmSheet: 'ConfirmSheet', ErrorCard: 'ErrorCard',
  Icon: 'Icon', Text: 'Text', TextField: 'TextField',
}));
jest.mock('@/components/terminal/full-terminal', () => ({ FullTerminal: 'FullTerminal', initialTerminalSize: () => ({}) }));
jest.mock('@/components/terminal/terminal-output', () => ({ TerminalOutput: 'TerminalOutput' }));
jest.mock('@/components/layout/ComposerKeyboardLift', () => ({ ComposerKeyboardLift: 'ComposerKeyboardLift' }));

const os = Platform.OS;
afterEach(() => { Platform.OS = os; });

function paddingBottom() {
  let view!: ReactTestRenderer;
  act(() => { view = create(createElement(TerminalFull, { from: { x: 0, y: 0, width: 1, height: 1 }, onClose: jest.fn() })); });
  const padded = view.root.findAll((n) => StyleSheet.flatten(n.props.style)?.paddingBottom !== undefined);
  const value = StyleSheet.flatten(padded[0].props.style).paddingBottom;
  // Nothing else may lift the line-mode field a second time.
  expect(view.root.findAllByType('ComposerKeyboardLift' as ElementType)).toHaveLength(0);
  act(() => view.unmount());
  return value;
}

test.each(['pty', 'line'] as const)('the keyboard never covers the %s terminal', (mode) => {
  mockShell.mode = mode;
  mockKeyboard = 0;
  Platform.OS = 'android';
  expect(paddingBottom()).toBe(34);
  mockKeyboard = 300;
  // Android reports the keyboard above the system bar, and the Modal runs under both.
  expect(paddingBottom()).toBe(334);
  Platform.OS = 'ios';
  // iOS measures the keyboard from the bottom edge.
  expect(paddingBottom()).toBe(300);
});

test('lost keys are one strip with OK, not a card with Reconnect', () => {
  mockShell.mode = 'pty';
  mockShell.keysLost = true;
  let view!: ReactTestRenderer;
  act(() => { view = create(createElement(TerminalFull, { from: { x: 0, y: 0, width: 1, height: 1 }, onClose: jest.fn() })); });
  expect(view.root.findAll((n) => n.props.children === 'Some keys didn’t reach the PC. Check the line before you press Enter.').length).toBeGreaterThan(0);
  const ok = view.root.findAll((n) => n.props.accessibilityLabel === 'OK' && typeof n.props.onPress === 'function')[0];
  expect(view.root.findAllByType('ErrorCard' as ElementType)).toHaveLength(0);
  act(() => ok.props.onPress());
  expect(mockShell.dismiss).toHaveBeenCalled();
  act(() => view.unmount());
  mockShell.keysLost = false;
});
