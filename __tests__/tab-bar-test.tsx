import { createElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { TabBar } from '@/components/nav/tab-bar';
import { FORM_GEOMETRY } from '@/lib/avatar/forms';
import { TAB_BAR_HEIGHT, TAB_LIGHT, activityBadge, tabBarVisible } from '@/lib/nav/tab-bar';

const mockNavigate = jest.fn();
let mockFocused = true;
const mockFocusListeners = new Set<() => void>();
jest.mock('expo-router', () => ({
  useRouter: () => ({ navigate: mockNavigate }),
  // Focus is a subscription, as the navigator's is.
  useIsFocused: () =>
    require('react').useSyncExternalStore(
      (listener: () => void) => {
        mockFocusListeners.add(listener);
        return () => mockFocusListeners.delete(listener);
      },
      () => mockFocused,
    ),
}));
const mockTiming = jest.fn((to: number, _config?: unknown) => to);
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'Animated.View' },
  Easing: { bezier: () => () => 0 },
  useAnimatedStyle: (style: () => unknown) => style(),
  useReducedMotion: () => false,
  useSharedValue: (value: number) => require('react').useRef({ value }).current,
  withTiming: (to: number, config: unknown) => mockTiming(to, config),
}));
jest.mock('@/components/ui', () => ({ PressableScale: 'PressableScale', Text: 'Text' }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/lib/haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({ background: '#0A0A0B', textPrimary: '#F5F7FA', textTertiary: '#8A8F98', statusConnecting: '#D6B76A' }),
}));
const mockGateway: Record<string, unknown> = {};
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));
const mockRoster = { bots: [{ id: 'writer', displayName: 'Writer', routable: true }] };
jest.mock('@/context/bot-roster-provider', () => ({ useBotRoster: () => mockRoster }));
jest.mock('@/lib/gateway/bot-home-store', () => ({ useBotHome: () => ({ pins: [] }) }));

let renderer: ReactTestRenderer | undefined;
function show(props: Parameters<typeof TabBar>[0]) {
  act(() => {
    const element = createElement(TabBar, props);
    if (renderer) renderer.update(element);
    else renderer = create(element);
  });
  return renderer!.root;
}
const tabs = (root: ReactTestInstance) =>
  root.findAll((node) => (node.type as unknown) === 'PressableScale' && node.props.accessibilityRole === 'tab');

beforeEach(() => {
  jest.clearAllMocks();
  mockFocused = true;
  Object.assign(mockGateway, { activeGateway: { id: 'g1' }, pendingQuestions: [], pendingApprovals: [] });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

test('hidden with the keyboard up, or on a very short screen', () => {
  expect(tabBarVisible({ keyboardOpen: false, windowHeight: 800 })).toBe(true);
  expect(tabBarVisible({ keyboardOpen: true, windowHeight: 800 })).toBe(false);
  expect(tabBarVisible({ keyboardOpen: false, windowHeight: 480 })).toBe(false);
});

test('four tabs, one selected, each with a role and a 44 dp target', () => {
  const all = tabs(show({ active: 'bots' }));
  expect(all.map((tab) => tab.props.accessibilityLabel)).toEqual(['Chat', 'Bots', 'Activity', 'Tools']);
  expect(all.filter((tab) => tab.props.accessibilityState.selected).map((tab) => tab.props.accessibilityLabel)).toEqual(['Bots']);
  expect(TAB_BAR_HEIGHT).toBe(70);
  for (const tab of all) expect(tab.props.style.minHeight).toBeGreaterThanOrEqual(44);
});

test('Activity says how many are waiting, and shows its dot only then', () => {
  expect(activityBadge({ questions: 1, approvals: 2 })).toBe('3 waiting on you');
  expect(activityBadge({ questions: 0, approvals: 0 })).toBeUndefined();
  expect(show({ active: 'chat' }).findAllByProps({ testID: 'tab-waiting' })).toHaveLength(0);
  mockGateway.pendingQuestions = [{}];
  const root = show({ active: 'chat' });
  expect(root.findAllByProps({ testID: 'tab-waiting' }).length).toBeGreaterThan(0);
  expect(tabs(root)[2].props.accessibilityValue).toEqual({ text: '1 waiting on you' });
});

test('a tab goes to its screen; the tab you are in calls back instead', () => {
  const onReselect = jest.fn();
  const all = tabs(show({ active: 'chat', onReselect }));
  act(() => all[1].props.onPress());
  act(() => all[3].props.onPress());
  expect(mockNavigate.mock.calls).toEqual([['/bots'], ['/terminal']]);
  act(() => all[0].props.onPress());
  expect(onReselect).toHaveBeenCalledTimes(1);
  expect(mockNavigate).toHaveBeenCalledTimes(2);
});

test('the Chat icon is the shape of the Bot in front', () => {
  const root = show({ active: 'chat' });
  const bodies = Object.values(FORM_GEOMETRY).map((form) => form.body);
  const drawn = root.findAll((node) => bodies.includes(node.props.d));
  expect(drawn.length).toBeGreaterThan(0);
});

test('the light travels from the tab you left', () => {
  mockFocused = false;
  show({ active: 'chat' });
  mockTiming.mockClear();
  act(() => {
    mockFocused = true;
    mockFocusListeners.forEach((listener) => listener());
  });
  expect(mockTiming).toHaveBeenCalledWith(0, expect.objectContaining({ duration: 500 }));
  act(() => renderer?.unmount());
  renderer = undefined;
  mockTiming.mockClear();
  show({ active: 'activity' });
  expect(mockTiming).toHaveBeenCalledWith(2, expect.objectContaining({ duration: 500 }));
});

test('the light sits behind the tab and stays inside the bar', () => {
  // The middle of the icon and its name, not the bar's foot.
  expect(TAB_LIGHT.centre).toBeGreaterThan(20);
  expect(TAB_LIGHT.centre).toBeLessThan(TAB_BAR_HEIGHT / 2 + 1);
  // Not cut flat where the bar begins.
  expect(TAB_LIGHT.centre - TAB_LIGHT.reach).toBeGreaterThanOrEqual(0);
  // Nothing falls on the phone's own buttons below.
  expect(TAB_LIGHT.centre + TAB_LIGHT.reach).toBeLessThanOrEqual(TAB_BAR_HEIGHT);
});

test('the light is round and fits the bar: Android draws it with one radius', () => {
  const light = show({ active: 'activity' }).findAll((node) => String(node.props.id ?? '').startsWith('beam'))[0];
  expect(light.props.rx).toBe(light.props.ry);
  expect(light.props.cy - light.props.rx).toBeGreaterThanOrEqual(0);
});
