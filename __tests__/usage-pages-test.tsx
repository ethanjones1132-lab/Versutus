import { createElement } from 'react';
import { act, create } from 'react-test-renderer';

import { EffortStops } from '@/components/usage/effort-stops';
import { PlanShelf } from '@/components/usage/plan-shelf';
import { UsagePlans } from '@/components/usage/usage-plans';
import { resetUsageStore } from '@/lib/usage/reading-store';
import { effortLabel, effortStops, planLook, planRgb, signInCommand } from '@/lib/usage/plan-look';
import { parseUsageReading } from '@/lib/usage/types';
import { dryWords, evenLeft, leftByDay, limitNote, outlook, paceSentence, planSentence, plansOutlook } from '@/lib/usage/forecast';
import type { UsagePlan } from '@/lib/usage/types';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('react-native-reanimated', () => ({
  Easing: {
    bezier: () => (value: number) => value,
    elastic: () => (value: number) => value,
  },
}));

jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Defs: 'Defs',
  LinearGradient: 'LinearGradient',
  Rect: 'Rect',
  Stop: 'Stop',
  Path: 'Path',
  Ellipse: 'Ellipse',
  Circle: 'Circle',
}));

jest.mock('@/components/ui', () => ({ Text: 'Text', Icon: 'Icon' }));

declare const __dirname: string;
const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(...parts: string[]): string {
  return nodeFs.readFileSync([__dirname, '..', ...parts].join(SEP), 'utf8').replace(/\r\n/g, '\n');
}

const WEEK: UsagePlan = {
  id: 'chatgpt',
  state: 'ok',
  plan: 'Plus',
  limits: [{
    id: 'week',
    name: 'Week',
    percent: 89,
    minutes: 10080,
    startsAt: '2026-12-19T16:58:00.000Z',
    resetsAt: '2026-12-26T16:58:00.000Z',
    out: false,
  }],
};

describe('plan colours and effort names', () => {
  test('each plan has one colour, and effort names are the words people say', () => {
    expect(planLook('chatgpt').lit).toBe('143 155 255');
    expect(planLook('claude').lit).toBe('238 142 108');
    expect(planLook('opencode-go').lit).toBe('241 235 220');
    expect(planRgb('chatgpt', 0.55)).toBe('rgba(143, 155, 255, 0.55)');
    expect(planRgb('claude')).not.toContain('/');
    expect(effortLabel('low')).toBe('Low');
    expect(effortLabel('extra_high')).toBe('Extra high');
    expect(effortLabel('xhigh')).toBe('Extra high');
    expect(effortLabel('MAX')).toBe('Max');
    expect(effortLabel('ultra')).toBe('Ultra');
    expect(effortLabel('thinking-hard')).toBe('Thinking hard');
    expect(effortStops(undefined)).toEqual([]);
    expect(effortStops(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'])).toHaveLength(8);
  });

  test('the sign-in commands are the ones the tools already tell people to run', () => {
    expect(signInCommand('chatgpt')).toBe('codex login');
    expect(signInCommand('claude')).toBe('claude auth login');
    expect(signInCommand('opencode-go')).toBe('opencode auth login');
    expect(signInCommand('grok')).toBe('grok login');
    expect(signInCommand('antigravity')).toBe('agy login');
    expect(planLook('grok').lit).toBe('150 206 232');
    expect(planLook('antigravity').lit).toBe('126 214 164');
  });
});

describe('a glass says the plan in one sentence', () => {
  test('the glass reads the same sentence the forecast writes, including 11 percent left of the week', () => {
    const now = new Date(2026, 11, 24, 8, 0, 0, 0);
    const sentence = planSentence(WEEK, now, 'en-US');
    expect(sentence).toContain('ChatGPT, 11 percent left this week');
    expect(sentence).toMatch(/refills Saturday /);
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(createElement(PlanShelf, { plans: [WEEK], now, locale: 'en-US', onOpenPlan: () => undefined }));
    });
    expect(JSON.stringify(renderer.toJSON())).toContain(sentence);
  });

  test('the sentence under the large percent names the days left in the week', () => {
    const now = new Date(2026, 11, 24, 8, 0, 0, 0);
    const sentence = paceSentence(WEEK.limits[0], now);
    expect(sentence).toContain('left this week');
    expect(sentence).toContain('two days to go');
    // Two days of seven are still to come, whatever the phone's time zone.
    expect(evenLeft(WEEK.limits[0], now)).toBeGreaterThanOrEqual(25);
    expect(evenLeft(WEEK.limits[0], now)).toBeLessThanOrEqual(40);
  });

  test('a pace that runs out on another day names that day', () => {
    const at = (percent: number, startDay: number, resetDay: number) => outlook({
      id: 'x', name: 'Month', percent, minutes: 43200, out: false,
      startsAt: new Date(2026, 11, startDay, 12).toISOString(), resetsAt: new Date(2026, 11, resetDay, 12).toISOString(),
    }, new Date(2026, 11, 20, 12), 'en-US')?.mark;
    expect(at(75, 17, 31)).toBe('about 12 PM tomorrow');
    expect(at(50, 17, 31)).toBe('on Wednesday');
    expect(at(50, 11, 31)).toBe('about Dec 29');
  });
});

