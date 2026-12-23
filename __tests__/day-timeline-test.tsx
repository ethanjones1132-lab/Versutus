import { createElement } from 'react';
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { DayTimeline, hourTicks } from '@/components/activity/day-timeline';
import { drawnBars, foldDay, markCaption, type DayMark } from '@/lib/activity/day-spans';
import type { PublicBot } from '@/lib/gateway/bots';
import type { TurnMeta } from '@/lib/gateway/turns';

let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 780, scale: 3, fontScale: mockFontScale }),
}));
const mockTiming = jest.fn((value: unknown) => value);
jest.mock('react-native-reanimated', () => {
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(function () {}, {
      get: (_target, key) => (key === 'then' ? undefined : proxy),
      apply: () => proxy,
    });
    return proxy;
  };
  const box = (value: unknown) => ({ value, get: () => value, set: () => undefined });
  const known: Record<string, unknown> = {
    default: { View: 'Animated.View', createAnimatedComponent: (component: unknown) => component },
    useSharedValue: box,
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => true,
    withTiming: (value: unknown) => mockTiming(value),
    Easing: new Proxy({}, { get: () => () => (value: number) => value }),
  };
  return new Proxy(known, { get: (target, key) => (key in target ? target[key as string] : chain()) });
});
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockSelection = jest.fn(() => Promise.resolve());
jest.mock('@/lib/haptics', () => ({ haptics: { selection: () => mockSelection() } }));
jest.mock('@/components/ui', () => ({ Icon: 'Icon', PressableScale: 'PressableScale', Skeleton: 'Skeleton', Text: 'Text' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: { from: '#8b7cff', to: '#4a3fb0' } }) }));

const MIN = 60_000;
// Times carry a no-break space before AM and PM.
const plain = (text: string) => text.replace(/\u00a0/g, ' ');
const HOUR = 60 * MIN;
const now = new Date(2026, 11, 23, 15, 0, 0).getTime();
const at = (hour: number, minute = 0) => new Date(2026, 11, 23, hour, minute).getTime();
const bot = (id: string, displayName: string): PublicBot => ({ id, displayName, routable: true });
const BOTS = [bot('writer', 'Writer'), bot('coder', 'Coder'), bot('scout', 'Scout')];

const turn = (turnId: string, botId: string, from: number, to: number, patch: Partial<TurnMeta> = {}): TurnMeta => ({
  turnId,
  botId,
  sessionId: `s-${turnId}`,
  backendId: 'h',
  status: 'done',
  startedAt: from,
  finishedAt: to,
  ...patch,
});
const marksOf = (turns: TurnMeta[]) => foldDay({ now, turns, runs: [], items: [], routines: [] });

const bar = (id: string, from: number, to: number, live = false): DayMark => ({
  id,
  lane: 'bot:writer',
  shape: 'bar',
  from,
  to,
  live,
  title: id,
  kind: 'turn',
});

describe('drawnBars', () => {
  // 600 px across ten hours is one pixel a minute.
  const draw = (marks: DayMark[]) => drawnBars(marks, 600).map((group) => group.marks.map((mark) => mark.id));

  test('neighbouring finished bars under 2 px apart become one', () => {
    const a = bar('a', at(9), at(9, 10));
    const b = bar('b', at(9, 11), at(9, 20));
    const c = bar('c', at(9, 22), at(9, 30));
    expect(draw([c, a, b])).toEqual([['a', 'b'], ['c']]);
    expect(drawnBars([a, b], 600)[0]).toMatchObject({ from: at(9), to: at(9, 20), live: false });
  });

  test('a live bar is never merged, and dots are not bars', () => {
    const a = bar('a', at(9), at(9, 10));
    const live = bar('live', at(9, 10), now, true);
    expect(draw([a, live, { ...bar('dot', at(9), at(9)), shape: 'dot' }])).toEqual([['a'], ['live']]);
  });

  test('nothing is merged before the track has a width, and 300 turns are not 300 bars', () => {
    const many = Array.from({ length: 300 }, (_, index) => bar(`m${index}`, at(8) + index * MIN, at(8) + index * MIN + 30_000));
    expect(drawnBars(many, 0)).toHaveLength(300);
    expect(drawnBars(many, 600)).toHaveLength(1);
  });
});

