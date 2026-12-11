/**
 * VS-209: a refused OAuth browser launch used to be swallowed.
 *
 * `WebBrowser.openBrowserAsync(...).catch(() => undefined)` turned an OS refusal
 * into a tap that visibly did nothing, while the Gate kept waiting for an
 * authorization the user was never shown. These mount the real sheet (BaseSheet,
 * buttons, copy) and pin that the refusal is named, stays retryable on the same
 * link, offers the full-link copy fallback, and never repeats the authorization
 * URL or the raw rejection in the failure copy. The successful launch and the
 * no-URL fire-and-forget copy are pinned alongside it.
 */

jest.mock('react-native-reanimated', () => {
  const { View, Text, ScrollView, Pressable } = require('react-native');
  const createAnimatedComponent = (component: unknown) => component;
  // Layout animations from @/lib/motion/presets build with .duration().easing()
  // .withInitialValues(...): the builder only has to stay callable and
  // chainable, so a self-returning proxy covers whatever the presets ask for.
  const layoutAnimation: unknown = new Proxy(
    (): unknown => layoutAnimation,
    { get: (): unknown => layoutAnimation, apply: (): unknown => layoutAnimation },
  );
  return {
    __esModule: true,
    default: { View, Text, ScrollView, Pressable, createAnimatedComponent },
    FadeIn: layoutAnimation,
    FadeInDown: layoutAnimation,
    FadeOut: layoutAnimation,
    Easing: {
      bezier: () => (v: number) => v,
      elastic: () => (v: number) => v,
      out: (fn: (v: number) => number) => fn,
      inOut: (fn: (v: number) => number) => fn,
      cubic: (v: number) => v,
      ease: (v: number) => v,
    },
    useSharedValue: (value: unknown) => ({ value, get: () => value, set: () => undefined }),
    useAnimatedStyle: () => ({}),
    withTiming: (value: unknown, _c?: unknown, cb?: (finished: boolean) => void) => {
      if (typeof cb === 'function') cb(true);
      return value;
    },
    withSpring: (value: unknown) => value,
    runOnJS: (fn: unknown) => fn,
    createAnimatedComponent,
    View,
    Text,
    ScrollView,
  };
});

// The ui barrel re-exports Screen, which pulls Skia through AmbientCanvas; the
// sheet never renders a Screen, and Skia is untransformed ESM under this jest
// config, so stub the canvas.
jest.mock('@/components/layout/AmbientCanvas', () => ({ AmbientCanvas: () => null }));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaProvider: ({ children }: { children: unknown }) => children,
}));