describe('the one line under the glasses', () => {
  const now = new Date(2026, 11, 24, 12);
  const limit = (percent: number, over: object = {}) => ({
    id: 'w', name: 'Week', percent, minutes: 10080, out: percent >= 100,
    startsAt: new Date(2026, 11, 20, 12).toISOString(), resetsAt: new Date(2026, 11, 27, 16, 58).toISOString(), ...over,
  });
  const plan = (id: UsagePlan['id'], percent: number): UsagePlan => ({ id, state: 'ok', limits: [limit(percent)] });
  const said = (plans: UsagePlan[]) => {
    const line = plansOutlook(plans, now, 'en-US');
    return line ? `${line.before}${line.mark}${line.after}` : '';
  };

  test('the first plan to run dry is named, with its refill', () => {
    expect(said([plan('claude', 60), plan('chatgpt', 80)])).toBe('ChatGPT runs dry tomorrow afternoon. It refills Sunday at 4:58 PM.');
  });

  test('a spent plan says so, plans that last say so, and unread ones say nothing', () => {
    expect(said([plan('chatgpt', 100)])).toBe('ChatGPT is spent. It refills Sunday at 4:58 PM.');
    expect(said([plan('chatgpt', 20), plan('claude', 10)])).toBe('At this pace, everything lasts until it refills.');
    expect(said([{ id: 'claude', state: 'signed-out', limits: [] }])).toBe('');
  });

  test('the hour picks the words, and a tube has only a few', () => {
    expect(dryWords(new Date(2026, 11, 24, 21), now)).toBe('tonight');
    expect(dryWords(new Date(2026, 11, 25, 2), now)).toBe('overnight');
    expect(dryWords(new Date(2026, 11, 25, 9), now)).toBe('tomorrow morning');
    expect(limitNote(limit(0), now)).toEqual({ text: 'Not started', warn: false });
    expect(limitNote(limit(80), now, 'en-US')).toEqual({ text: 'Out tomorrow', warn: true });
    expect(limitNote(limit(20), now, 'en-US')).toEqual({ text: 'Refills Sunday', warn: false });
  });
});

describe('effort stops', () => {
  test('no list draws nothing, and a list is one adjustable control', () => {
    let empty!: ReturnType<typeof create>;
    act(() => {
      empty = create(createElement(EffortStops, { efforts: [], value: '', onChange: () => undefined }));
    });
    expect(empty.toJSON()).toBeNull();

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(createElement(EffortStops, {
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        value: 'high',
        onChange: () => undefined,
      }));
    });
    const tree = JSON.stringify(renderer.toJSON());
    expect(tree).toContain('High');
    expect(tree).toContain('adjustable');
    // Only the chosen level is named now: the picture has no names under the stops.
    expect(tree).not.toContain('Extra high');
    act(() => {
      renderer.update(createElement(EffortStops, { efforts: ['low', 'xhigh'], value: 'xhigh', onChange: () => undefined }));
    });
    expect(JSON.stringify(renderer.toJSON())).toContain('Extra high');
    expect(JSON.stringify(renderer.toJSON())).not.toContain('xhigh');
  });
});

