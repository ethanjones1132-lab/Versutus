/**
 * VS-135: the Home roster's backend chips resolve after the roster has already
 * painted (a Bot from a second runtime arrives with a later read). The strip
 * the chips occupy is therefore reserved from the first paint, so the chips
 * fill their own box instead of pushing every row down — a tap made while they
 * were pending lands on the Bot the operator aimed at.
 *
 * If the reservation is removed (or made conditional on the chips existing),
 * the "pending" render below has no strip and these tests fail.
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/components/bots/default-bot-card', () => ({ DefaultBotCard: 'DefaultBotCard' }));
jest.mock('react-native-reanimated', () => {
  const { View, Text, ScrollView, Pressable } = require('react-native');
  const createAnimatedComponent = (component: unknown) => component;
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(function () {}, {
      get: (_t, key) => (key === 'then' ? undefined : proxy),
      apply: () => proxy,
    });
    return proxy;
  };
  return {
    __esModule: true,
    default: { View, Text, ScrollView, Pressable, createAnimatedComponent },
    Easing: { bezier: () => (v: number) => v, elastic: () => (v: number) => v, out: (fn: (v: number) => number) => fn, inOut: (fn: (v: number) => number) => fn, cubic: (v: number) => v, ease: (v: number) => v },
    useSharedValue: (value: unknown) => ({ value, get: () => value, set: () => undefined }),
    useAnimatedStyle: () => ({}),
    withTiming: (value: unknown, _c?: unknown, cb?: (finished: boolean) => void) => {
      if (typeof cb === 'function') cb(true);
      return value;
    },
    withSpring: (value: unknown) => value,
    withRepeat: (value: unknown) => value,
    runOnJS: (fn: unknown) => fn,
    createAnimatedComponent,
    View,
    Text,
    ScrollView,
    FadeIn: { duration: chain, easing: chain, delay: chain },
    FadeOut: { duration: chain, easing: chain, delay: chain },
    FadeInDown: { duration: chain, easing: chain, delay: chain },
    Keyframe: class {
      duration() {
        return this;
      }
      easing() {
        return this;
      }
    },
  };
});

import { createElement } from 'react';
import { FlatList, ScrollView, StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BotsPage } from '@/components/bots/bots-page';
import type { BotsPageProps } from '@/components/bots/bots-page';
import { BACKEND_FILTER_SLOT_HEIGHT } from '@/components/ui/backend-filter-row';
import type { PublicBot } from '@/lib/gateway/bots';
import * as rosterFilter from '@/lib/gateway/roster-filter';

jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({ accent: '#000', accentMuted: '#000', backgroundElevated: '#000', border: '#000', stageGlass: '#000', specular: '#000' }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar', GroupAvatar: 'GroupAvatar' }));
jest.mock('@/components/connection-badge', () => ({ PulsingDot: 'PulsingDot', statusColor: () => '#000' }));
jest.mock('@/components/ui', () => ({
  Button: 'Button', Chip: 'Chip', EmptyState: 'EmptyState', Icon: 'Icon', PressableScale: 'PressableScale',
  Skeleton: 'Skeleton', Text: 'Text', TextField: 'TextField',
}));
jest.mock('@/lib/haptics', () => ({ haptics: { selection: jest.fn() } }));

const hermes: PublicBot = { id: 'hermes-bot', displayName: 'Hermes Scout', routable: true, runtime: 'hermes', backendId: 'hermes' };
const openCode: PublicBot = { id: 'opencode-bot', displayName: 'OpenCode Builder', routable: true, runtime: 'opencode', backendId: 'opencode' };

/** One runtime on first paint: no chip row has resolved, so none is drawn. */
const PENDING_ROWS: BotsPageProps['rows'] = [{ kind: 'configurable' }, { kind: 'bot', bot: hermes }];
/** The second runtime arrives: the chip row is now drawn. */
const RESOLVED_ROWS: BotsPageProps['rows'] = [
  { kind: 'configurable' },
  { kind: 'bot', bot: hermes },
  { kind: 'bot', bot: openCode },
];

function baseProps(patch: Partial<BotsPageProps> = {}): BotsPageProps {
  return {
    rows: PENDING_ROWS,
    connected: true,
    gatewayName: 'Studio',
    onSelectConfigurable: jest.fn(),
    onSelectBot: jest.fn(),
    ...patch,
  };
}

async function mount(props: BotsPageProps) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(createElement(BotsPage, props)); });
  return renderer;
}

const SLOT = 'roster-backend-filter-slot';

/** The reserved strip, wherever it sits in the header. */
function filterSlot(renderer: ReactTestRenderer) {
  return renderer.root.findByProps({ testID: SLOT });
}

function slotStyle(renderer: ReactTestRenderer): { minHeight?: number } {
  return StyleSheet.flatten(filterSlot(renderer).props.style) as { minHeight?: number };
}

function textValues(renderer: ReactTestRenderer): string[] {
  return renderer.root.findAllByType('Text' as never).map((node) => {
    const value = node.props.children;
    return typeof value === 'string' ? value : '';
  });
}

