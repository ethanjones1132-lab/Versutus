// The cold-start read chain had no deadline: three of its four reads absorb
// their own rejections, and none has a timeout, so a key-value store that hangs
// (busy SQLite, a previous process holding the DB) never resolved AND never
// rejected — `isBootstrapped` was never set and the app sat on "Starting
// Versutus…" with no screen, drawer or deep link reachable. `settleByDeadline`
// is the bound; this proves it abandons a hung read and leaves no timer behind.

import {
  BOOTSTRAP_DEADLINE_MS,
  DEADLINE_EXPIRED,
  settleByDeadline,
} from '@/context/gateway-provider';

declare const __dirname: string;

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as { readFileSync(path: string, encoding: string): string };

describe('the bootstrap read chain is bounded (BOOT-1)', () => {
  test('a read that never settles is abandoned at the deadline', async () => {
    jest.useFakeTimers();
    try {
      const never = new Promise<string>(() => undefined);
      const settled = settleByDeadline(never, BOOTSTRAP_DEADLINE_MS);

      await jest.advanceTimersByTimeAsync(BOOTSTRAP_DEADLINE_MS);

      await expect(settled).resolves.toBe(DEADLINE_EXPIRED);
    } finally {
      jest.useRealTimers();
    }
  });

  test('work that answers first wins, and its timer is cleared', async () => {
    jest.useFakeTimers();
    try {
      const settled = settleByDeadline(Promise.resolve('loaded'), BOOTSTRAP_DEADLINE_MS);
      await expect(settled).resolves.toBe('loaded');
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  test('the mount effect bounds `bootstrap()` and mounts on expiry', () => {
    const src = nodeFs
      .readFileSync([__dirname, '..', 'src', 'context', 'gateway-provider.tsx'].join(SEP), 'utf8')
      .replace(/\r\n/g, '\n');
    // Wrapped, not bare `void bootstrap()`: an expiry mounts the app with what
    // has loaded and names the timeout instead of holding the splash forever.
    expect(src).toContain('void settleByDeadline(bootstrap(), BOOTSTRAP_DEADLINE_MS)');
    const effect = src.slice(src.indexOf('void settleByDeadline(bootstrap()'));
    expect(effect).toContain('if (settled !== DEADLINE_EXPIRED) return;');
    expect(effect).toContain('setIsBootstrapped(true)');
  });
});
