import { clockHours, jobWords, suggestedName } from '@/lib/routines/sentence';

describe('a routine as a sentence', () => {
  test('a job reads on from the Bot\'s name', () => {
    expect(jobWords('Check the overnight builds and tell me what broke.')).toBe('check the overnight builds and tell me what broke');
    expect(jobWords('CI: read the last run')).toBe('CI: read the last run');
    expect(jobWords('Tidy the notes\nKeep the old ones.')).toBe('tidy the notes…');
    const long = jobWords(`Read ${'every open pull request '.repeat(8)}`);
    expect(long.length).toBeLessThanOrEqual(97);
    expect(long.endsWith('…')).toBe(true);
  });

  test('an unnamed one is called after what it does', () => {
    expect(suggestedName('check the overnight builds and tell me what broke')).toBe('Check the overnight builds');
    expect(suggestedName('Summarise yesterday\'s sales, then post them')).toBe('Summarise yesterday\'s sales');
    expect(suggestedName('read through absolutely everything written in the workspace').length).toBeLessThanOrEqual(36);
    expect(suggestedName('  ')).toBe('');
  });

  test('its runs sit on the clock', () => {
    expect(clockHours({ kind: 'days', days: [1], hour: 8, minute: 30 })).toEqual([8.5]);
    expect(clockHours({ kind: 'every', count: 6, unit: 'hours' })).toEqual([0, 6, 12, 18]);
    expect(clockHours({ kind: 'every', count: 30, unit: 'minutes' })).toHaveLength(48);
    expect(clockHours({ kind: 'tap' })).toEqual([]);
  });
});
