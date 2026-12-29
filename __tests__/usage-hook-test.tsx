import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { GatewayHttpError } from '@/lib/gateway/errors';
import { useUsage, type UsageView } from '@/hooks/use-usage';
import { resetUsageStore } from '@/lib/usage/reading-store';
import type { UsageReading } from '@/lib/usage/types';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const CLOCK = new Date(2026, 11, 24, 13, 46, 0, 0).getTime();

function reading(readAt: string): UsageReading {
  return {
    readAt,
    plans: [{
      id: 'chatgpt',
      state: 'ok',
      plan: 'Plus',
      limits: [{ id: 'secondary', name: 'Week', percent: 89, minutes: 10080, out: false }],
    }],
  };
}

function mount(props: {
  gatewayId: string;
  active: boolean;
  read: (options?: { fresh?: boolean }) => Promise<UsageReading>;
  now?: () => Date;
  locale?: string;
}) {
  let latest: UsageView | null = null;
  function Probe(next: typeof props) {
    latest = useUsage(next);
    return null;
  }
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(Probe, props));
  });
  return {
    get view() {
      return latest;
    },
    update(next: typeof props) {
      act(() => {
        renderer.update(createElement(Probe, next));
      });
    },
    unmount() {
      act(() => renderer.unmount());
    },
  };
}

describe('useUsage', () => {
  // The reading is one per PC for the whole app now, so each test starts clean.
  beforeEach(() => act(() => resetUsageStore()));

  test('opening reads when there is nothing or the answer is over a minute old, and a pull asks for fresh', async () => {
    const now = () => new Date(CLOCK);
    const read = jest.fn(async (_options?: { fresh?: boolean }) => reading(new Date(CLOCK).toISOString()));
    const held = mount({ gatewayId: 'pc-a', active: true, read, now, locale: 'en-US' });
    await act(async () => { await Promise.resolve(); });
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]?.[0]).toBeUndefined();
    expect(held.view?.reading?.plans[0]?.id).toBe('chatgpt');
    expect(held.view?.label).toBe('Read just now');

    held.update({ gatewayId: 'pc-a', active: false, read, now, locale: 'en-US' });
    held.update({ gatewayId: 'pc-a', active: true, read, now, locale: 'en-US' });
    await act(async () => { await Promise.resolve(); });
    expect(read).toHaveBeenCalledTimes(1);

    await act(async () => { await held.view?.refresh(); });
    expect(read).toHaveBeenLastCalledWith({ fresh: true });

    // A second page shares the reading, so start clean to see an old one ask again.
    act(() => resetUsageStore());
    const stale = jest.fn(async () => reading(new Date(CLOCK - 2 * 60 * 1000).toISOString()));
    const old = mount({ gatewayId: 'pc-a', active: true, read: stale, now, locale: 'en-US' });
    await act(async () => { await Promise.resolve(); });
    old.update({ gatewayId: 'pc-a', active: false, read: stale, now, locale: 'en-US' });
    old.update({ gatewayId: 'pc-a', active: true, read: stale, now, locale: 'en-US' });
    await act(async () => { await Promise.resolve(); });
    expect(stale).toHaveBeenCalledTimes(2);
    expect(old.view?.label).toBe('Read at 1:44 PM');
    old.unmount();
    held.unmount();
  });

  test('a failed refresh keeps the last numbers and the time they were read', async () => {
    const now = () => new Date(CLOCK);
    const readAt = new Date(2026, 11, 24, 13, 46).toISOString();
    const read = jest.fn()
      .mockResolvedValueOnce(reading(readAt))
      .mockRejectedValueOnce(new TypeError('Network request failed'));
    const held = mount({ gatewayId: 'pc-a', active: true, read, now, locale: 'en-US' });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await held.view?.refresh(); });
    expect(held.view?.reading?.plans[0]?.id).toBe('chatgpt');
    expect(held.view?.stale).toBe(true);
    expect(held.view?.label).toBe('Read at 1:46 PM');
    expect(JSON.stringify(held.view)).not.toContain('Network request failed');
    held.unmount();
  });

  test('an unknown route is unsupported and another PC never shows these numbers', async () => {
    const now = () => new Date(CLOCK);
    let rejectRoute = false;
    const resolvers: ((value: UsageReading) => void)[] = [];
    const read = jest.fn(() => {
      if (rejectRoute) return Promise.reject(new GatewayHttpError('Not Found', 404));
      return new Promise<UsageReading>((resolve) => { resolvers.push(resolve); });
    });
    const held = mount({ gatewayId: 'pc-a', active: true, read, now, locale: 'en-US' });
    await act(async () => { await Promise.resolve(); });
    held.update({ gatewayId: 'pc-b', active: true, read, now, locale: 'en-US' });
    await act(async () => { await Promise.resolve(); });
    expect(held.view?.reading).toBeNull();
    await act(async () => { resolvers[0]?.(reading(new Date(CLOCK).toISOString())); });
    expect(held.view?.reading).toBeNull();

    rejectRoute = true;
    const missing = mount({ gatewayId: 'old', active: true, read, now, locale: 'en-US' });
    await act(async () => { await Promise.resolve(); });
    expect(missing.view?.status).toBe('unsupported');
    expect(missing.view?.reading).toBeNull();
    expect(JSON.stringify(missing.view)).not.toContain('Not Found');
    missing.unmount();
    held.unmount();
  });
});
