import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { RunCard } from '@/components/activity/run-card';
import type { ActivityRun } from '@/lib/gateway/runs';

// V-2: the wrong-gateway branch of `stopActivityRun` refuses honestly and
// leaves the row `unresolved` with "This run belongs to another gateway …"
// (gateway-provider.tsx), but the card's own gate did not know about
// ownership: it offered Retry on every non-complete, non-live row with a
// prompt. Retry re-sends the prompt as `/run` to whichever gateway is
// ACTIVE (runs.tsx `retryRun`), so that offer routed a second copy of the
// same work onto the wrong PC — the exact harm the status change was meant
// to stop. These render the real card, because the defect is what the
// operator is shown.

// The drawer-style stand-ins: the card's chrome is not what is under test.
jest.mock('react-native-reanimated', () => {
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(function () {}, {
      get: (_target, key) => (key === 'then' ? undefined : proxy),
      apply: () => proxy,
    });
    return proxy;
  };
  const easing = new Proxy(
    { bezier: () => (value: number) => value },
    {
      get: (target, key) =>
        key in target
          ? (target as unknown as Record<string | symbol, unknown>)[key]
          : () => (value: number) => value,
    },
  ) as Record<string, unknown>;
  return {
    default: { View: 'Animated.View', createAnimatedComponent: (component: unknown) => component },
    Easing: easing,
    useSharedValue: (value: unknown) => ({ value }),
    useAnimatedStyle: () => ({}),
    withSpring: (value: unknown) => value,
    withTiming: (value: unknown) => value,
    withRepeat: (value: unknown) => value,
    cancelAnimation: () => undefined,
    View: 'Animated.View',
    Text: 'Animated.Text',
    ScrollView: 'Animated.ScrollView',
    createAnimatedComponent: (component: unknown) => component,
    runOnJS: (fn: unknown) => fn,
    FadeIn: { duration: chain, easing: chain, delay: chain },
    FadeInDown: { duration: chain, easing: chain, delay: chain },
    FadeOut: { duration: chain, easing: chain },
    Layout: { duration: chain, easing: chain },
    LinearTransition: { duration: chain, easing: chain },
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
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/activity/recent-runs', () => ({ runToneColor: () => '#ffffff' }));
jest.mock('@/lib/haptics', () => ({
  haptics: { selection: () => Promise.resolve(), warning: () => Promise.resolve() },
}));
// `@/components/ui` reaches `Screen`, which lights the ambient canvas.
jest.mock('@shopify/react-native-skia', () => ({
  Canvas: 'Canvas',
  Fill: 'Fill',
  Shader: 'Shader',
  Skia: {},
  Group: 'Group',
  Circle: 'Circle',
  Path: 'Path',
  LinearGradient: 'LinearGradient',
  SweepGradient: 'SweepGradient',
  useClock: () => 0,
  usePathValue: () => ({ current: null }),
}));
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: () => undefined }) }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

/** The row the wrong-gateway branch leaves behind after a refused Stop. */
function foreignRun(patch: Partial<ActivityRun> = {}): ActivityRun {
  return {
    id: 'run-1',
    prompt: 'summarise the log',
    status: 'unresolved',
    startedAt: 1,
    finishedAt: 2,
    summary: 'This run belongs to another gateway (gw-2). Reconnect to that gateway to stop it.',
    events: [],
    gatewayId: 'gw-2',
    ...patch,
  };
}

let renderer: ReactTestRenderer | null = null;

async function mount(run: ActivityRun, props: Record<string, unknown> = {}): Promise<void> {
  await act(async () => {
    renderer = create(
      createElement(RunCard, {
        run,
        activeGatewayId: 'gw-1',
        onRetry: () => undefined,
        onOpenTranscript: () => undefined,
        ...props,
      } as never),
    );
  });
}

/** Every control the card is offering the operator, by its announced label. */
function labels(): string[] {
  return renderer!.root
    .findAll((node) => typeof node.props?.accessibilityLabel === 'string')
    .map((node) => String(node.props.accessibilityLabel));
}

afterEach(async () => {
  if (renderer) {
    const doomed = renderer;
    renderer = null;
    await act(async () => {
      doomed.unmount();
    });
  }
});

describe('a run that belongs to another gateway is never offered a retry (V-2)', () => {
  test('the card draws no Retry for a row another gateway owns', async () => {
    await mount(foreignRun());

    expect(labels()).not.toContain('Retry run');
    // Everything else the finished row offers is still there: the refusal is
    // about the retry, not about taking the transcript away.
    expect(labels()).toContain('View run transcript');
  });

  test('a run this gateway owns keeps its Retry', async () => {
    await mount(foreignRun({ gatewayId: 'gw-1' }));

    expect(labels()).toContain('Retry run');
  });

  test('a row with no gatewayId keeps its Retry', async () => {
    // Rows persisted before the field existed carry none, and ownership cannot
    // be claimed against an id that is not there — the affordance is unchanged
    // for them, exactly as before.
    await mount(foreignRun({ gatewayId: undefined }));

    expect(labels()).toContain('Retry run');
  });

  test('a caller that names no gateway keeps the affordance it always had', async () => {
    // The prop is optional, so any surface that does not supply one is not
    // silently denied a Retry it is entitled to make.
    await mount(foreignRun(), { activeGatewayId: undefined });

    expect(labels()).toContain('Retry run');
  });

  test('a complete run still gets no Retry, whoever owns it', async () => {
    await mount(foreignRun({ gatewayId: 'gw-1', status: 'complete' }));

    expect(labels()).not.toContain('Retry run');
  });
});