describe('markCaption', () => {
  const now2 = at(15);
  test('says what each mark knows, and never that a dot worked', () => {
    expect(plain(markCaption(bar('a', at(14, 10), at(14, 14)), 'Writer', now2))).toBe('Writer, 2:10 PM to 2:14 PM');
    expect(plain(markCaption(bar('a', at(14, 10), now2, true), 'Writer', now2))).toBe('Writer, since 2:10 PM');
    expect(plain(markCaption({ ...bar('a', at(13, 2), at(13, 2)), shape: 'dot' }, 'Coder', now2))).toBe('Coder, last active 1:02 PM');
    expect(plain(markCaption({ ...bar('a', at(18), at(18)), shape: 'outline' }, 'Curator', now2))).toBe('Curator, due 6:00 PM');
  });

  test('a turn that did not end well says so', () => {
    for (const [status, word] of [['failed', 'failed'], ['cancelled', 'stopped'], ['interrupted', 'interrupted']] as const) {
      const [mark] = marksOf([turn('t', 'writer', at(14, 10), at(14, 14), { status })]);
      expect(mark.ended).toBe(status);
      expect(plain(markCaption(mark, 'Writer', now2))).toBe(`Writer, 2:10 PM to 2:14 PM, ${word}`);
    }
    expect(marksOf([turn('t', 'writer', at(14, 10), at(14, 14))])[0].ended).toBeUndefined();
  });
});

let renderer: ReactTestRenderer;
const onOpen = jest.fn();
type Props = React.ComponentProps<typeof DayTimeline>;
const props = (patch: Partial<Props> = {}): Props => ({
  now,
  marks: [],
  todayMarks: [],
  bots: BOTS,
  defaultBotId: 'writer',
  backends: [{ id: 'h', label: 'Hermes' }],
  focused: true,
  loading: false,
  journal: 'kept',
  emptyProven: true,
  canOpen: () => true,
  onOpen,
  ...patch,
});
const draw = (patch: Partial<Props> = {}) => {
  act(() => {
    renderer = create(createElement(DayTimeline, props(patch)));
  });
};
const texts = () =>
  renderer.root
    .findAllByType('Text' as never)
    .map((node) => plain([node.props.children].flat().filter((part) => typeof part === 'string' || typeof part === 'number').join('')))
    .filter(Boolean);
const lanes = () => renderer.root.findAll((node) => node.props?.accessibilityRole === 'adjustable' && typeof node.type === 'string');
const lane = (label: string): ReactTestInstance =>
  renderer.root.find((node) => node.props?.accessibilityRole === 'adjustable' && String(node.props.accessibilityLabel).startsWith(label) && typeof node.props.onPress === 'function');
const layout = (width: number) =>
  act(() => {
    renderer.root.find((node) => node.props?.testID === 'day-track' && typeof node.props.onLayout === 'function').props.onLayout({
      nativeEvent: { layout: { width } },
    });
  });
// The lane is pressed; the track starts after the face and the gap.
const tap = (label: string, x: number) => act(async () => lane(label).props.onPress({ nativeEvent: { locationX: 42 + x } }));
const caption = (label: string) =>
  renderer.root.findAll((node) => plain(String(node.props?.accessibilityLabel)) === label).length > 0;
const x = (time: number, width = 600) => ((time - (now - 8 * HOUR)) / (10 * HOUR)) * width;

afterEach(() => {
  act(() => renderer?.unmount());
  jest.clearAllMocks();
});

