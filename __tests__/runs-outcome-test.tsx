import { readFileSync } from 'node:fs';

// A run started on the Runs page used to report where it went. That page is gone.
const src = readFileSync('src/app/runs.tsx', 'utf8');

test('old Runs links open Routines', () => {
  expect(src).toContain('<Redirect href="/routines" />');
  expect(src).not.toContain('Start a run');
  expect(src).not.toContain('refreshError');
});
