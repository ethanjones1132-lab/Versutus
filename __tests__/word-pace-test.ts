// Words arrive at a steady pace, cut only where reading can stop.

import { dueBy, nextShown, snapCut } from '@/lib/chat/word-pace';

/** Seconds of 50 ms ticks, from nothing, with `total` waiting. */
const after = (ms: number, total: number) => {
  let shown = 0;
  for (let t = 0; t < ms; t += 50) shown = nextShown({ shown }, total, 50, false);
  return shown;
};

describe('the pace', () => {
  test('is never slower than 60 or faster than 600 characters a second', () => {
    expect(nextShown({ shown: 0 }, 10, 100, false)).toBe(6);
    expect(nextShown({ shown: 0 }, 480, 100, false)).toBe(60);
  });

  test('is faster the more is waiting', () => {
    expect(nextShown({ shown: 0 }, 250, 100, false)).toBeGreaterThan(nextShown({ shown: 0 }, 100, 100, false));
  });

  test('never passes the text, and a short answer arrives within 0.8 s', () => {
    expect(after(800, 40)).toBe(40);
    expect(nextShown({ shown: 39 }, 40, 1000, false)).toBe(40);
  });

  test('a burst too big to read in time is caught up to within 0.8 s of 600 a second', () => {
    expect(5000 - nextShown({ shown: 0 }, 5000, 50, false)).toBeLessThanOrEqual(480);
  });

  test('when the reply ends everything is there', () => {
    expect(nextShown({ shown: 3 }, 5000, 50, true)).toBe(5000);
  });

  test('anything that arrived 0.8 s ago is due', () => {
    const arrivals = [{ at: 0, total: 100 }, { at: 500, total: 300 }, { at: 900, total: 400 }];
    expect(dueBy(arrivals, 799)).toBe(0);
    expect(dueBy(arrivals, 800)).toBe(100);
    expect(dueBy(arrivals, 1300)).toBe(300);
  });
});

describe('where a cut may fall', () => {
  test('never inside a word', () => {
    expect(snapCut('Most of it was paper', 6)).toBe(5);
    expect(snapCut('Most of it', 7)).toBe(7);
    expect(snapCut('Most of it', 10)).toBe(10);
  });

  test('never inside an emoji, a flag or an accented letter', () => {
    const family = '👨‍👩‍👧';
    const long = 'x'.repeat(30);
    for (const text of [long + family, long + '🇺🇸', long + '👍🏽', long + 'é']) {
      for (let cut = 31; cut < text.length; cut += 1) expect(snapCut(text, cut)).toBe(30);
    }
  });

  test('never inside a link', () => {
    const text = 'See [the full report](https://example.com/a/very/long/path) now';
    for (let cut = 5; cut < text.indexOf(' now'); cut += 1) expect(snapCut(text, cut)).toBe(4);
    expect(snapCut(text, text.indexOf(' now'))).toBe(text.indexOf(' now'));
  });

  test('never inside a code fence marker', () => {
    const text = 'Run:\n```typescript\nconst a = 1;\n```\n';
    const open = text.indexOf('```');
    for (let cut = open + 1; cut < text.indexOf('const'); cut += 1) expect(snapCut(text, cut)).toBe(open);
    const close = text.lastIndexOf('```');
    for (let cut = close + 1; cut < close + 3; cut += 1) expect(snapCut(text, cut)).toBe(close);
  });
});
