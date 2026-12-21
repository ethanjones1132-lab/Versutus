import { createElement, type ReactNode } from 'react';
import { Text as RNText } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({ textPrimary: '#fff', backgroundInset: '#111', border: '#333', accent: '#88f', accentMuted: '#224' }),
}));
jest.mock('@/components/ui', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Text: ({ children }: { children: ReactNode }) => React.createElement(Native.Text, null, children),
    // The kit field, reduced to the props this view passes.
    TextField: (props: Record<string, unknown>) => React.createElement(Native.View, { ...props, testID: 'terminal-keys' }),
  };
});

// eslint-disable-next-line import/first
import { FullTerminal, keysFromFieldText } from '@/components/terminal/full-terminal';
// eslint-disable-next-line import/first
import { applyFrame, emptyScreen } from '@/lib/terminal/screen';

function render(onKeys: jest.Mock, onResize = jest.fn()) {
  const screen = applyFrame(emptyScreen(20, 3), {
    full: true,
    cols: 20,
    rows: 3,
    cursor: { x: 2, y: 0, visible: true },
    lines: [{ y: 0, runs: [{ t: '$ ' }] }, { y: 1, runs: [{ t: 'red', fg: 1 }, { t: ' ok' }] }],
  });
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(FullTerminal, { screen, connected: true, onKeys, onResize }));
  });
  return renderer;
}

describe('the full terminal view', () => {
  it('draws the screen rows, cursor included', () => {
    const renderer = render(jest.fn());
    const text = renderer.root.findAllByType(RNText).map((node) => (typeof node.props.children === 'string' ? node.props.children : '')).join('|');
    expect(text).toContain('$ ');
    expect(text).toContain('red');
    expect(text).toContain(' ok');
    act(() => renderer.unmount());
  });

  it('sends typed text, Enter, Backspace, key-bar keys and Ctrl chords as terminal bytes', () => {
    const onKeys = jest.fn();
    const renderer = render(onKeys);
    const input = () => renderer.root.findAll((node) => node.props.testID === 'terminal-keys')[0];
    act(() => input().props.onChangeText(' ls'));
    act(() => input().props.onSubmitEditing());
    act(() => input().props.onChangeText(''));
    const key = (label: string) => renderer.root.findAll((node) => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
    act(() => key('Up arrow').props.onPress());
    act(() => key('Escape').props.onPress());
    act(() => key('Control, applies to the next key').props.onPress());
    act(() => input().props.onChangeText(' c'));
    expect(onKeys.mock.calls.map(([data]) => data)).toEqual(['ls', '\r', '\x7f', '\x1b[A', '\x1b', '\x03']);
    act(() => renderer.unmount());
  });

  it('reads typing and Backspace from the field around its placeholder character', () => {
    expect(keysFromFieldText(' ')).toBe('');
    expect(keysFromFieldText(' ls')).toBe('ls');
    expect(keysFromFieldText(' a\nb')).toBe('a\rb');
    expect(keysFromFieldText('')).toBe('\x7f');
  });

  it('reports the size it can show once laid out', () => {
    jest.useFakeTimers();
    const onResize = jest.fn();
    const renderer = render(jest.fn(), onResize);
    const screenArea = renderer.root.findAll((node) => node.props.accessibilityHint === 'Tap to type' && typeof node.props.onLayout === 'function')[0];
    act(() => screenArea.props.onLayout({ nativeEvent: { layout: { width: 376, height: 496, x: 0, y: 0 } } }));
    act(() => { jest.advanceTimersByTime(250); });
    expect(onResize).toHaveBeenCalledWith(50, 30);
    act(() => renderer.unmount());
    jest.useRealTimers();
  });
});
