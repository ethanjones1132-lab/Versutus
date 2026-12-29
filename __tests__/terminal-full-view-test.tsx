import { createElement, type ReactNode } from 'react';
import { Keyboard, ScrollView, StyleSheet, Text as RNText, Platform } from 'react-native';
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
    TextField: (props: Record<string, unknown>) => {
      React.useImperativeHandle(props.inputRef as React.Ref<unknown>, () => ({ focus: mockFocus, blur: () => {}, isFocused: () => false }));
      return React.createElement(Native.View, { ...props, testID: 'terminal-keys' });
    },
  };
});
const mockFocus = jest.fn();

// eslint-disable-next-line import/first
import { FullTerminal, keysFromFieldText } from '@/components/terminal/full-terminal';
// eslint-disable-next-line import/first
import { applyFrame, emptyScreen } from '@/lib/terminal/screen';

function render(onKeys: jest.Mock, onResize = jest.fn(), loadHistory?: () => Promise<{ t: string }[][]>) {
  const screen = applyFrame(emptyScreen(20, 3), {
    full: true,
    cols: 20,
    rows: 3,
    cursor: { x: 2, y: 0, visible: true },
    lines: [{ y: 0, runs: [{ t: '$ ' }] }, { y: 1, runs: [{ t: 'red', fg: 1 }, { t: ' ok' }] }],
  });
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(FullTerminal, { screen, connected: true, onKeys, onResize, loadHistory }));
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

  it('brings up the keyboard once, when the PC’s screen is live', () => {
    jest.useFakeTimers();
    mockFocus.mockClear();
    const screen = emptyScreen(20, 3);
    const props = { screen, onKeys: jest.fn(), onResize: jest.fn() };
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(createElement(FullTerminal, { ...props, connected: false }));
    });
    const connected = (value: boolean) => {
      act(() => renderer.update(createElement(FullTerminal, { ...props, connected: value })));
      act(() => { jest.advanceTimersByTime(1000); });
    };
    act(() => { jest.advanceTimersByTime(1000); });
    expect(mockFocus).not.toHaveBeenCalled();
    connected(true);
    expect(mockFocus).toHaveBeenCalledTimes(1);
    // Put away by hand, it stays away when the connection drops and returns.
    connected(false);
    connected(true);
    expect(mockFocus).toHaveBeenCalledTimes(1);
    act(() => renderer.unmount());
    jest.useRealTimers();
  });

  it('reads typing and Backspace from the field around its placeholder character', () => {
    expect(keysFromFieldText(' ')).toBe('');
    expect(keysFromFieldText(' ls')).toBe('ls');
    expect(keysFromFieldText(' a\nb')).toBe('a\rb');
    expect(keysFromFieldText('')).toBe('\x7f');
  });

  it('sends each key once when more keys arrive before the field can be reset', () => {
    // On the phone, fast typing reached the PC as "cclclecleaclear": the reset
    // to the placeholder is dropped while keys are still in flight, so the
    // field keeps what was typed and only the change may be sent.
    const onKeys = jest.fn();
    const renderer = render(onKeys);
    const input = () => renderer.root.findAll((node) => node.props.testID === 'terminal-keys')[0];
    for (const text of [' c', ' cl', ' cle', ' cl', ' clear']) act(() => input().props.onChangeText(text));
    expect(onKeys.mock.calls.map(([data]) => data)).toEqual(['c', 'l', 'e', '\x7f', 'ear']);
    act(() => renderer.unmount());
  });

  it('keeps the key bar to the height of its keys, so the screen gets the space', () => {
    const renderer = render(jest.fn());
    const bar = renderer.root.findAllByType(ScrollView).find((node) => node.props.horizontal);
    expect(StyleSheet.flatten(bar?.props.style)?.flexGrow).toBe(0);
    act(() => renderer.unmount());
  });

  it('scrolls earlier output together with the live screen, which fills the box on its own', async () => {
    // Above a screen sized to fill the box, a second list got no height at all,
    // so "earlier" showed nothing.
    const renderer = render(jest.fn(), jest.fn(), async () => [[{ t: 'long ago' }]]);
    const earlier = renderer.root.findAll((node) => node.props.accessibilityLabel === 'Show earlier output' && typeof node.props.onPress === 'function')[0];
    await act(async () => { earlier.props.onPress(); });
    const scroll = renderer.root.findAllByType(ScrollView).find((node) => !node.props.horizontal);
    const text = scroll?.findAllByType(RNText).map((node) => (typeof node.props.children === 'string' ? node.props.children : '')).join('|');
    expect(text).toContain('long ago');
    expect(text).toContain('red');
    act(() => renderer.unmount());
  });

  it('keeps the keyboard up after Enter: the field never gives up focus', () => {
    jest.useFakeTimers();
    const os = Platform.OS;
    Platform.OS = 'android';
    const renderer = render(jest.fn());
    const input = () => renderer.root.findAll((node) => node.props.testID === 'terminal-keys')[0];
    expect(input().props.submitBehavior).toBe('submit');
    // The one that raises the keyboard on opening goes first.
    act(() => { jest.runOnlyPendingTimers(); });
    act(() => input().props.onSubmitEditing());
    // Nothing is queued to take focus back, because it was never lost.
    expect(jest.getTimerCount()).toBe(0);
    act(() => renderer.unmount());
    jest.useRealTimers();
    Platform.OS = os;
  });

  it('brings the keyboard back on a tap after it was put away: Android ignores focus on a focused field', () => {
    const os = Platform.OS;
    Platform.OS = 'android';
    const shown = jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
    const renderer = render(jest.fn());
    const field = renderer.root.findAll((node) => node.props.testID === 'terminal-keys')[0];
    const calls: string[] = [];
    const handle = { isFocused: () => true, blur: () => calls.push('blur'), focus: () => calls.push('focus') };
    field.props.inputRef.current = handle;
    const tap = () => {
      const area = renderer.root.findAll((node) => node.props.accessibilityHint === 'Tap to type' && typeof node.props.onPress === 'function')[0];
      act(() => area.props.onPress());
    };
    tap();
    expect(calls).toEqual(['blur', 'focus']);
    // With the keyboard up a tap must not make it blink.
    calls.length = 0;
    shown.mockReturnValue(true);
    tap();
    expect(calls).toEqual(['focus']);
    act(() => renderer.unmount());
    shown.mockRestore();
    Platform.OS = os;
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
