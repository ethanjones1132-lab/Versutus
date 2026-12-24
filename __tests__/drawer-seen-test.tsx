import { createElement } from 'react';
import { StyleSheet } from 'react-native';
import { act, create } from 'react-test-renderer';

import { chatWhen } from '@/components/chat/chat-row';
import { DrawerPage, drawerFrameStyle } from '@/components/nav/drawer-page';
import { BOT_HOME_PINNED_ONCE_KEY, everPinned, resetBotHomeForTests, ensureBotHomeLoaded, togglePin } from '@/lib/gateway/bot-home-store';
import { keyValueStorage } from '@/lib/storage/key-value';

// What was seen on screen in the built drawer, each held down here.

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'Animated.View' },
  Easing: new Proxy({}, { get: () => () => (value: number) => value }),
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => false,
}));
jest.mock('expo-router/drawer', () => ({ useDrawerProgress: () => ({ value: 0 }) }));
jest.mock('@/components/ui', () => ({ PressableScale: 'PressableScale', Text: 'Text' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/brand/versutus-mark', () => ({ VersutusMark: 'VersutusMark' }));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => ({}) }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: {} }) }));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({ background: '#0b0b0f', accent: '#8a7cff' }) }));
jest.mock('@/lib/storage/key-value', () => {
  const kept = new Map<string, string>();
  return {
    keyValueStorage: {
      getItem: async (key: string) => kept.get(key) ?? null,
      setItem: async (key: string, value: string) => void kept.set(key, value),
    },
  };
});

const source = (path: string) => {
  const { readFileSync } = jest.requireActual<typeof import('fs')>('fs');
  const { join } = jest.requireActual<typeof import('path')>('path');
  return readFileSync(join(__dirname, '..', path), 'utf8');
};

test('the room’s light is not covered: scenes are clear and the page paints itself', async () => {
  expect(source('src/app/(tabs)/_layout.tsx')).toContain("sceneStyle: { backgroundColor: 'transparent' }");
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(createElement(DrawerPage, null, createElement('Page')));
  });
  const around = renderer.root.findByType('Page' as never).parent!;
  expect(StyleSheet.flatten(around.props.style)).toMatchObject({ backgroundColor: '#0b0b0f' });
  await act(async () => renderer.unmount());
});

test('on the web the slid page is clipped sideways only, so it cannot widen the document', () => {
  expect(StyleSheet.flatten(drawerFrameStyle('web'))).toEqual({ flex: 1, overflowX: 'clip' });
  expect(StyleSheet.flatten(drawerFrameStyle('android'))).toEqual({ flex: 1 });
  expect(source('src/app/(tabs)/_layout.tsx')).toContain('drawerFrameStyle(Platform.OS)');
});

test('today’s time is told the way the phone tells it, with no leading zero', () => {
  const now = new Date(2026, 11, 24, 15, 0).getTime();
  const at = new Date(2026, 11, 24, 9, 41).getTime();
  expect(chatWhen(at, now)).toMatch(/^9:41 AM$/);
  const told = jest.spyOn(Date.prototype, 'toLocaleTimeString').mockReturnValue('09:41');
  expect(chatWhen(at, now)).toBe('9:41');
  told.mockReturnValue('00:05');
  expect(chatWhen(at, now)).toBe('0:05');
  told.mockRestore();
});

test('once a Bot has been pinned on this phone it stays known, unpinned or not', async () => {
  resetBotHomeForTests();
  await ensureBotHomeLoaded();
  expect(everPinned()).toBe(false);
  await togglePin('gate', 'forge');
  await togglePin('gate', 'forge');
  expect(everPinned()).toBe(true);
  expect(await keyValueStorage.getItem(BOT_HOME_PINNED_ONCE_KEY)).toBe('1');
  resetBotHomeForTests();
  await ensureBotHomeLoaded();
  expect(everPinned()).toBe(true);
});
