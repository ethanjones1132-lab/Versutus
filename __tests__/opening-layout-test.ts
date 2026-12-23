import { openingLayout } from '@/lib/opening/layout';
import { FIRST_LIGHT_MS, HANDOVER_MS, firstLight, handover } from '@/lib/opening/light';

test('88 dp on a 360 dp phone', () =>
  expect(Math.round(openingLayout({ width: 360, dockTop: 560, topInset: 24, textBlock: 118 }).size)).toBe(88));

test.each([
  [320, 480, 118],
  [360, 560, 230],
  [360, 470, 280],
  [412, 700, 118],
  [360, 250, 118],
])('nothing overlaps at %i wide, dock at %i, text %i', (width, dockTop, textBlock) => {
  const { size, centreY, showText } = openingLayout({ width, dockTop, topInset: 24, textBlock });
  expect(size).toBeGreaterThanOrEqual(36);
  expect(size).toBeLessThanOrEqual(106);
  expect(centreY - size / 2).toBeGreaterThanOrEqual(24 + 56);
  expect(centreY + size * 0.98 + (showText ? textBlock : 0)).toBeLessThanOrEqual(dockTop);
});

test('the words hide when there is no room for them', () => {
  expect(openingLayout({ width: 360, dockTop: 560, topInset: 24, textBlock: 118 }).showText).toBe(true);
  expect(openingLayout({ width: 360, dockTop: 360, topInset: 24, textBlock: 118 }).showText).toBe(false);
  expect(openingLayout({ width: 360, dockTop: 470, topInset: 24, textBlock: 300 }).showText).toBe(false);
});

test('eyes first, then lamp, then words', () => {
  expect(firstLight(200)).toEqual({ eyes: 0, lamp: 0, words: 0 });
  expect(firstLight(700).eyes).toBe(1);
  expect(firstLight(700).lamp).toBe(0);
  expect(firstLight(1300).lamp).toBeGreaterThan(0);
  expect(firstLight(1300).words).toBe(0);
  expect(firstLight(2300)).toEqual({ eyes: 1, lamp: 1, words: 1 });
  expect(firstLight(FIRST_LIGHT_MS)).toEqual({ eyes: 1, lamp: 1, words: 1 });
  expect(firstLight(null)).toEqual({ eyes: 1, lamp: 1, words: 1 });
});

test('the name changes at the darkest moment', () => {
  expect(HANDOVER_MS).toBe(720);
  expect(handover(0.49).title).toBe('old');
  expect(handover(0.5).title).toBe('new');
  expect(handover(0)).toMatchObject({ outgoing: 1, incoming: 0, wake: 0 });
  expect(handover(1)).toMatchObject({ outgoing: 0, incoming: 1, wake: 1 });
});
