import { goOnStep, resultOccasion, resultTitle, runningPace, spanWords, startedMs } from '@/lib/routines/result-copy';
import { strandLayout } from '@/lib/routines/strand';

const THREE = ['forge', 'echo', 'scout'] as const;

describe('strandLayout', () => {
  it('places three Bots where the picture places them', () => {
    const laid = strandLayout({ bots: THREE, width: 346 });
    expect(laid.height).toBe(118);
    expect(laid.scroll).toBe(false);
    expect(laid.figures.map((figure) => [figure.id, figure.x, figure.y, figure.size])).toEqual([
      ['forge', 42, 36, 68],
      ['echo', 139, 8, 68],
      ['scout', 236, 36, 68],
    ]);
    expect(laid.path).toBe('M76,70 C126,116 123,92 173,42 S224,120 270,70');
  });

  it('centres one Bot and draws no line', () => {
    const laid = strandLayout({ bots: ['forge'], width: 346 });
    expect(laid.figures).toEqual([{ id: 'forge', x: 139, y: 25, size: 68 }]);
    expect(laid.path).toBeNull();
    expect(laid.scroll).toBe(false);
  });

  it('sets two Bots on the outer places of the three', () => {
    const laid = strandLayout({ bots: ['forge', 'scout'], width: 346 });
    expect(laid.figures.map((figure) => [figure.x, figure.y, figure.size])).toEqual([
      [42, 36, 68],
      [236, 36, 68],
    ]);
    expect(laid.path).toBe('M76,70 C126,116 220,120 270,70');
  });

  it('scales the pictured strand so a narrow phone still holds it', () => {
    const laid = strandLayout({ bots: THREE, width: 276 });
    const scale = 276 / 346;
    expect(laid.figures[0]).toMatchObject({
      x: Math.round(42 * scale * 10) / 10,
      y: Math.round(36 * scale * 10) / 10,
      size: Math.round(68 * scale * 10) / 10,
    });
    expect(laid.figures[1].x).toBe(Math.round(139 * scale * 10) / 10);
    expect(laid.height).toBe(Math.round(118 * scale * 10) / 10);
  });

  it('puts four or more in one scrolling row at 48 dp', () => {
    const laid = strandLayout({ bots: ['a', 'b', 'c', 'd'], width: 346 });
    expect(laid.scroll).toBe(true);
    expect(laid.path).toBeNull();
    expect(laid.height).toBe(118);
    expect(laid.figures.map((figure) => [figure.x, figure.y, figure.size])).toEqual([
      [0, 35, 48],
      [64, 35, 48],
      [128, 35, 48],
      [192, 35, 48],
    ]);
  });

  it('shows the same Bot twice in a row only once', () => {
    expect(strandLayout({ bots: ['a', 'a', 'b'], width: 346 }).figures.map((figure) => figure.id)).toEqual(['a', 'b']);
    expect(strandLayout({ bots: ['a', 'b', 'a'], width: 346 }).figures).toHaveLength(3);
    expect(strandLayout({ bots: Array(8).fill('a'), width: 346 }).figures).toEqual([
      { id: 'a', x: 139, y: 25, size: 68 },
    ]);
  });
});

describe('result copy', () => {
  it('uses the answer’s first line as the title when it is under 80 characters', () => {
    expect(resultTitle({
      name: 'Morning briefing',
      answer: 'Two things need you today\n\nQuiet night. The relay stayed up.',
    })).toEqual({
      title: 'Two things need you today',
      body: 'Quiet night. The relay stayed up.',
    });
    expect(resultTitle({
      name: 'Morning briefing',
      answer: '# Two things need you today\nQuiet night.',
    }).title).toBe('Two things need you today');
  });

  it('keeps the routine’s name when the first line is long or missing', () => {
    const line = 'x'.repeat(80);
    expect(resultTitle({ name: 'Morning briefing', answer: `${line}\nRest` })).toEqual({
      title: 'Morning briefing',
      body: `${line}\nRest`,
    });
    expect(resultTitle({ name: 'Morning briefing' })).toEqual({ title: 'Morning briefing', body: '' });
  });

  it('names the step to go on from', () => {
    expect(goOnStep([{ status: 'done' }, { status: 'failed' }, { status: 'waiting' }])).toBe(2);
    expect(goOnStep([{ status: 'done' }, { status: 'stopped' }])).toBe(2);
    expect(goOnStep([{ status: 'done' }, { status: 'running' }, { status: 'waiting' }])).toBe(2);
    expect(goOnStep([{ status: 'done' }, { status: 'done' }])).toBe(2);
  });

  it('says how long it took, and how long a run has been going', () => {
    expect(spanWords(48_000)).toBe('48 s');
    expect(spanWords(6 * 60_000)).toBe('6 min');
    expect(spanWords(0)).toBe('0 s');
    const now = new Date(2026, 5, 15, 9, 41).getTime();
    const at = new Date(2026, 5, 15, 8, 0).getTime();
    expect(resultOccasion({ at, now, hour12: true, tookMs: 48_000 })).toBe('Today at 8:00 AM, took 48 s');
    expect(runningPace({ step: 2, total: 3, elapsedMs: 3 * 60_000 })).toBe('Step 2 of 3, 3 min so far');
    expect(startedMs({ startedAt: '2026-06-15T12:00:00.000Z', at: 2 })).toBe(Date.parse('2026-06-15T12:00:00.000Z'));
    expect(startedMs({ at: 2 })).toBe(0);
  });
});
