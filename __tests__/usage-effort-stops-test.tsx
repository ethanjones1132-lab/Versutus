import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { StyleSheet } from 'react-native';

import { EffortStops } from '@/components/usage/effort-stops';

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/components/ui', () => ({ Text: 'Text' }));

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

function mount(value: string, onChange: jest.Mock) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(EffortStops, { efforts: EFFORTS, value, onChange, color: '#6dccc9' }));
  });
  // The track sits 40 dp in from the screen edge and is 336 wide.
  for (const node of renderer.root.findAll((item) => Boolean(item.instance?.measureInWindow))) {
    node.instance.measureInWindow.mockImplementation((done: (x: number, y: number, w: number, h: number) => void) => done(40, 0, 336, 44));
  }
  const track = renderer.root.findAll((node) => typeof node.type === 'string' && node.props.accessibilityRole === 'adjustable')[0]!;
  return { renderer, track };
}

/** Stop centres sit 18 dp in from each end, 75 apart at this width. */
const touch = (pageX: number) => ({ nativeEvent: { pageX, locationX: 3 } });

describe('the effort row', () => {
  test('follows the finger by where it is on the screen, not by what it touched', () => {
    const onChange = jest.fn();
    const { track } = mount('low', onChange);
    expect(track.props.onStartShouldSetResponderCapture()).toBe(true);
    expect(track.props.onResponderTerminationRequest()).toBe(false);
    act(() => track.props.onResponderGrant(touch(40 + 18 + 150)));
    expect(onChange).toHaveBeenLastCalledWith('high');
    act(() => track.props.onResponderMove(touch(40 + 18 + 300)));
    expect(onChange).toHaveBeenLastCalledWith('max');
    act(() => track.props.onResponderMove(touch(0)));
    expect(onChange).toHaveBeenLastCalledWith('low');
  });

  test('shows only the ends and the chosen name, and nothing is chosen for an empty value', () => {
    const { renderer } = mount('xhigh', jest.fn());
    const said = JSON.stringify(renderer.toJSON());
    expect(said).toContain('Extra high');
    expect(said).toContain('Faster');
    expect(said).toContain('Thinks longer');
    expect(said).not.toContain('Medium');
    const none = mount('', jest.fn()).renderer;
    expect(none.root.findAll((node) => node.props.testID === 'effort-knob')).toHaveLength(0);
  });

  test('draws the passed stops and line in the colour it is given, with a white knob', () => {
    const { renderer } = mount('high', jest.fn());
    const style = (id: string) =>
      renderer.root
        .findAll((node) => typeof node.type === 'string' && node.props.testID === id)
        .map((node) => StyleSheet.flatten(node.props.style) as { backgroundColor?: string });
    expect(style('effort-knob')[0]?.backgroundColor).toBe('#ffffff');
    expect(style('effort-passed').map((s) => s.backgroundColor)).toEqual(['#6dccc9', '#6dccc9']);
  });

  test('a screen reader still steps it up and down', () => {
    const onChange = jest.fn();
    const { track } = mount('high', onChange);
    expect(track.props.accessibilityLabel).toBe('Effort, High');
    act(() => track.props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
    expect(onChange).toHaveBeenLastCalledWith('xhigh');
  });
});
