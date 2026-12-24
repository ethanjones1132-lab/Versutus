import React from 'react';
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { GateLine, type GateLineProps } from '@/components/gateway/gate-line';

const mockEnvironment = { reducedMotion: false, focused: true, foreground: true };

jest.mock('react-native-reanimated', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => 'bezier', elastic: () => 'elastic', linear: 'linear', quad: 'quad', out: (value: unknown) => value, inOut: (value: unknown) => value },
    cancelAnimation: jest.fn(),
    interpolate: (_value: number, _input: number[], output: number[]) => output[0],
    useAnimatedStyle: (style: () => object) => style(),
    useReducedMotion: () => mockEnvironment.reducedMotion,
    useSharedValue: (initial: number) => {
      const [shared] = react.useState(() => {
        let value = initial;
        return { get: () => value, set: (next: number) => { value = next; } };
      });
      return shared;
    },
    withDelay: jest.fn((_delay: number, animation: unknown) => animation),
    withRepeat: jest.fn((animation: unknown) => animation),
    withSequence: jest.fn((first: unknown) => first),
    withTiming: jest.fn((to: unknown) => to),
  };
});
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Circle: 'Circle',
  Defs: 'Defs',
  Ellipse: 'Ellipse',
  G: 'G',
  LinearGradient: 'LinearGradient',
  Path: 'Path',
  RadialGradient: 'RadialGradient',
  Rect: 'Rect',
  Stop: 'Stop',
}));
jest.mock('expo-router', () => ({ useIsFocused: () => mockEnvironment.focused }));
jest.mock('@/hooks/use-app-foreground', () => ({ useAppForeground: () => mockEnvironment.foreground }));

const reanimated = jest.requireMock('react-native-reanimated') as {
  withTiming: jest.Mock;
  withRepeat: jest.Mock;
  withDelay: jest.Mock;
};

const LIT: GateLineProps['view'] = { phoneCable: 'lit', pcCable: 'lit', pcLit: true };

let tree: ReactTestRenderer | null = null;

function mount(props: Partial<GateLineProps> = {}) {
  act(() => {
    tree = create(<GateLine view={LIT} pcName="Ethanspc" {...props} />);
  });
  return tree!;
}

function change(props: Partial<GateLineProps>) {
  act(() => tree!.update(<GateLine view={LIT} pcName="Ethanspc" {...props} />));
}

const host = (testID: string) =>
  tree!.root.findAll((node) => typeof node.type === 'string' && node.props.testID === testID);
const paths = () => tree!.root.findAll((node) => String(node.type) === 'Path').map((node) => String(node.props.d));
const text = () =>
  tree!.root
    .findAll((node) => String(node.type) === 'Text')
    .map((node) => node.props.children);
const durations = () => reanimated.withTiming.mock.calls.map(([, config]) => config?.duration);
const label = () => host('gate-line')[0].props.accessibilityLabel;

beforeEach(() => {
  Object.assign(mockEnvironment, { reducedMotion: false, focused: true, foreground: true });
  jest.clearAllMocks();
});

afterEach(() => {
  act(() => tree?.unmount());
  tree = null;
});