describe('DayTimeline', () => {
  test('lanes only for Bots with a mark, default first, then the roster, then backends', () => {
    const marks = marksOf([
      turn('c', 'coder', at(10), at(10, 30)),
      turn('w', 'writer', at(11), at(11, 30)),
      { turnId: 'b', backendId: 'h', status: 'done', startedAt: at(12), finishedAt: at(12, 30) },
    ]);
    draw({ marks, todayMarks: marks });
    expect(lanes().map((node) => node.props.accessibilityLabel)).toEqual(['Writer, 1 mark', 'Coder, 1 mark', 'Hermes, 1 mark']);
    expect(texts()).toContain('1 Bot was quiet');
    expect(texts()).toContain('1 h 30 min today, from this phone');
    expect(texts()).toContain('Last 8 hours');
    expect(texts()).toContain('Tap a lane to see what it was.');
  });

  test('a tap picks the nearest mark, and Open hands it over', async () => {
    const marks = marksOf([turn('one', 'writer', at(9), at(9, 30)), turn('two', 'writer', at(14, 10), at(14, 14))]);
    draw({ marks, todayMarks: marks });
    layout(600);
    await tap('Writer', x(at(14, 30)));
    expect(caption('Writer, 2:10 PM to 2:14 PM: Chat')).toBe(true);
    expect(mockSelection).toHaveBeenCalledTimes(1);
    act(() => renderer.root.find((node) => node.props?.accessibilityLabel === 'Open' && typeof node.props.onPress === 'function').props.onPress());
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'turn:two' }));
  });

  test('the same spot again steps through the marks drawn in one bar', async () => {
    const marks = marksOf([turn('one', 'writer', at(9), at(9, 10)), turn('two', 'writer', at(9, 10), at(9, 20))]);
    draw({ marks, todayMarks: marks });
    layout(600);
    await tap('Writer', x(at(9, 5)));
    expect(caption('Writer, 9:00 AM to 9:10 AM: Chat')).toBe(true);
    await tap('Writer', x(at(9, 5)));
    expect(caption('Writer, 9:10 AM to 9:20 AM: Chat')).toBe(true);
    await tap('Writer', x(at(9, 5)));
    expect(texts()).toContain('Tap a lane to see what it was.');
    await tap('Writer', x(at(9, 5)));
    expect(caption('Writer, 9:00 AM to 9:10 AM: Chat')).toBe(true);
  });

  test('a screen reader steps through the marks', () => {
    const marks = marksOf([turn('one', 'writer', at(9), at(9, 30)), turn('two', 'writer', at(14, 10), at(14, 14))]);
    draw({ marks, todayMarks: marks });
    const step = (actionName: string) => act(() => lane('Writer').props.onAccessibilityAction({ nativeEvent: { actionName } }));
    step('increment');
    expect({ text: plain(lane('Writer').props.accessibilityValue.text) }).toEqual({ text: 'Writer, 9:00 AM to 9:30 AM' });
    step('increment');
    expect({ text: plain(lane('Writer').props.accessibilityValue.text) }).toEqual({ text: 'Writer, 2:10 PM to 2:14 PM' });
    step('decrement');
    expect({ text: plain(lane('Writer').props.accessibilityValue.text) }).toEqual({ text: 'Writer, 9:00 AM to 9:30 AM' });
  });

  test('a mark that cannot be opened has no Open button', async () => {
    const marks = marksOf([turn('one', 'writer', at(9), at(9, 30))]);
    draw({ marks, todayMarks: marks, canOpen: () => false });
    layout(600);
    await tap('Writer', 0);
    expect(renderer.root.findAll((node) => node.props?.accessibilityLabel === 'Open')).toHaveLength(0);
  });

  test('empty, loading and journal lines', () => {
    draw();
    expect(texts()).toContain('Nothing in the last 8 hours.');
    expect(texts()).toContain('3 Bots were quiet');
    expect(texts()).not.toContain('Tap a lane to see what it was.');
    act(() => renderer.update(createElement(DayTimeline, props({ emptyProven: false }))));
    expect(texts()).not.toContain('Nothing in the last 8 hours.');
    act(() => renderer.update(createElement(DayTimeline, props({ loading: true, emptyProven: true }))));
    expect(renderer.root.findAllByType('Skeleton' as never)).toHaveLength(3);
    expect(texts()).not.toContain('Nothing in the last 8 hours.');
    act(() => renderer.update(createElement(DayTimeline, props({ journal: 'none' }))));
    expect(texts()).toContain('This Gate does not record when Bots worked, so chats show as dots.');
    act(() => renderer.update(createElement(DayTimeline, props({ journal: 'failed' }))));
    expect(texts()).toContain('Chat times could not be read, so chats show as dots.');
  });

  const flat = (node: ReactTestInstance) => StyleSheet.flatten(node.props.style) as Record<string, any>;
  const picked = () => {
    const said = lane('Writer').props.accessibilityValue?.text as string | undefined;
    return said && plain(said);
  };

  test('Now is named on its line, and an hour that would touch it is left out', () => {
    const marks = marksOf([turn('one', 'writer', at(9), at(9, 30))]);
    draw({ marks, todayMarks: marks });
    layout(280);
    const label = renderer.root.find((node) => String(node.type) === 'Text' && node.props.children === 'Now');
    // Centred on the line at 80% of the track, which starts after the face.
    expect(flat(label)).toMatchObject({ left: 42 + 0.8 * 280 - 22, width: 44 });
    const hours = texts().filter((text) => /[AP]M$/.test(text));
    // 2 PM sits 28 px left of the line here: its box would touch Now's.
    expect(hours).toEqual(['8 AM', '10 AM', '12 PM']);
  });

  test('a picked dot grows to a circle, and tapping it again unpicks it', async () => {
    const marks: DayMark[] = [{ ...bar('d', at(9), at(9)), shape: 'dot' }];
    draw({ marks, todayMarks: marks });
    layout(600);
    await tap('Writer', x(at(9)));
    expect(picked()).toBe('Writer, last active 9:00 AM');
    const circle = renderer.root.find(
      (node) => String(node.type) === 'View' && !!node.props.style && flat(node).width === 13 && flat(node).height === 13,
    );
    expect(flat(circle)).toMatchObject({ borderRadius: 6.5 });
    await tap('Writer', x(at(9)));
    expect(picked()).toBeUndefined();
    expect(texts()).toContain('Tap a lane to see what it was.');
  });

  test('a lone bar unpicks too, and a merged one walks to nothing and starts again', async () => {
    const lone = marksOf([turn('one', 'writer', at(9), at(9, 30))]);
    draw({ marks: lone, todayMarks: lone });
    layout(600);
    await tap('Writer', x(at(9, 5)));
    await tap('Writer', x(at(9, 20)));
    expect(picked()).toBeUndefined();
    act(() => renderer.unmount());

    const marks = marksOf([turn('one', 'writer', at(9), at(9, 10)), turn('two', 'writer', at(9, 10), at(9, 20))]);
    draw({ marks, todayMarks: marks });
    layout(600);
    const said: (string | undefined)[] = [];
    for (let index = 0; index < 4; index += 1) {
      await tap('Writer', x(at(9, 5)));
      said.push(picked());
    }
    expect(said).toEqual(['Writer, 9:00 AM to 9:10 AM', 'Writer, 9:10 AM to 9:20 AM', undefined, 'Writer, 9:00 AM to 9:10 AM']);
  });

  test('the caption area holds its height and the quiet faces barely overlap', () => {
    const marks = marksOf([turn('one', 'writer', at(9), at(9, 30))]);
    draw({ marks, todayMarks: marks });
    const styled = (test: (style: Record<string, any>) => boolean) =>
      renderer.root.findAll((node) => String(node.type) === 'View' && !!node.props.style && test(flat(node) ?? {}));
    expect(styled((style) => style.minHeight === 60)).toHaveLength(1);
    expect(styled((style) => style.marginLeft === -4)).toHaveLength(1);
  });

  test('marks are drawn before the feed lands, and do not enter twice', () => {
    const marks = marksOf([turn('one', 'writer', at(9), at(9, 30))]);
    draw({ marks, todayMarks: marks, loading: true });
    layout(600);
    expect(lanes()).toHaveLength(1);
    expect(renderer.root.findAllByType('Skeleton' as never)).toHaveLength(0);
    expect(texts().join('|')).not.toContain('quiet');
    const more = marksOf([turn('one', 'writer', at(9), at(9, 30)), turn('two', 'coder', at(10), at(10, 30))]);
    act(() => renderer.update(createElement(DayTimeline, props({ marks: more, todayMarks: more }))));
    expect(lanes()).toHaveLength(2);
    expect(texts()).toContain('1 Bot was quiet');
    expect(mockTiming).toHaveBeenCalledTimes(1);
  });

  // One pixel a minute, so Now sits at 480.
  const drawnAt = (style: (flat: Record<string, any>) => boolean) =>
    flat(renderer.root.find((node) => String(node.type) === 'View' && !!node.props.style && style(flat(node) ?? {})));

  test('a finished bar never passes Now, however short or recent', async () => {
    for (const ended of [now, now - 30_000]) {
      const marks = marksOf([turn('one', 'writer', ended - 10_000, ended)]);
      draw({ marks, todayMarks: marks });
      layout(600);
      // The 7 px minimum ends on the line, and the tap still lands on it.
      expect(drawnAt((style) => style.minWidth === 7).left).toBe(473);
      await tap('Writer', 474);
      expect(picked()).toBeDefined();
      act(() => renderer.unmount());
    }
  });

  test('a dot rests on Now too, picked or not, and a routine past it is left alone', async () => {
    const dot: DayMark = { ...bar('d', now, now), shape: 'dot' };
    const due: DayMark = { ...bar('r', at(15, 30), at(15, 30)), shape: 'outline', kind: 'routine' };
    draw({ marks: [dot, due], todayMarks: [dot] });
    layout(600);
    // Placed by its centre: the margin takes half its width back.
    expect(drawnAt((style) => style.width === 7 && style.marginLeft === -3.5).left).toBe(476.5);
    await tap('Writer', 478);
    expect(drawnAt((style) => style.width === 13).left).toBe(473.5);
    expect(drawnAt((style) => style.borderWidth === 1.5 && style.width === 16).left).toBe(502);
  });

  test('a bar well before Now stays where its times put it', () => {
    const marks = marksOf([turn('one', 'writer', at(9), at(9, 30))]);
    draw({ marks, todayMarks: marks });
    layout(600);
    expect(typeof drawnAt((style) => style.minWidth === 7).left).toBe('string');
  });
});

