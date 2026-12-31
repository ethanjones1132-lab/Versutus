/**
 * Task 7: one result row and its liquid day line.
 * Fixtures use invented routine names and headlines only.
 */
import { readFileSync } from 'node:fs';

import type { ReactElement } from 'react';
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DayLine } from '@/components/routines/day-line';
import { ResultLine, resultRoute } from '@/components/routines/result-line';
import { hourTone } from '@/lib/material/day-hours';
import { deviceHour12 } from '@/lib/routines/day-words';
import { resultWords, type DayRow, type ResultRow } from '@/lib/routines/results';

let mockReducedMotion = false;

jest.mock('react-native-reanimated', () => ({
  useReducedMotion: () => mockReducedMotion,
  useSharedValue: (value: unknown) => ({ value }),
  useDerivedValue: (fn: () => unknown) => ({ get: fn }),
  useFrameCallback: () => ({ setActive: () => undefined }),
  Easing: {
    out: () => (t: number) => t,
    inOut: () => (t: number) => t,
    cubic: (t: number) => t,
    bezier: () => (t: number) => t,
    elastic: () => (t: number) => t,
  },
}));

jest.mock('@/components/ui', () => ({
  PressableScale: 'PressableScale',
  Text: 'Text',
}));

jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({
    textPrimary: '#F5F7FA',
    textSecondary: '#9CA3AF',
    textTertiary: '#8A8F98',
  }),
}));

jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));

jest.mock('@/components/material/live', () => ({ liveLiquid: () => null }));
jest.mock('@/components/material/liquid', () => ({ LiquidLine: 'LiquidLine' }));

declare const __dirname: string;
const SEP = __dirname.includes('\\') ? '\\' : '/';
const readSource = (...parts: string[]) => readFileSync([__dirname, '..', ...parts].join(SEP), 'utf8');

function todayAt(hour: number, minute = 0): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute).getTime();
}

function row(id: string, overrides: Partial<ResultRow> = {}): ResultRow {
  return {
    id,
    routine: `backend:hermes:${id}`,
    name: 'Harbor inventory check',
    backendId: 'hermes',
    botId: 'shield',
    startedAt: todayAt(16, 15),
    endedAt: todayAt(16, 19),
    end: 'finished',
    headline: 'Three crates moved to the north bay.',
    open: { page: 'own', id: `session-${id}` },
    ...overrides,
  };
}

function day(row: ResultRow, extra: Partial<DayRow> = {}): DayRow {
  return { ...row, times: 1, gem: false, ...extra };
}

function mount(node: ReactElement): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(node);
  });
  return tree;
}

function buttons(tree: ReactTestRenderer) {
  return tree.root.findAll((node) => node.props.accessibilityRole === 'button');
}

