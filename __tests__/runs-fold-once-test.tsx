import { readFileSync } from 'node:fs';

// The Runs page folded each read once. That page is gone. Old links redirect.
const src = readFileSync('src/app/runs.tsx', 'utf8');

test('old Runs links open Routines', () => {
  expect(src).toContain('<Redirect href="/routines" />');
  expect(src).not.toContain('Start a run');
  expect(src).not.toContain('readBotSpend');
});