describe('at large text', () => {
  const flat = (node: ReactTestInstance) => StyleSheet.flatten(node.props.style) ?? {};
  const said = (width: number, scale: number) => hourTicks(now, width, scale).map((tick) => plain(tick.label));
  afterEach(() => {
    mockFontScale = 1;
  });

  test('an hour is whole or not there, and every other one goes when they would touch', () => {
    expect(said(280, 1)).toEqual(['8 AM', '10 AM', '12 PM']);
    // The box grows with the text, as far as this text is allowed to.
    expect(said(280, 2)).toEqual(['12 PM']);
    expect(said(600, 2)).toEqual(['8 AM', '10 AM', '12 PM', '2 PM', '4 PM']);
    for (const tick of hourTicks(now, 280, 2)) expect(tick.left).toBeGreaterThanOrEqual(0);
  });

  test('Now keeps a box its size', () => {
    mockFontScale = 2;
    draw({ marks: marksOf([turn('one', 'writer', at(9), at(9, 30))]) });
    layout(280);
    const label = renderer.root.find((node) => String(node.type) === 'Text' && node.props.children === 'Now');
    const box = 44 * 1.3;
    expect(flat(label)).toMatchObject({ width: box, left: 42 + 0.8 * 280 - box / 2 });
  });

  test('the heading’s second part drops to its own line and wraps inside the card', () => {
    draw({ todayMarks: marksOf([turn('one', 'writer', at(9), at(9, 30))]) });
    const second = renderer.root.find((node) => String(node.type) === 'Text' && String(node.props.children).endsWith('from this phone'));
    expect(flat(second)).toMatchObject({ flexShrink: 1, maxWidth: '100%' });
    expect(flat(second.parent!)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' });
  });
});
