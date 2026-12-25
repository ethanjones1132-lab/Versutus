import { keyAction, columnsFor, shouldConfirm } from '@/lib/tools/key-actions';
test('press, hold, unread and missing actions do not start overlapping jobs', () => {
  expect(keyAction({})).toBe('run');
  expect(keyAction({ editing: true })).toBe('edit');
  expect(keyAction({ missing: true })).toBe('edit');
  expect(keyAction({ running: true })).toBe('open');
  expect(keyAction({ unread: true })).toBe('open');
  expect(columnsFor(2)).toBe(1);
  expect(columnsFor(1)).toBe(2);
});
test('risky edits default to confirmation until deliberately turned off', () => {
  expect(shouldConfirm('git push --force', undefined)).toBe(true);
  expect(shouldConfirm('git push --force', false)).toBe(false);
});
