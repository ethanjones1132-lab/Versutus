import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { StyleSheet } from 'react-native';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockPush = jest.fn();
let mockForeground = true;
const mockGateway: {
  bot?: string;
  id: string;
  status: string;
  request: jest.Mock;
} = {
  id: 'gw-1',
  status: 'connected',
  request: jest.fn(),
};

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
  removeItem: jest.fn(async () => undefined),
  getAllKeys: jest.fn(async () => []),
  multiRemove: jest.fn(async () => undefined),
}));
jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/hooks/use-app-foreground', () => ({ useAppForeground: () => mockForeground }));
jest.mock('@/components/ui', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Text: ({ children }: { children: ReactNode }) => React.createElement(Native.Text, null, children),
  };
});
jest.mock('@/context/gateway-provider', () => ({
  useGateway: () => ({
    status: mockGateway.status,
    activeGateway: { id: mockGateway.id, token: 'tok' },
    selectedBotId: mockGateway.bot,
    gatewayRequest: (method: string, params?: unknown) => mockGateway.request(method, params),
    retryAutoConnect: async () => undefined,
  }),
}));

jest.mock('@/context/bot-roster-provider', () => ({
  useBotRoster: () => ({ gatewayId: 'gw-1', bots: [{ id: 'b2', displayName: 'Scout' }] }),
}));

// eslint-disable-next-line import/first
import { SpendCard } from '@/components/tools/spend-card';
// eslint-disable-next-line import/first
import { formatCost, formatTokenCount } from '@/lib/format';
// eslint-disable-next-line import/first
import { SESSION_SPEND_LIST_LIMIT, totalUsage } from '@/lib/gateway/session-analytics';

const FIXED = new Date(2026, 11, 23, 12, 0, 0).getTime();

function catalogued(
  id: string,
  cost: { actual_cost_usd?: number; estimated_cost_usd?: number } = { actual_cost_usd: 1.25 },
) {
  return {
    object: 'list',
    data: [{ id, input_tokens: 100, output_tokens: 50, last_active: FIXED / 1000, ...cost }],
  };
}

const flush = async () => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};
const painted = (renderer: ReactTestRenderer) => {
  const text = (node: unknown): string => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(text).join('');
    if (node && typeof node === 'object' && 'children' in node) return text(node.children);
    return '';
  };
  return text(renderer.toJSON());
};
const bars = (renderer: ReactTestRenderer) =>
  renderer.root
    .findAll((node) => typeof node.type === 'string' && node.props.testID === 'spend-bar')
    .map((node) => StyleSheet.flatten(node.props.style) as { height: number; opacity: number });
const card = (renderer: ReactTestRenderer) =>
  renderer.root.findAll((node) => String(node.props.accessibilityLabel).startsWith('Open Spend'))[0];
const pressCard = (renderer: ReactTestRenderer) => card(renderer).props.onPress();

beforeEach(() => {
  mockGateway.id = 'gw-1';
  mockGateway.bot = undefined;
  mockGateway.status = 'connected';
  mockForeground = true;
  mockPush.mockReset();
  mockGateway.request = jest.fn(async () => catalogued('s-1'));
});

