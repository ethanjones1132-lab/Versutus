/** The small glass in the drawer and the Usage card on Tools. */
import { createElement, useEffect, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { StyleSheet } from 'react-native';

import { DrawerFoot } from '@/components/nav/drawer-foot';
import { UsageCard } from '@/components/tools/usage-card';
import { useDrawerPlan } from '@/hooks/use-drawer-plan';
import { writeCached } from '@/lib/cache/swr-store';
import { noteBotWritten, readUsageFor, resetUsageStore, restoreUsage } from '@/lib/usage/reading-store';
import { GatewayHttpError } from '@/lib/gateway/errors';
import type { UsageReading } from '@/lib/usage/types';

const mockPush = jest.fn();
const mockRead = jest.fn();
let mockRecent: string[] = [];
let mockBotModels: Record<string, string> | undefined;
let mockReading: UsageReading | null = null;
let mockStatus = 'ready';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/hooks/use-app-foreground', () => ({ useAppForeground: () => true }));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({ textPrimary: '#ffffff' }) }));
jest.mock('@/hooks/use-plan-reading', () => ({
  usePlanReading: (active: boolean) => {
    mockRead(active);
    return { reading: mockReading, status: mockStatus };
  },
}));
jest.mock('@/components/connection-badge', () => ({
  PulsingDot: 'PulsingDot', statusColor: () => '#000', statusLabel: () => 'Connected',
}));
jest.mock('@/components/tools/top-light', () => ({ TopLight: 'TopLight' }));
jest.mock('@/lib/haptics', () => ({ haptics: { selection: jest.fn(async () => undefined) } }));
jest.mock('@/lib/gateway/shortcut-donation', () => ({ readRecentBots: async () => mockRecent }));
jest.mock('@/context/gateway-provider', () => ({
  useGateway: () => ({ activeGateway: { id: 'pc-a', botModels: mockBotModels }, status: 'connected' }),
}));
jest.mock('@/context/bot-roster-provider', () => ({
  useBotRoster: () => ({
    gatewayId: 'pc-a',
    bots: [
      { id: 'default', displayName: 'Home', routable: true, runtime: 'claude-code', model: { default: 'opus', provider: 'anthropic' } },
      { id: 'forge', displayName: 'Forge', routable: true, runtime: 'codex', model: { default: 'gpt-6', provider: 'openai' } },
      { id: 'local', displayName: 'Local', routable: true, runtime: 'hermes', model: { default: 'qwen', provider: 'custom' } },
    ],
  }),
}));
jest.mock('@/lib/gateway/bot-home-store', () => ({ useBotHome: () => ({ defaultId: 'default' }) }));
jest.mock('@/components/ui', () => ({ Text: 'Text', Icon: 'Icon', PressableScale: 'PressableScale' }));

const week = (percent: number) => [{ id: 'w', name: 'Week', percent, minutes: 10080, out: false }];
const NOW = new Date(2026, 11, 24, 0, 30);
const READING: UsageReading = {
  readAt: NOW.toISOString(),
  plans: [
    {
      id: 'chatgpt',
      state: 'ok',
      limits: [{
        ...week(89)[0]!,
        startsAt: new Date(2026, 11, 23).toISOString(),
        resetsAt: new Date(2026, 11, 30).toISOString(),
      }],
    },
    { id: 'claude', state: 'ok', limits: week(38) },
    { id: 'opencode-go', state: 'signed-out', limits: [] },
  ],
};

beforeEach(() => {
  act(() => resetUsageStore());
  mockRecent = [];
  mockBotModels = undefined;
  mockReading = READING;
  mockStatus = 'ready';
  mockPush.mockReset();
  mockRead.mockReset();
});

let seen: ReturnType<typeof useDrawerPlan> = null;
let probeOpen = false;
function Probe() {
  const plan = useDrawerPlan(probeOpen);
  useEffect(() => {
    seen = plan;
  });
  return null;
}
async function settle(run?: () => unknown) {
  await act(async () => {
    run?.();
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}

describe('the plan in the drawer', () => {
  test('is the last written Bot’s, else the default Bot’s, and follows a model change', async () => {
    let probe!: ReactTestRenderer;
    await settle(() => { probe = create(createElement(Probe)); });
    expect(seen).toBeNull();
    await settle(() => void readUsageFor('pc-a', async () => READING));
    expect(seen).toEqual({ planId: 'claude', left: 62, said: 'Claude, 62 percent left this week' });
    await settle(() => noteBotWritten('pc-a', 'forge'));
    expect(seen?.planId).toBe('chatgpt');
    // Its model is moved to another plan’s.
    mockBotModels = { forge: 'opencode-go/kimi' };
    await settle(() => probe.update(createElement(Probe)));
    expect(seen).toBeNull();
    // A Bot on the PC itself has no plan.
    mockBotModels = undefined;
    await settle(() => noteBotWritten('pc-a', 'local'));
    expect(seen).toBeNull();
  });

  test('remembers the last written Bot from before the app restarted, and is nothing for an old Gate', async () => {
    mockRecent = ['forge'];
    await settle(() => void create(createElement(Probe)));
    await settle(() => void readUsageFor('pc-a', async () => READING));
    expect(seen?.planId).toBe('chatgpt');
    act(() => resetUsageStore());
    await settle(() => void readUsageFor('pc-a', async () => { throw new GatewayHttpError('Not Found', 404); }));
    expect(seen).toBeNull();
  });

  test('numbers saved last time do not stop the read at connect', async () => {
    probeOpen = false;
    await writeCached('usage', 'pc-a', 'reading', READING);
    await settle(() => void create(createElement(Probe)));
    await settle(() => void restoreUsage('pc-a', new Date(0)));
    expect(mockRead).toHaveBeenLastCalledWith(true);
    await settle(() => void readUsageFor('pc-a', async () => READING));
    expect(mockRead).toHaveBeenLastCalledWith(false);
  });

  test('reads the plans once when there are none, then only when the drawer opens', async () => {
    probeOpen = false;
    let probe!: ReactTestRenderer;
    await settle(() => { probe = create(createElement(Probe)); });
    expect(mockRead).toHaveBeenLastCalledWith(true);
    await settle(() => void readUsageFor('pc-a', async () => READING));
    expect(mockRead).toHaveBeenLastCalledWith(false);
    probeOpen = true;
    await settle(() => probe.update(createElement(Probe)));
    expect(mockRead).toHaveBeenLastCalledWith(true);
    probeOpen = false;
  });

  test('draws the plan’s glass and says it, else the chart icon', () => {
    const foot = (glass: ReturnType<typeof useDrawerPlan>) => {
      let r!: ReactTestRenderer;
      act(() => {
        r = create(createElement(DrawerFoot, {
          status: 'connected', gateName: 'PC', gateSubtitle: 's', bottomInset: 0, glass, council: [], day: 0.5,
          places: { council: jest.fn(), routines: jest.fn(), usage: jest.fn(), settings: jest.fn() },
          onOpenGate: jest.fn(), onStartChat: jest.fn(),
        }));
      });
      return r;
    };
    const labels = (r: ReactTestRenderer) =>
      r.root.findAll((n) => typeof n.type === 'string' && n.props.accessibilityRole === 'button').map((n) => n.props.accessibilityLabel);
    const glassOf = (r: ReactTestRenderer) =>
      r.root.findAll((n) => typeof n.type === 'string' && n.props.testID === 'mini-glass');
    const lit = foot({ planId: 'chatgpt', left: 11, said: 'ChatGPT, 11 percent left this week' });
    expect(labels(lit)).toContain('Usage, ChatGPT, 11 percent left this week');
    expect(StyleSheet.flatten(glassOf(lit)[0]!.props.style)).toMatchObject({ width: 27, height: 46 });
    const plain = foot(null);
    expect(labels(plain)).toContain('Usage');
    expect(glassOf(plain)).toHaveLength(0);
  });
});

const text = (node: unknown): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join(' ');
  if (node && typeof node === 'object' && 'children' in node) return text((node as { children: ReactNode }).children);
  return '';
};

describe('the Usage card on Tools', () => {
  const card = () => {
    let r!: ReactTestRenderer;
    act(() => { r = create(createElement(UsageCard, { active: true, now: () => NOW, locale: 'en-US' })); });
    return r;
  };
  const button = (r: ReactTestRenderer) =>
    r.root.findAll((n) => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function')[0]!;

  test('shows a small glass per linked plan, the warning, and opens Usage', () => {
    const r = card();
    const said = text(r.toJSON());
    expect(said).toContain('Usage');
    expect(said).toContain('11 % left');
    expect(said).toContain('ChatGPT');
    expect(said).toContain('62 % left');
    expect(said).toContain('Claude');
    expect(said).not.toContain('OpenCode');
    expect(said).toContain('ChatGPT likely runs out by morning');
    expect(said).not.toContain('Spend');
    expect(button(r).props.accessibilityLabel).not.toContain('Spend');
    act(() => button(r).props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/usage');
  });

  test('with no numbers, or an old Gate, it is a title and one sentence that still opens Usage', () => {
    mockReading = null;
    for (const status of ['unsupported', 'ready', 'offline', 'reading']) {
      mockStatus = status;
      const r = card();
      expect(text(r.toJSON())).toContain('Usage');
      expect(r.root.findAll((n) => n.props.testID === 'mini-glass')).toHaveLength(0);
      expect(button(r).props.accessibilityLabel.length).toBeGreaterThan(10);
      act(() => button(r).props.onPress());
    }
    expect(mockPush).toHaveBeenCalledTimes(4);
  });
});
