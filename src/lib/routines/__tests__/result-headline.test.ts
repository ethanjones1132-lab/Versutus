import { lately, resultTitle, usualSpan } from '@/lib/routines/result-copy';

describe('resultTitle', () => {
  test('a long first line gives its first sentence as the title and keeps the rest', () => {
    const answer = 'Nothing needed changing. All eleven Bots carry the **same** instructions, and none has drifted since this morning.\n\nMore.';
    expect(resultTitle({ name: 'Tidy', answer })).toEqual({
      title: 'Nothing needed changing.',
      body: 'All eleven Bots carry the **same** instructions, and none has drifted since this morning.\n\nMore.',
    });
  });

  test('marks that would be cut in half keep the answer whole', () => {
    const answer = `**Done. The rest${' of it'.repeat(20)}** is fine.`;
    expect(resultTitle({ name: 'Tidy', answer })).toEqual({ title: 'Tidy', body: answer });
  });

  test('a long line with no sentence end keeps the name', () => {
    const answer = 'word '.repeat(30).trim();
    expect(resultTitle({ name: 'Tidy', answer })).toEqual({ title: 'Tidy', body: answer });
  });

  test('an asked headline is the title and the rest stays in the body without the headline line', () => {
    expect(resultTitle({ name: 'Tidy', answer: 'Headline: Two orders shipped.\n\nThe rest of the report.' })).toEqual({
      title: 'Two orders shipped.',
      body: 'The rest of the report.',
    });
    expect(resultTitle({ name: 'Tidy', answer: '# Title\nHeadline: Two orders shipped.\nBody.' })).toEqual({
      title: 'Two orders shipped.',
      body: '# Title\nBody.',
    });
  });

  test('a could-not headline is the title and the rest stays in the body', () => {
    expect(resultTitle({ name: 'Tidy', answer: 'Could not do it: the store is closed.\nMore detail.' })).toEqual({
      title: 'the store is closed.',
      body: 'More detail.',
    });
  });
});

describe('lately', () => {
  const run = (id: string, from: number, minutes: number, failed = false) => ({ id, from, to: from + minutes * 60_000, failed });

  test('needs three timed runs', () => {
    expect(lately([run('a', 1, 2), run('b', 2, 2)])).toEqual({ bars: [], line: '' });
    expect(usualSpan([run('a', 1, 2), run('b', 2, 2)])).toBe('');
  });

  test('oldest first, with the usual time, the longest and what failed', () => {
    const runs = [run('c', 3, 9, true), run('a', 1, 2), run('b', 2, 4), { id: 'open', from: 4, to: 0, failed: false }];
    const said = lately(runs);
    expect(said.bars.map((bar) => bar.key)).toEqual(['a', 'b', 'c']);
    expect(said.line).toBe('Usually 4 min, 9 min at the longest. 1 did not finish');
    expect(usualSpan(runs)).toBe('4 min');
  });
});