describe('the Spend card', () => {
  // The bars are the last seven days, so "today" is held at the fixture's day.
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('shows the Spend screen’s total and seven bars, and opens the Spend screen', async () => {
    // One session inside the week and one older than it: the hero total folds
    // the whole read (as the Spend screen does), while the bars show the week.
    const payload = {
      object: 'list',
      data: [
        ...catalogued('s-1').data,
        {
          id: 's-old',
          input_tokens: 20,
          output_tokens: 0,
          actual_cost_usd: 0.25,
          last_active: FIXED / 1000 - 30 * 86_400,
        },
      ],
    };
    mockGateway.request = jest.fn(async () => payload);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(SpendCard, { wanted: true }));
      await flush();
    });

    expect(mockGateway.request).toHaveBeenCalledWith('sessions.list', { limit: SESSION_SPEND_LIST_LIMIT });
    const spend = totalUsage(payload.data);
    expect(spend.tokens).toBe(170);
    expect(painted(renderer)).toContain(
      `${formatCost(spend.costUsd!)} · ${formatTokenCount(spend.tokens)} tokens`,
    );
    const label = card(renderer).props.accessibilityLabel;
    expect(label).toContain('Costs shown are actual charges');
    expect(label).toContain('Tokens per day · Last 7 days · recent sessions');
    expect(label).toContain('Across the 2 sessions in this read');
    // The read reaches past the week, so the line needs no window of its own.
    expect(painted(renderer)).not.toContain('newest');
    // Seven bars: today at the full 42 in full colour, the others quiet stubs.
    expect(bars(renderer)).toHaveLength(7);
    expect(bars(renderer).map((bar) => bar.height)).toEqual([4, 4, 4, 4, 4, 4, 42]);
    expect(bars(renderer).map((bar) => bar.opacity)).toEqual([0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 1]);

    await act(async () => {
      pressCard(renderer);
    });
    expect(mockPush).toHaveBeenCalledWith('/gateway/spend');
    act(() => renderer.unmount());
  });

  it('calls an estimated cost estimated', async () => {
    mockGateway.request = jest.fn(async () => catalogued('s-1', { estimated_cost_usd: 0.75 }));
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(SpendCard, { wanted: true }));
      await flush();
    });

    expect(painted(renderer)).toContain('About $0.75 · 150 tokens');
    expect(card(renderer).props.accessibilityLabel).toContain('Costs shown are estimated');
    expect(card(renderer).props.accessibilityLabel).not.toContain('Costs shown are actual charges');
    act(() => renderer.unmount());
  });

  it('says how much of the week a capped read reaches when it stops short of it', async () => {
    mockGateway.request = jest.fn(async () => ({
      object: 'list',
      data: Array.from({ length: SESSION_SPEND_LIST_LIMIT }, (_, i) => ({
        id: `s-${i}`,
        input_tokens: 1,
        output_tokens: 0,
        last_active: FIXED / 1000,
      })),
    }));
    jest.useFakeTimers();
    jest.setSystemTime(FIXED);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(SpendCard, { wanted: true }));
      await flush();
    });
    expect(painted(renderer)).toContain(`newest ${SESSION_SPEND_LIST_LIMIT} sessions`);
    act(() => renderer.unmount());
  });

  it('reads once it is in view, at most once a minute', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(SpendCard, { wanted: false }));
      await flush();
    });
    expect(mockGateway.request).not.toHaveBeenCalled();

    await act(async () => {
      renderer.update(createElement(SpendCard, { wanted: true }));
      await flush();
    });
    expect(mockGateway.request).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(30_000);
      await flush();
    });
    expect(mockGateway.request).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(30_000);
      await flush();
    });
    expect(mockGateway.request).toHaveBeenCalledTimes(2);

    // Leaving and returning inside the minute does not read again.
    await act(async () => {
      renderer.update(createElement(SpendCard, { wanted: false }));
      await flush();
    });
    await act(async () => {
      renderer.update(createElement(SpendCard, { wanted: true }));
      await flush();
    });
    expect(mockGateway.request).toHaveBeenCalledTimes(2);
    act(() => renderer.unmount());
  });

  it('keeps the last total with its time when a later read fails', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED);
    mockGateway.request = jest
      .fn()
      .mockResolvedValueOnce(catalogued('s-1'))
      .mockRejectedValueOnce(new Error('gate went quiet'));
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(SpendCard, { wanted: true }));
      await flush();
    });
    expect(painted(renderer)).toContain('$1.25 · 150 tokens');
    const time = new Date(FIXED).toLocaleTimeString();

    await act(async () => {
      jest.advanceTimersByTime(60_000);
      await flush();
    });
    expect(mockGateway.request).toHaveBeenCalledTimes(2);
    expect(painted(renderer)).toContain('$1.25 · 150 tokens');
    expect(painted(renderer)).toContain(`Last read ${time}`);
    expect(painted(renderer)).not.toContain(new Date(FIXED + 60_000).toLocaleTimeString());
    act(() => renderer.unmount());
  });

  it('never shows one gateway’s total under another, even when its read lands late', async () => {
    const pending: { resolve: (value: unknown) => void }[] = [];
    mockGateway.request = jest.fn(
      () =>
        new Promise((resolve) => {
          pending.push({ resolve });
        }),
    );
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(SpendCard, { wanted: true }));
      await flush();
    });

    await act(async () => {
      pending[0].resolve(catalogued('s-a', { actual_cost_usd: 9.99 }));
      await flush();
    });
    expect(painted(renderer)).toContain('$9.99 · 150 tokens');

    mockGateway.id = 'gw-2';
    await act(async () => {
      renderer.update(createElement(SpendCard, { wanted: true }));
      await flush();
    });
    expect(mockGateway.request).toHaveBeenCalledTimes(2);
    expect(painted(renderer)).not.toContain('$9.99 · 150 tokens');

    await act(async () => {
      pending[0].resolve(catalogued('s-a-late', { actual_cost_usd: 9.99 }));
      await flush();
    });
    expect(painted(renderer)).not.toContain('$9.99 · 150 tokens');

    await act(async () => {
      pending[1].resolve(catalogued('s-b', { actual_cost_usd: 0.4 }));
      await flush();
    });
    expect(painted(renderer)).toContain('$0.40 · 150 tokens');
    expect(painted(renderer)).not.toContain('$9.99 · 150 tokens');
    act(() => renderer.unmount());
  });

  // The Gate answers for the Bot whose chat is open. Seen on the A54: the total
  // fell from $14.37 to $0.00 because another Bot's chat had been opened.
  it('names the Bot it covers, and never shows one Bot the total of another', async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(SpendCard, { wanted: true }));
      await flush();
    });
    expect(painted(renderer)).toContain('$1.25');
    mockGateway.bot = 'b2';
    let land!: (value: unknown) => void;
    mockGateway.request = jest.fn(() => new Promise((resolve) => (land = resolve)));
    await act(async () => {
      renderer.update(createElement(SpendCard, { wanted: true }));
      await flush();
    });
    expect(painted(renderer)).not.toContain('$1.25');
    expect(mockGateway.request).toHaveBeenCalled();
    await act(async () => {
      land(catalogued('s-2', { actual_cost_usd: 0.5 }));
      await flush();
    });
    expect(painted(renderer)).toContain('Scout');
    expect(painted(renderer)).toContain('$0.50');
    await act(async () => renderer.unmount());
  });
});