describe('plan list states', () => {
  test('reading, none linked, signed out, stale, offline, and an old Gate each say so', () => {
    const now = new Date(2026, 11, 24, 13, 0, 0, 0);
    const signedOut: UsagePlan = { id: 'claude', state: 'signed-out', limits: [] };
    const shared = { now, locale: 'en-US', pcName: 'Ethanspc', onOpenPlan: () => undefined };
    const cases = [
      { status: 'reading' as const, reading: null, stale: false, label: '', text: 'Reading your plans' },
      { status: 'ready' as const, reading: { readAt: now.toISOString(), plans: [] }, stale: false, label: '', text: 'Add a plan' },
      { status: 'ready' as const, reading: { readAt: now.toISOString(), plans: [signedOut] }, stale: false, label: '', text: 'Claude is signed out on your PC' },
      { status: 'ready' as const, reading: { readAt: now.toISOString(), plans: [WEEK] }, stale: true, label: 'Read at 1:46 PM', text: 'Read at 1:46 PM' },
      { status: 'offline' as const, reading: null, stale: true, label: '', text: 'Connect to your PC' },
      { status: 'unsupported' as const, reading: null, stale: false, label: '', text: 'Update Versutus on your PC' },
    ];
    for (const item of cases) {
      const { text, ...props } = item;
      let renderer!: ReturnType<typeof create>;
      act(() => {
        renderer = create(createElement(UsagePlans, { ...shared, ...props }));
      });
      expect(JSON.stringify(renderer.toJSON())).toContain(text);
    }
  });
});

describe('shelf order', () => {
  test('the fullest plan is first on the shelf and in the list, and a signed-out plan is last', () => {
    const now = new Date(2026, 11, 24, 8, 0, 0, 0);
    const month: UsagePlan = {
      id: 'opencode-go',
      state: 'ok',
      limits: [{
        id: 'month',
        name: 'Month',
        percent: 73,
        minutes: 43200,
        startsAt: '2026-12-01T00:00:00.000Z',
        resetsAt: '2027-01-10T00:00:00.000Z',
        out: false,
      }],
    };
    const quiet: UsagePlan = {
      id: 'claude',
      state: 'signed-out',
      limits: [],
    };
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(createElement(UsagePlans, {
        status: 'ready',
        reading: { readAt: now.toISOString(), plans: [quiet, month, WEEK] },
        stale: false,
        label: 'Read just now',
        now,
        locale: 'en-US',
        pcName: 'Ethanspc',
        onOpenPlan: () => undefined,
      }));
    });
    const tree = JSON.stringify(renderer.toJSON());
    const chatgpt = tree.indexOf('ChatGPT');
    const openCode = tree.indexOf('OpenCode Go');
    const claude = tree.indexOf('Claude');
    expect(chatgpt).toBeGreaterThanOrEqual(0);
    expect(openCode).toBeGreaterThan(chatgpt);
    expect(claude).toBeGreaterThan(openCode);
  });
});

describe('what stands where', () => {
  const now = new Date(2026, 11, 24, 8, 0, 0, 0);
  const draw = (plans: UsagePlan[]) => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(createElement(UsagePlans, {
        status: 'ready', reading: { readAt: now.toISOString(), plans }, stale: false, label: 'Read just now',
        now, locale: 'en-US', pcName: 'Ethanspc', onOpenPlan: () => undefined,
      }));
    });
    return JSON.stringify(renderer.toJSON());
  };

  test('a signed-out plan says how to sign in inside its own block, and the key comes last', () => {
    const tree = draw([WEEK, { id: 'claude', state: 'signed-out', limits: [] }]);
    const signIn = tree.indexOf('Signed out. Sign in on Ethanspc and its limits show up here.');
    expect(signIn).toBeGreaterThan(-1);
    expect(tree.indexOf('What even use would leave by now')).toBeGreaterThan(signIn);
  });

  test('the light on the warning is a list of gradients, which is all either renderer takes', () => {
    const source = readSource('src', 'components', 'usage', 'usage-plans.tsx');
    expect(source).not.toMatch(/glow\([^\n]*, ?#[0-9a-fA-F]{3,8}'\)/);
  });

  test('the days count back from what is left now, and stop at the refill', () => {
    const now = new Date(2026, 11, 24, 12);
    const plan = {
      limits: [{ id: 'w', name: 'Week', percent: 90, minutes: 10080, out: false, startsAt: new Date(2026, 11, 22, 9).toISOString() }],
      days: [
        { date: '2026-12-21', percent: 55 },
        { date: '2026-12-22', percent: 20 },
        { date: '2026-12-23', percent: 30 },
        { date: '2026-12-24', percent: 40 },
      ],
    };
    expect(leftByDay(plan, now)).toEqual([
      { date: '2026-12-22', left: 80 },
      { date: '2026-12-23', left: 50 },
      { date: '2026-12-24', left: 10 },
    ]);
  });

  test('a limit that has not started has no even-use mark', () => {
    const unused: UsagePlan = { ...WEEK, limits: [{ ...WEEK.limits[0], percent: 0 }] };
    expect(draw([unused])).not.toContain('What even use would leave by now');
  });
});