describe('Task 7 — ResultLine and DayLine', () => {
  test('one row is one button read as headline, note, routine and time', () => {
    const target = row('said', {
      headline: 'The north bay is full.',
      says: 'could-not',
    });
    const now = Date.now();
    const words = resultWords(target, now, deviceHour12());
    expect(words.note).toBeTruthy();
    const onOpen = jest.fn();
    const tree = mount(<ResultLine row={day(target)} onOpen={onOpen} />);
    const found = buttons(tree);
    expect(found).toHaveLength(1);
    expect(found[0]!.props.accessibilityLabel).toBe(
      [words.title, words.note, target.name, words.line].filter(Boolean).join(', '),
    );
    // Its own line: a phone cannot round or pad words inside other words.
    const title = tree.root.findAllByType('Text' as never).find((node) => [node.props.children].flat()[0] === words.title)!;
    expect(title.findAll((node) => node !== title && node.props.children === words.note)).toHaveLength(0);
    act(() => found[0]!.props.onPress());
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0]![0].id).toBe('said');
  });

  test('an amber row says Didn’t work to a screen reader and wears the amber ring', () => {
    const bad = row('bad', {
      end: 'failed',
      headline: undefined,
      why: { text: 'Sign-in expired for the delivery channel.' },
    });
    const tree = mount(<ResultLine row={day(bad)} onOpen={jest.fn()} />);
    const found = buttons(tree);
    expect(found).toHaveLength(1);
    expect(found[0]!.props.accessibilityLabel).toContain('Didn’t work');
    expect(found[0]!.props.accessibilityLabel).toContain('Sign-in expired for the delivery channel.');
    const views = tree.root.findAll((node) => node.type === ('View' as never));
    expect(views.some((node) => {
      const style = StyleSheet.flatten(node.props.style) as Record<string, unknown> | undefined;
      return style?.width === 13 && style?.height === 13 && style?.borderColor === '#ECD08F';
    })).toBe(true);
  });

  test('at 200% text nothing is cut: no line clamp, no fixed height, every word stays', () => {
    const long = row('long', {
      headline: 'Three crates moved to the north bay and the loading door stayed unlocked overnight until the morning team arrived.',
      says: 'could-not',
    });
    const tree = mount(<ResultLine row={day(long)} onOpen={jest.fn()} />);
    const texts = tree.root.findAllByType('Text' as never);
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) {
      expect(text.props.numberOfLines).toBeUndefined();
      expect(text.props.adjustsFontSizeToFit).toBeUndefined();
      const scale = text.props.maxFontSizeMultiplier;
      expect(scale === undefined || scale >= 1.4).toBe(true);
    }
    const button = buttons(tree)[0]!;
    const style = StyleSheet.flatten(button.props.style) as Record<string, unknown>;
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
    expect(style.height).toBeUndefined();
    expect(String(button.props.accessibilityLabel)).toContain(long.headline);
    expect(String(button.props.accessibilityLabel)).toContain(long.name);
  });

  test('the gem marks only the newest good Bot result', () => {
    const good = day(row('good', { botId: 'shield', headline: 'Three crates moved.' }), { gem: true });
    const quiet = day(row('quiet', { botId: 'shield', headline: 'Nothing to report', says: 'nothing' }));
    const plain = day(row('plain', { startedAt: todayAt(8, 15) }));
    const tree = mount(<DayLine rows={[quiet, good, plain]} onOpen={jest.fn()} active />);
    const avatars = tree.root.findAllByType('BotAvatar' as never);
    expect(avatars).toHaveLength(1);
    expect(avatars[0]!.props.size).toBe(40);
    expect(avatars[0]!.props.botId).toBe('shield');
    expect(buttons(tree)).toHaveLength(3);

    act(() => tree.update(<DayLine rows={[quiet, plain]} onOpen={jest.fn()} active />));
    expect(tree.root.findAllByType('BotAvatar' as never)).toHaveLength(0);
  });

  test('an ambiguous row with no open is not actionable', () => {
    const ambiguous = row('ambiguous', { open: undefined, headline: undefined, end: 'stopped' });
    const onOpen = jest.fn();
    const tree = mount(<ResultLine row={day(ambiguous)} onOpen={onOpen} />);
    const button = buttons(tree)[0]!;
    expect(button.props.accessibilityState?.disabled ?? button.props.disabled).toBe(true);
    act(() => button.props.onPress());
    expect(onOpen).not.toHaveBeenCalled();
    expect(resultRoute(ambiguous)).toBeNull();
  });

  test('DayLine measures with onLayout and stops follow each row’s hour at its bead', () => {
    const first = row('a', { startedAt: todayAt(16, 15) });
    const second = row('b', { startedAt: todayAt(12, 15) });
    const rows = [day(first), day(second)];
    const tree = mount(<DayLine rows={rows} onOpen={jest.fn()} active />);
    const measured = tree.root.findAll((node) => typeof node.props.onLayout === 'function');
    expect(measured.length).toBeGreaterThan(0);
    act(() => measured[0]!.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 353, height: 200 } } }));
    const line = tree.root.findByType('LiquidLine' as never);
    expect(line.props.height).toBe(188);
    expect(line.props.active).toBe(true);
    expect(line.props.stops).toHaveLength(2);
    expect(line.props.stops[0].ink).toEqual(hourTone(16));
    expect(line.props.stops[1].ink).toEqual(hourTone(12));
    expect(line.props.stops[0].at).toBeLessThan(line.props.stops[1].at);

    mockReducedMotion = true;
    act(() => tree.update(<DayLine rows={rows} onOpen={jest.fn()} active />));
    expect(tree.root.findByType('LiquidLine' as never).props.active).toBe(false);
    mockReducedMotion = false;

    act(() => tree.update(<DayLine rows={rows} onOpen={jest.fn()} active tone={{ from: '#E278B3', to: '#68234E' }} />));
    expect(tree.root.findByType('LiquidLine' as never).props.stops.every((stop: { ink: unknown }) =>
      stop.ink && (stop.ink as { from: string }).from === '#E278B3')).toBe(true);
  });

  test('LiquidLine has a live Skia shader with noise and glass, and a plain fallback', () => {
    const live = readSource('src', 'components', 'material', 'liquid-live.tsx');
    expect(live).toContain('LINE_SKSL_SOURCE');
    expect(live).toContain('export function LiveLine');
    // The line's light ends at nothing inside its canvas, or the canvas shows as a box.
    expect(live).toContain('smoothstep(0.0, ${LINE_BLEED}.0, e.x) * smoothstep(0.0, ${LINE_BLEED}.0, e.y)');
    expect(live).toContain('NOISE_SKSL');
    expect(live).toContain('GLASS_SKSL');
    expect(live).toContain('LIQUID_SKSL');
    expect(live).toContain('LINE_SKSL_SOURCE');
    const ready = readSource('src', 'components', 'material', 'liquid-live.tsx');
    expect(ready).toMatch(/liquidReady\(\)[^}]*LINE_SKSL_SOURCE/s);
    const liquid = readSource('src', 'components', 'material', 'liquid.tsx');
    expect(liquid).toContain('export function LiquidLine');
    expect(liquid).toContain('<PlainLine');
    expect(liquid).toContain('<live.LiveLine');
  });

  test('own and run opens resolve to their exact routes', () => {
    expect(resultRoute(row('own', { routine: 'backend:hermes:job', open: { page: 'own', id: 'sess-9' } }))).toEqual({
      pathname: '/routines/own/[runId]',
      params: { runId: 'sess-9', id: 'backend:hermes:job' },
    });
    expect(resultRoute(row('gate', { routine: 'gate:abc', open: { page: 'run', id: 'run-7' } }))).toEqual({
      pathname: '/routines/run/[runId]',
      params: { runId: 'run-7' },
    });
  });
});
