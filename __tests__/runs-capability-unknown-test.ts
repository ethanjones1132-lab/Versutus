import { readFileSync } from 'node:fs';

// The Runs empty states named an unread agent capability. That page is gone.
const src = readFileSync('src/app/runs.tsx', 'utf8');

test('old Runs links open Routines', () => {
  expect(src).toContain('<Redirect href="/routines" />');
  expect(src).not.toContain('Start a run');
  expect(src).not.toContain('Runs not offered');
});