describe('the pages', () => {
  beforeEach(() => act(() => resetUsageStore()));
  test('Spend redirects, and the glasses are the Bots’ own liquid', () => {
    const spend = readSource('src', 'app', 'gateway', 'spend.tsx');
    expect(spend).toContain('<Redirect href="/usage" />');
    expect(readSource('src', 'components', 'usage', 'plan-shelf.tsx')).toContain('<LiquidShelf');
    const liquid = '${LIQUID_SKSL}';
    expect(readSource('src', 'lib', 'material', 'glass-shader.ts')).toContain(liquid);
    expect(readSource('src', 'lib', 'avatar', 'stone-shader.ts')).toContain(liquid);
    const page = readSource('src', 'app', 'usage', 'index.tsx');
    expect(page).toContain('{...SCROLL_FADE}');
    expect(page).toContain('title="Usage"');
  });
});

describe('five plans and grouped limits', () => {
  const now = new Date(2026, 11, 27, 12);
  const five: UsagePlan[] = [
    { id: 'antigravity', state: 'ok', limits: [{ id: '3p-5h', name: '5 hours', percent: 29, minutes: 300, group: 'Claude and GPT models', out: false }] },
    { id: 'grok', state: 'ok', limits: [{ id: 'grok-week', name: 'Week', percent: 86, minutes: 10080, out: false }] },
    { id: 'opencode-go', state: 'ok', limits: [{ id: 'month', name: 'Month', percent: 73, minutes: 43200, out: false }] },
    { id: 'claude', state: 'ok', limits: [{ id: 'week', name: 'Week', percent: 38, minutes: 10080, out: false }] },
    WEEK,
  ];
  const draw = (plans: UsagePlan[]) => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(createElement(UsagePlans, {
        status: 'ready', reading: { readAt: now.toISOString(), plans }, stale: false, label: 'Read just now',
        now, locale: 'en-US', pcName: 'Ethanspc', onOpenPlan: () => undefined,
      }));
    });
    return JSON.stringify(renderer.toJSON());
  };

  test('the order holds whatever is left, and an id the app does not know is dropped', () => {
    const tree = draw(five);
    const names = ['ChatGPT', 'Claude', 'OpenCode Go', 'Grok', 'Antigravity'].map((name) => tree.indexOf(name));
    for (let i = 1; i < names.length; i += 1) expect(names[i]).toBeGreaterThan(names[i - 1]);
    const reading = parseUsageReading({
      readAt: now.toISOString(),
      plans: [...five, { id: 'made-up', state: 'ok', limits: [] }],
    });
    expect(reading.plans.map((plan) => plan.id)).toEqual(five.map((plan) => plan.id));
  });

  test('a grouped limit keeps its group and the page headings follow the groups', () => {
    const reading = parseUsageReading({
      readAt: now.toISOString(),
      plans: [{ id: 'antigravity', state: 'ok', limits: [
        { id: '3p-5h', name: '5 hours', percent: 29, minutes: 300, group: 'Claude and GPT models', out: false },
        { id: 'gemini-weekly', name: 'Week', percent: 12, minutes: 10080, group: 'Gemini models', out: false },
      ] }],
    });
    expect(reading.plans[0].limits.map((limit) => limit.group)).toEqual(['Claude and GPT models', 'Gemini models']);
    const tree = draw(reading.plans);
    expect(tree).toContain('Antigravity');
    const page = readSource('src', 'app', 'usage', '[plan].tsx');
    expect(page).toContain('tightest(plan)');
    expect(page).toContain('the tightest of its limits.');
    expect(page).toContain('entry.group ? <Text style={styles.group}>{entry.group}</Text> : null');
  });
});