describe('GateLine picture', () => {
  it('is one image with one label and hides what is inside it', () => {
    mount({ view: { phoneCable: 'lit', pcCable: 'cut', pcLit: false } });
    const images = tree!.root.findAll((node) => typeof node.type === 'string' && node.props.accessibilityRole === 'image');
    expect(images).toHaveLength(1);
    expect(images[0].props.accessible).toBe(true);
    expect(label()).toBe('This phone to relay: connected. Relay to Ethanspc: not connected.');
    expect(host('gate-line-art')[0].props).toMatchObject({
      'aria-hidden': true,
      importantForAccessibility: 'no-hide-descendants',
    });
  });

  it('says connecting and names a direct route’s one cable', () => {
    mount({ view: { phoneCable: 'trying', pcCable: null, pcLit: false } });
    expect(label()).toBe('This phone to Ethanspc: connecting.');
  });

  it('names three objects through the relay and two without it, as real text', () => {
    mount();
    expect(text()).toEqual(['This phone', 'Relay', 'Ethanspc']);
    change({ view: { phoneCable: 'lit', pcCable: null, pcLit: true } });
    expect(text()).toEqual(['This phone', 'Ethanspc']);
    expect(paths()).toContain('M87 88C130 146 206 146 247 82');
    expect(paths()).not.toContain('M87 88C104 130 142 130 158 92');
  });

  it('draws the broken ends where the line failed', () => {
    mount({ view: { phoneCable: 'lit', pcCable: 'cut', pcLit: false } });
    expect(paths()).toContain('M192 92C199 119 208 131 217 136');
    change({ view: { phoneCable: 'cut', pcCable: 'off', pcLit: false } });
    expect(paths()).toContain('M87 88C92 112 101 126 110 131');
    change({ view: { phoneCable: 'cut', pcCable: null, pcLit: false } });
    expect(paths()).toContain('M87 88C104 116 122 127 140 131');
  });

  it('gives two drawings on one page their own gradients', () => {
    act(() => {
      tree = create(
        <>
          <GateLine view={LIT} pcName="One" />
          <GateLine view={LIT} pcName="Two" />
        </>,
      );
    });
    const ids = tree!.root
      .findAll((node) => /^(Linear|Radial)Gradient$/.test(String(node.type)))
      .map((node) => node.props.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('never grows past 350 and draws the card at 0.8', () => {
    mount();
    expect(StyleSheet.flatten(host('gate-line')[0].props.style)).toMatchObject({ width: '100%', maxWidth: 350 });
    change({ size: 'card' });
    expect(StyleSheet.flatten(host('gate-line')[0].props.style)).toMatchObject({ maxWidth: 280 });
  });
});

describe('GateLine motion', () => {
  it('passes a light in 1.6 s with 4 s of rest once every cable is lit', () => {
    mount();
    expect(host('gate-line-light')).toHaveLength(1);
    expect(durations()).toContain(1600);
    expect(reanimated.withDelay).toHaveBeenCalledWith(4000, expect.anything());
  });

  it('passes a light along a direct route’s one cable', () => {
    mount({ view: { phoneCable: 'lit', pcCable: null, pcLit: true } });
    expect(host('gate-line-light')).toHaveLength(1);
  });

  it.each([
    ['a cable is not lit', { view: { phoneCable: 'lit', pcCable: 'cut', pcLit: false } }, {}],
    ['moving is false', { moving: false }, {}],
    ['the screen is not focused', {}, { focused: false }],
    ['the app is in the background', {}, { foreground: false }],
    ['motion is reduced', {}, { reducedMotion: true }],
  ] as const)('runs nothing when %s', (_name, props, environment) => {
    Object.assign(mockEnvironment, environment);
    mount(props as Partial<GateLineProps>);
    expect(host('gate-line-light')).toHaveLength(0);
    expect(reanimated.withRepeat).not.toHaveBeenCalled();
  });

  it('pulses only the trying cable’s dashes, 900 ms each way', () => {
    mount({ view: { phoneCable: 'lit', pcCable: 'trying', pcLit: false } });
    expect(host('gate-line-dashes')).toHaveLength(1);
    expect(durations()).toEqual([900]);
    expect(reanimated.withRepeat).toHaveBeenCalledWith(expect.anything(), -1, true);
  });

  it.each([
    ['moving is false', { moving: false }, {}],
    ['motion is reduced', {}, { reducedMotion: true }],
    ['the screen is not focused', {}, { focused: false }],
  ] as const)('holds the dashes still when %s', (_name, props, environment) => {
    Object.assign(mockEnvironment, environment);
    mount({ view: { phoneCable: 'trying', pcCable: 'off', pcLit: false }, ...props });
    expect(host('gate-line-dashes')).toHaveLength(1);
    expect(reanimated.withRepeat).not.toHaveBeenCalled();
  });

  it('does not fade what is there on arrival', () => {
    mount({ moving: false });
    expect(reanimated.withTiming).not.toHaveBeenCalled();
  });

  it('fades a cable in over 250 ms when it lights and 200 ms when it is cut', () => {
    mount({ view: { phoneCable: 'lit', pcCable: 'trying', pcLit: false }, moving: false });
    change({ moving: false });
    expect(durations()).toEqual([250]);
    change({ view: { phoneCable: 'lit', pcCable: 'cut', pcLit: false }, moving: false });
    expect(durations()).toEqual([250, 200]);
  });

  it('swaps at once under reduced motion', () => {
    mockEnvironment.reducedMotion = true;
    mount({ view: { phoneCable: 'lit', pcCable: 'trying', pcLit: false } });
    change({});
    change({ view: { phoneCable: 'lit', pcCable: 'cut', pcLit: false } });
    expect(reanimated.withTiming).not.toHaveBeenCalled();
  });
});