jest.mock('expo-haptics', () => ({
  selectionAsync: async () => undefined,
  impactAsync: async () => undefined,
  notificationAsync: async () => undefined,
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

const mockOpenBrowser = jest.fn();

jest.mock('expo-web-browser', () => ({
  openBrowserAsync: (...args: unknown[]) => mockOpenBrowser(...args),
}));

const mockCopyString = jest.fn();

jest.mock('expo-clipboard', () => ({
  setStringAsync: (...args: unknown[]) => mockCopyString(...args),
}));

import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { OauthProgressSheet } from '@/components/gateway/oauth-progress-sheet';
import { BaseSheet, Button, Text } from '@/components/ui';

// The authorization URL carries request state and a PKCE challenge: neither the
// failure copy nor anything else added here may repeat them.
const AUTHORIZATION_URL =
  'https://vendor.example/authorize?state=state-123&code_challenge=challenge-456';

const MESSAGE = 'Continue authorization in the desktop browser.';
const BUTTON = Button as unknown as ElementType;
const TEXT = Text as unknown as ElementType;

afterEach(() => {
  mockOpenBrowser.mockReset();
  mockCopyString.mockReset();
});

async function renderSheet(authorizationUrl: string | undefined) {
  let renderer!: ReactTestRenderer;
  const onClose = jest.fn();
  await act(async () => {
    renderer = create(
      createElement(OauthProgressSheet, {
        visible: true,
        message: MESSAGE,
        authorizationUrl,
        onClose,
      }),
    );
  });
  return { renderer, onClose };
}

function findButton(renderer: ReactTestRenderer, label: string): ReactTestInstance | undefined {
  return renderer.root.findAllByType(BUTTON).find((node) => node.props.label === label);
}

/** Every string the sheet's own text renders, one entry per Text node. */
function readableLines(renderer: ReactTestRenderer): string[] {
  const lines: string[] = [];
  for (const node of renderer.root.findAllByType(TEXT)) {
    const children = node.props.children;
    if (typeof children === 'string') lines.push(children);
  }
  return lines;
}

/** The failure sentence, if the sheet is showing one. */
function failureLine(renderer: ReactTestRenderer): string | undefined {
  return readableLines(renderer).find((line) => line.includes('browser did not open'));
}

/** Press a sheet button and let the launch promise (and React) settle. */
async function press(renderer: ReactTestRenderer, label: string): Promise<void> {
  const target = findButton(renderer, label);
  if (!target) throw new Error(`No "${label}" action on the sheet`);
  await act(async () => {
    await target.props.onPress();
    // The launch promise is not awaited by the handler (the browser sheet can
    // stay open for minutes), so let its rejection/resolution and the state it
    // sets land before the assertions read the tree.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

test('a refused launch names the failure, stays open, and offers a retry', async () => {
  mockOpenBrowser.mockRejectedValue(new Error(`no browser could open ${AUTHORIZATION_URL}`));
  const { renderer } = await renderSheet(AUTHORIZATION_URL);

  await press(renderer, 'Open in browser');

  expect(mockOpenBrowser).toHaveBeenCalledTimes(1);
  expect(mockOpenBrowser).toHaveBeenCalledWith(AUTHORIZATION_URL);

  const line = failureLine(renderer) ?? '';
  expect(line).not.toBe('');
  // The failure is actionable, and it never echoes the URL or the rejection.
  expect(findButton(renderer, 'Try again')).toBeDefined();
  expect(line).not.toContain('https://');
  expect(line).not.toContain('state-123');
  expect(line).not.toContain('code_challenge');
  expect(line).not.toContain('no browser could open');

  // The sheet still stands on the same link, so the retry has something to open.
  expect(renderer.root.findByType(BaseSheet).props.visible).toBe(true);
  expect(readableLines(renderer)).toContain(AUTHORIZATION_URL);

  // The fallback copies the whole link, not just the three lines on screen.
  mockCopyString.mockResolvedValue(true);
  await press(renderer, 'Copy link');
  expect(mockCopyString).toHaveBeenCalledWith(AUTHORIZATION_URL);
  expect(findButton(renderer, 'Link copied')).toBeDefined();

  renderer.unmount();
});

test('the retry reopens the same link and clears the failure once it launches', async () => {
  mockOpenBrowser.mockRejectedValueOnce(new Error('no browser'));
  const { renderer } = await renderSheet(AUTHORIZATION_URL);

  await press(renderer, 'Open in browser');
  expect(failureLine(renderer)).toBeDefined();

  mockOpenBrowser.mockResolvedValueOnce({ type: 'opened' });
  await press(renderer, 'Try again');

  expect(mockOpenBrowser).toHaveBeenCalledTimes(2);
  expect(mockOpenBrowser).toHaveBeenNthCalledWith(2, AUTHORIZATION_URL);
  expect(failureLine(renderer)).toBeUndefined();
  expect(findButton(renderer, 'Open in browser')).toBeDefined();

  renderer.unmount();
});

test('a launch that opens shows no failure and still offers the same action', async () => {
  mockOpenBrowser.mockResolvedValue({ type: 'opened' });
  const { renderer } = await renderSheet(AUTHORIZATION_URL);

  expect(failureLine(renderer)).toBeUndefined();
  await press(renderer, 'Open in browser');

  expect(mockOpenBrowser).toHaveBeenCalledWith(AUTHORIZATION_URL);
  expect(failureLine(renderer)).toBeUndefined();
  expect(findButton(renderer, 'Open in browser')).toBeDefined();
  // The copy fallback belongs to the failure state, not the normal flow.
  expect(findButton(renderer, 'Copy link')).toBeUndefined();

  renderer.unmount();
});

test('a begin answer with no URL keeps the fire-and-forget copy and opens nothing', async () => {
  const { renderer } = await renderSheet(undefined);

  expect(readableLines(renderer)).toContain(MESSAGE);
  expect(findButton(renderer, 'Open in browser')).toBeUndefined();
  expect(mockOpenBrowser).not.toHaveBeenCalled();

  renderer.unmount();
});
