// The last reading outlives the app, so the drawer has something to show at
// start. What it paints has to still be true.
import { writeCached } from '@/lib/cache/swr-store';
import { GatewayHttpError } from '@/lib/gateway/errors';
import { usageTimeLabel } from '@/lib/usage/forecast';
import { readUsageFor, resetUsageStore, restoreUsage, usageSlot } from '@/lib/usage/reading-store';
import type { UsageLimit, UsageReading } from '@/lib/usage/types';

const mockBacking = new Map<string, string>();
jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: {
    getItem: async (key: string) => mockBacking.get(key) ?? null,
    setItem: async (key: string, value: string) => { mockBacking.set(key, value); },
    removeItem: async (key: string) => { mockBacking.delete(key); },
    getAllKeys: async () => [...mockBacking.keys()],
    multiRemove: async (keys: string[]) => { for (const key of keys) mockBacking.delete(key); },
  },
}));

const NOW = new Date(2026, 11, 29, 9, 0, 0, 0);
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();
const limit = (id: string, resetsAt?: string): UsageLimit => ({ id, name: id, percent: 40, out: false, ...(resetsAt ? { resetsAt } : {}) });
const reading = (...plans: UsageReading['plans']): UsageReading => ({ readAt: at(-12), plans });
const week = reading({ id: 'chatgpt', state: 'ok', limits: [limit('week', at(48))] });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => resetUsageStore());

test('a reading is kept and painted on the next start, marked as kept', async () => {
  await readUsageFor('pc-1', async () => week);
  await flush();
  resetUsageStore();
  await restoreUsage('pc-1', NOW);
  expect(usageSlot('pc-1')).toMatchObject({ reading: week, status: 'ready', failed: false, kept: true });
  await readUsageFor('pc-1', async () => week);
  expect(usageSlot('pc-1').kept).toBeUndefined();
});

test('a limit that has refilled since is left out, and so is a plan with nothing else', async () => {
  await writeCached('usage', 'pc-2', 'reading', reading(
    { id: 'chatgpt', state: 'ok', limits: [limit('five', at(-1)), limit('week', at(48))] },
    { id: 'claude', state: 'ok', limits: [limit('five', at(-1))] },
    { id: 'grok', state: 'signed-out', limits: [] },
  ));
  await restoreUsage('pc-2', NOW);
  expect(usageSlot('pc-2').reading?.plans.map((plan) => [plan.id, plan.limits.map((row) => row.id)])).toEqual([['chatgpt', ['week']]]);
});

test('a reading already here is never replaced by the kept one', async () => {
  await writeCached('usage', 'pc-3', 'reading', week);
  const live = reading({ id: 'claude', state: 'ok', limits: [limit('week', at(48))] });
  const restoring = restoreUsage('pc-3', NOW);
  await readUsageFor('pc-3', async () => live);
  await restoring;
  expect(usageSlot('pc-3').reading).toEqual(live);
});

test('after a PC that could not be reached, the kept numbers show as old', async () => {
  await writeCached('usage', 'pc-4', 'reading', week);
  await readUsageFor('pc-4', () => Promise.reject(new Error('Network request failed')));
  await restoreUsage('pc-4', NOW);
  expect(usageSlot('pc-4')).toMatchObject({ reading: week, status: 'ready', failed: true });
});

test('a PC with no usage page is not given old numbers', async () => {
  await writeCached('usage', 'pc-5', 'reading', week);
  await readUsageFor('pc-5', () => Promise.reject(new GatewayHttpError('Not Found', 404)));
  await restoreUsage('pc-5', NOW);
  expect(usageSlot('pc-5').reading).toBeNull();
});

test('a reading from another day says which day', () => {
  expect(usageTimeLabel(at(-0.5), NOW, 'en-US')).toBe('Read at 8:30 AM');
  expect(usageTimeLabel(at(-12), NOW, 'en-US')).toBe('Read yesterday at 9:00 PM');
  expect(usageTimeLabel(at(-80), NOW, 'en-US')).toBe('Read Dec 26 at 1:00 AM');
});
