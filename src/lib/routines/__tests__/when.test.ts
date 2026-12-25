import { clearDraft, holdDraft, moveStep, takeDraft } from '@/lib/routines/edit-draft';
import {
  minuteStops,
  nextTimes,
  nextWords,
  whenFromCron,
  whenToCron,
  whenWords,
  type WhenChoice,
} from '@/lib/routines/when';

function roundTrip(choice: WhenChoice): WhenChoice {
  return whenFromCron(whenToCron(choice));
}

const weekdays: WhenChoice = { kind: 'days', days: [1, 2, 3, 4, 5], hour: 18, minute: 0 };
const friday: WhenChoice = { kind: 'days', days: [5], hour: 17, minute: 0 };
const daily: WhenChoice = { kind: 'days', days: [0, 1, 2, 3, 4, 5, 6], hour: 8, minute: 0 };

describe('when', () => {
  it('round-trips days and a time, including an odd minute', () => {
    expect(roundTrip(weekdays)).toEqual(weekdays);
    expect(roundTrip(friday)).toEqual(friday);
    expect(roundTrip(daily)).toEqual(daily);
    expect(roundTrip({ kind: 'days', days: [0, 6], hour: 7, minute: 7 })).toEqual({
      kind: 'days',
      days: [0, 6],
      hour: 7,
      minute: 7,
    });
    expect(roundTrip({ kind: 'days', days: [1, 3, 5], hour: 9, minute: 15 })).toEqual({
      kind: 'days',
      days: [1, 3, 5],
      hour: 9,
      minute: 15,
    });
    expect(whenToCron(weekdays)).toBe('0 18 * * 1-5');
    expect(whenToCron(friday)).toBe('0 17 * * 5');
    expect(whenToCron(daily)).toBe('0 8 * * *');
    expect(whenToCron({ kind: 'days', days: [1, 3, 5], hour: 9, minute: 15 })).toBe('15 9 * * 1,3,5');
  });

  it('round-trips every few hours and every 15 or 30 minutes', () => {
    for (const count of [1, 2, 3, 4, 6, 8, 12]) {
      const choice: WhenChoice = { kind: 'every', count, unit: 'hours' };
      expect(roundTrip(choice)).toEqual(choice);
    }
    expect(roundTrip({ kind: 'every', count: 15, unit: 'minutes' })).toEqual({ kind: 'every', count: 15, unit: 'minutes' });
    expect(roundTrip({ kind: 'every', count: 30, unit: 'minutes' })).toEqual({ kind: 'every', count: 30, unit: 'minutes' });
    expect(whenFromCron('0 * * * *')).toEqual({ kind: 'every', count: 1, unit: 'hours' });
    expect(whenFromCron('0 */1 * * *')).toEqual({ kind: 'every', count: 1, unit: 'hours' });
    expect(whenToCron({ kind: 'every', count: 1, unit: 'hours' })).toBe('0 * * * *');
    expect(whenToCron({ kind: 'every', count: 2, unit: 'hours' })).toBe('0 */2 * * *');
    expect(whenToCron({ kind: 'every', count: 30, unit: 'minutes' })).toBe('*/30 * * * *');
  });

  it('keeps any other schedule as its own text', () => {
    expect(whenFromCron('15 9 1 * *')).toEqual({ kind: 'text', text: '15 9 1 * *' });
    expect(whenToCron({ kind: 'text', text: '15 9 1 * *' })).toBe('15 9 1 * *');
    expect(whenFromCron('30 * * * *')).toEqual({ kind: 'text', text: '30 * * * *' });
    expect(whenToCron({ kind: 'tap' })).toBeNull();
    expect(whenFromCron(null)).toEqual({ kind: 'tap' });
  });

  it('speaks the words from the picture', () => {
    expect(whenWords({ kind: 'tap' }, true)).toBe('When you tap');
    expect(whenWords(weekdays, true)).toBe('Weekdays at 6:00 PM');
    expect(whenWords(friday, true)).toBe('Fridays at 5:00 PM');
    expect(whenWords(daily, true)).toBe('Every day at 8:00 AM');
    expect(whenWords(daily, false)).toBe('Every day at 8:00');
    expect(whenWords({ kind: 'every', count: 1, unit: 'hours' }, true)).toBe('Every hour');
    expect(whenWords({ kind: 'every', count: 2, unit: 'hours' }, true)).toBe('Every 2 hours');
    expect(whenWords({ kind: 'every', count: 30, unit: 'minutes' }, true)).toBe('Every 30 minutes');
    expect(whenWords({ kind: 'text', text: '15 9 1 * *' }, true)).toBe('15 9 1 * *');
  });

  it('names the next two times', () => {
    const thursday = new Date(2026, 5, 18, 9, 41);
    expect(nextWords(whenToCron(weekdays), thursday, true)).toBe('Next: today at 6:00 PM, then Friday');
    expect(nextWords('*/30 * * * *', thursday, true)).toBe('Next: today at 10:00 AM, then 10:30 AM');
    expect(nextTimes('0 18 * * 1-5', thursday, 2)).toHaveLength(2);
  });

  it('keeps an odd minute on the wheel and steps the rest by five', () => {
    expect(minuteStops(0)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
    expect(minuteStops(7)).toEqual([0, 5, 7, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
  });
});

describe('edit draft', () => {
  it('moves a step up or down and stops at the ends', () => {
    expect(moveStep(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveStep(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(moveStep(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'b', 'c']);
  });

  it('keeps a draft for the same routine and drops it when asked', () => {
    holdDraft({ key: 'gate:1', name: 'Ship a change', dirty: true });
    expect(takeDraft('gate:1')?.name).toBe('Ship a change');
    expect(takeDraft('gate:2')).toBeNull();
    clearDraft('gate:1');
    expect(takeDraft('gate:1')).toBeNull();
  });
});
