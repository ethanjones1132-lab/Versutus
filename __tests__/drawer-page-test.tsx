import { drawerWidthFor, pageStyle } from '@/components/nav/drawer-page';

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'Animated.View' },
  Easing: new Proxy({}, { get: () => () => (value: number) => value }),
}));
jest.mock('expo-router/drawer', () => ({}));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => ({}) }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: {} }) }));

test('the drawer is 326 wide and always leaves 64 of the page', () => {
  expect(drawerWidthFor(412)).toBe(326);
  expect(drawerWidthFor(320)).toBe(256);
});

test('at rest the page has no clipping layer', () => {
  const rest = pageStyle(0, false, 412, 900);
  expect(rest).toMatchObject({ borderRadius: 0, overflow: 'visible' });
  expect(rest.transform).toEqual([{ translateX: 0 }, { scale: 1 }]);
});

test('open, the page is inset 40 top and bottom, rounded 34, its left edge still where it slid to', () => {
  const open = pageStyle(1, false, 412, 900);
  const scale = 1 - 80 / 900;
  expect(open).toMatchObject({ borderRadius: 34 / scale, overflow: 'hidden' });
  expect(open.transform[1]).toEqual({ scale });
  expect(open.transform[0].translateX! + (412 * (1 - scale)) / 2).toBeCloseTo(0);
});

test('reduced motion only slides', () => {
  expect(pageStyle(1, true, 412, 900)).toEqual(pageStyle(0, false, 412, 900));
});

test('the drawer is the room behind: no panel, no scrim, every page wrapped', () => {
  const { readFileSync } = jest.requireActual<typeof import('fs')>('fs');
  const { join } = jest.requireActual<typeof import('path')>('path');
  const layout = readFileSync(join(__dirname, '..', 'src/app/(tabs)/_layout.tsx'), 'utf8');
  expect(layout).toContain("drawerType: 'back'");
  expect(layout).toContain("overlayColor: 'transparent'");
  expect(layout).toContain("backgroundColor: 'transparent'");
  expect(layout).toContain('screenLayout={pageLayout}');
  expect(layout).toContain('width: drawerWidthFor(width)');
});