describe('BotsPage backend chip reservation (VS-135)', () => {
  test('the chip strip is reserved while no backend chip has resolved', async () => {
    const renderer = await mount(baseProps());
    // Nothing to press yet — but the space it will need is already held.
    expect(filterSlot(renderer).findAllByType('Chip' as never)).toHaveLength(0);
    expect(slotStyle(renderer).minHeight).toBe(BACKEND_FILTER_SLOT_HEIGHT);
    expect(BACKEND_FILTER_SLOT_HEIGHT).toBeGreaterThan(0);
    await act(async () => renderer.unmount());
  });

  test('more chips than fit run off the side, never onto a second line', async () => {
    const renderer = await mount(baseProps({ rows: RESOLVED_ROWS }));
    const line = filterSlot(renderer).findByType(ScrollView);
    expect(line.props.horizontal).toBe(true);
    expect(line.findAllByType('Chip' as never)).toHaveLength(3);
    expect(StyleSheet.flatten(line.props.contentContainerStyle).flexWrap).not.toBe('wrap');
    await act(async () => renderer.unmount());
  });

  test('a chip that resolves later fills the same box: no row moves', async () => {
    const renderer = await mount(baseProps());
    const pendingHeight = slotStyle(renderer).minHeight;
    const pendingRows = textValues(renderer);

    await act(async () => {
      renderer.update(createElement(BotsPage, baseProps({ rows: RESOLVED_ROWS })));
    });

    // The chips arrived, inside the strip that was waiting for them…
    expect(filterSlot(renderer).findAllByType('Chip' as never).map((chip) => chip.props.label)).toEqual([
      'All',
      'Hermes',
      'OpenCode',
    ]);
    // …and that strip's height is unchanged, so the header's height — and
    // therefore every roster row's offset below it — is unchanged too.
    expect(slotStyle(renderer).minHeight).toBe(pendingHeight);
    expect(slotStyle(renderer).minHeight).toBe(BACKEND_FILTER_SLOT_HEIGHT);
    // One reservation, however many nodes carry the testID (composite + host).
    expect(renderer.root.findAllByProps({ testID: SLOT }).length).toBeGreaterThan(0);

    // The row the operator was reaching for is still drawn, still in place.
    expect(textValues(renderer)).toEqual(expect.arrayContaining(pendingRows));
    await act(async () => renderer.unmount());
  });
});

describe('BotsPage strip after a full read', () => {
  const slots = (renderer: ReactTestRenderer) => renderer.root.findAllByProps({ testID: SLOT }).length;
  const list = (renderer: ReactTestRenderer) => renderer.root.findByType(FlatList);
  const scrolledTo = (renderer: ReactTestRenderer, y: number) =>
    act(async () => list(renderer).props.onScroll({ nativeEvent: { contentOffset: { y } } }));
  const update = (renderer: ReactTestRenderer, patch: Partial<BotsPageProps>) =>
    act(async () => renderer.update(createElement(BotsPage, baseProps(patch))));

  test('goes once one runtime is all there is, and is held again for another Gate', async () => {
    const renderer = await mount(baseProps({ rosterRead: true }));
    expect(slots(renderer)).toBe(0);
    await update(renderer, { rosterRead: false, gatewayName: 'Office' });
    expect(slots(renderer)).toBeGreaterThan(0);
    await update(renderer, { rosterRead: true, rows: RESOLVED_ROWS });
    expect(slots(renderer)).toBeGreaterThan(0);
    await act(async () => renderer.unmount());
  });

  test.each([
    ['two backends', RESOLVED_ROWS],
    ['the strip already gone', PENDING_ROWS],
  ])('a touch does not redraw the page, with %s', async (_name, rows) => {
    const renderer = await mount(baseProps({ rosterRead: true, rows }));
    // Read once by every render of the page.
    const renders = jest.spyOn(rosterFilter, 'rosterBackendFilters');
    const fire = (name: string, event?: unknown) => act(async () => list(renderer).props[name](event));
    await fire('onTouchStart');
    await fire('onScrollBeginDrag');
    await scrolledTo(renderer, 80);
    await fire('onTouchCancel');
    await fire('onScrollEndDrag');
    await fire('onMomentumScrollBegin');
    await scrolledTo(renderer, 0);
    await fire('onMomentumScrollEnd');
    await fire('onTouchStart');
    await fire('onTouchEnd');
    expect(renders).not.toHaveBeenCalled();
    renders.mockRestore();
    await act(async () => renderer.unmount());
  });

  test('waits while the list is touched, dragged or scrolled down', async () => {
    const renderer = await mount(baseProps());
    await act(async () => list(renderer).props.onTouchStart());
    await update(renderer, { rosterRead: true });
    await act(async () => list(renderer).props.onScrollBeginDrag());
    await act(async () => list(renderer).props.onTouchCancel());
    expect(slots(renderer)).toBeGreaterThan(0);
    await scrolledTo(renderer, 120);
    await act(async () => list(renderer).props.onScrollEndDrag());
    expect(slots(renderer)).toBeGreaterThan(0);
    await scrolledTo(renderer, 0);
    await act(async () => list(renderer).props.onMomentumScrollEnd());
    expect(slots(renderer)).toBe(0);
    await act(async () => renderer.unmount());
  });
});
