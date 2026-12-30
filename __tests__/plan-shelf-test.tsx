import { Dimensions } from 'react-native';
import { createElement } from 'react';
import { act, create } from 'react-test-renderer';

import { PlanShelf } from '@/components/usage/plan-shelf';
import { shelves } from '@/lib/usage/plans';
import type { PlanId, UsagePlan } from '@/lib/usage/types';

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('react-native-svg', () => ({
  __esModule: true, default: 'Svg', Defs: 'Defs', LinearGradient: 'LinearGradient',
  Rect: 'Rect', Stop: 'Stop', Path: 'Path', Ellipse: 'Ellipse', Circle: 'Circle',
}));
jest.mock('@/components/ui', () => ({ Text: 'Text', Icon: 'Icon' }));

const NOW = new Date(2026, 11, 27, 12);

beforeEach(() => {
  act(() => { Dimensions.set({ window: { width: 393, height: 852, scale: 3, fontScale: 1 } }); });
});

function plan(id: PlanId, percent: number, group?: string): UsagePlan {
  return {
    id,
    state: 'ok',
    limits: [{
      id: `${id}-week`,
      name: 'Week',
      percent,
      minutes: 10080,
      startsAt: '2026-12-24T12:00:00.000Z',
      resetsAt: '2026-12-31T12:00:00.000Z',
      ...(group ? { group } : {}),
      out: false,
    }],
  };
}

const FIVE = [
  plan('chatgpt', 68),
  plan('claude', 38),
  plan('opencode-go', 73),
  plan('grok', 86),
  plan('antigravity', 29, 'Claude and GPT models'),
];

describe('the shelves of glasses', () => {
  test('shelves splits 3, 4 and 5 plans into 1, 2+2 and 3+2', () => {
    expect(shelves(FIVE.slice(0, 3)).map((row) => row.map((item) => item.id)))
      .toEqual([['chatgpt', 'claude', 'opencode-go']]);
    expect(shelves(FIVE.slice(0, 4)).map((row) => row.map((item) => item.id)))
      .toEqual([['chatgpt', 'claude'], ['opencode-go', 'grok']]);
    expect(shelves([FIVE[4], FIVE[1], FIVE[0], FIVE[3], FIVE[2]]).map((row) => row.map((item) => item.id)))
      .toEqual([['chatgpt', 'claude', 'opencode-go'], ['grok', 'antigravity']]);
  });

  test('three plans draw one shelf at today’s sizes', () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(createElement(PlanShelf, {
        plans: FIVE.slice(0, 3), now: NOW, locale: 'en-US', onOpenPlan: () => undefined,
      }));
    });
    const tree = JSON.stringify(renderer.toJSON());
    expect(tree.match(/"testID":"liquid-shelf"/g)).toHaveLength(1);
    expect(tree).toContain('"width":96,"height":226');
  });

  test('five plans draw two shelves with 92 by 157 glasses and a button for each', () => {
    let renderer!: ReturnType<typeof create>;
    const opened: PlanId[] = [];
    act(() => {
      renderer = create(createElement(PlanShelf, {
        plans: FIVE, now: NOW, locale: 'en-US', onOpenPlan: (id) => opened.push(id),
      }));
    });
    const root = renderer.root;
    const buttons = root.findAll((node) => node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function');
    expect(buttons).toHaveLength(5);
    for (const button of buttons) {
      expect(button.props.accessibilityLabel).toMatch(/percent left/);
      act(() => button.props.onPress());
    }
    expect(opened).toEqual(['chatgpt', 'claude', 'opencode-go', 'grok', 'antigravity']);
    const tree = JSON.stringify(renderer.toJSON());
    expect(tree.match(/"testID":"liquid-shelf"/g)).toHaveLength(2);
    expect(tree).toContain('"width":92,"height":157');
  });

  test('a shelf grows with its labels, so a two-line one is not cut off by the shelf below', () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(createElement(PlanShelf, {
        plans: FIVE, now: NOW, locale: 'en-US', onOpenPlan: () => undefined,
      }));
    });
    const tree = renderer.toJSON() as unknown as { children: { props: { style: { height?: number; minHeight?: number } } }[] };
    expect(tree.children).toHaveLength(2);
    for (const shelf of tree.children) {
      expect(shelf.props.style.height).toBeUndefined();
      expect(shelf.props.style.minHeight).toBeGreaterThan(0);
    }
  });

  test('at 200 percent text names stay full width so they wrap inside their column', () => {
    act(() => { Dimensions.set({ window: { width: 393, height: 852, scale: 3, fontScale: 2 } }); });
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(createElement(PlanShelf, {
        plans: FIVE, now: NOW, locale: 'en-US', onOpenPlan: () => undefined,
      }));
    });
    const source = require('fs').readFileSync(`${__dirname}/../src/components/usage/plan-shelf.tsx`, 'utf8');
    expect(source).toContain('alignSelf: \'stretch\'');
    expect(source).toContain('maxFontSizeMultiplier={1.3}');
    expect(JSON.stringify(renderer.toJSON())).toContain('Antigravity');
  });
});
