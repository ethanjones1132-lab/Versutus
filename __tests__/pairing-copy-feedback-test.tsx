/**
 * VS-016 quality scan (2026-10-11): "Copy feedback is shared by both command
 * rows and the reset timer is never cleared".
 *
 * Both pairing command rows used `kind="cmd"`, so copying one lit "Copied" on
 * both, and every copy scheduled a fresh 2 s reset that was neither cleared on
 * a new copy nor on unmount. These tests mount the real PairingPanel and press
 * the rows through the same pressable the panel renders; the kit primitives are
 * host components, so their children are the screen's real output.
 */

jest.mock('react-native-reanimated', () => ({
  Easing: {
    bezier: () => (value: number) => value,
    elastic: () => (value: number) => value,
  },
}));

import { createElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

jest.mock('@/context/gateway-provider', () => ({
  useGateway: () => ({ submitPairingCode: jest.fn(async () => ({ status: 'unreachable', reason: 'Pairing is unavailable in this copy-only test.' })) }),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => undefined) }));
jest.mock('@/lib/haptics', () => ({
  haptics: { light: jest.fn(async () => undefined), success: jest.fn(async () => undefined) },
}));
jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({
    accent: '#8B7CFF',
    accentWarm: '#F0B860',
    backgroundRaised: '#141318',
    backgroundElevated: '#0C0B10',
    specular: '#2A2833',
    statusDisconnected: '#F26666',
  }),
}));
jest.mock('@/components/device-id-row', () => ({ DeviceIdRow: 'DeviceIdRow' }));
jest.mock('@/components/ui', () => ({
  Card: 'Card',
  PressableScale: 'PressableScale',
  Text: 'Text',
  TextField: 'TextField',
}));

import { PairingPanel } from '@/components/pairing-panel';

const mounted: ReactTestRenderer[] = [];

function mount(): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      createElement(PairingPanel, {
        deviceId: 'device-abc',
        pairingDetails: { requestId: 'req-123' },
      }),
    );
  });
  mounted.push(renderer);
  return renderer;
}

afterEach(() => {
  for (const renderer of mounted.splice(0)) {
    act(() => renderer.unmount());
  }
  jest.restoreAllMocks();
  jest.useRealTimers();
  jest.clearAllMocks();
});

/** The two command copy rows in tree order: list first, approve second. */
function commandRows(renderer: ReactTestRenderer): ReactTestInstance[] {
  return renderer.root.findAllByType('PressableScale' as never)
    .filter((node) => node.props.accessibilityLabel !== 'Submit pairing code');
}

function textOf(node: ReactTestInstance): string {
  const collected: string[] = [];
  for (const leaf of node.findAllByType('Text' as never)) {
    const { children } = leaf.props as { children?: unknown };
    if (typeof children === 'string' || typeof children === 'number') {
      collected.push(String(children));
    } else if (Array.isArray(children)) {
      collected.push(children.filter((child) => typeof child === 'string').join(''));
    }
  }
  return collected.join('\n');
}

async function press(node: ReactTestInstance): Promise<void> {
  await act(async () => {
    await node.props.onPress();
    // copyText awaits the clipboard and the haptic before it sets state.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

test('copying one command row reports Copied on that row only', async () => {
  const renderer = mount();
  const rows = commandRows(renderer);
  expect(rows).toHaveLength(2);

  await press(rows[0]);
  expect(textOf(rows[0])).toContain('Copied');
  expect(textOf(rows[1])).not.toContain('Copied');

  await press(rows[1]);
  expect(textOf(rows[0])).not.toContain('Copied');
  expect(textOf(rows[1])).toContain('Copied');
});

test('a second copy inside the 2 s window keeps its own reset', async () => {
  jest.useFakeTimers();
  const renderer = mount();
  const rows = commandRows(renderer);

  await press(rows[0]);
  act(() => {
    jest.advanceTimersByTime(1500);
  });

  await press(rows[1]);
  // t = 2500 ms: the first copy's timer would have fired at 2000 and cleared
  // the second row's confirmation if it had not been cancelled.
  act(() => {
    jest.advanceTimersByTime(1000);
  });
  expect(textOf(rows[1])).toContain('Copied');

  // The second copy's own timer still expires 2 s after it was pressed.
  act(() => {
    jest.advanceTimersByTime(1000);
  });
  expect(textOf(rows[1])).not.toContain('Copied');
});

test('a pending reset does not survive unmount', async () => {
  jest.useFakeTimers();
  const clearSpy = jest.spyOn(global, 'clearTimeout');
  const renderer = mount();

  await press(commandRows(renderer)[0]);
  const pendingAfterCopy = jest.getTimerCount();
  expect(pendingAfterCopy).toBeGreaterThan(0);
  act(() => renderer.unmount());
  mounted.splice(0);
  // The reset was cleared on unmount rather than left to fire at a gone component.
  expect(clearSpy).toHaveBeenCalled();
  expect(jest.getTimerCount()).toBeLessThan(pendingAfterCopy);
});
