import { readFileSync } from 'node:fs';

// The Runs page owned a fleet spend wave. That page is gone. One Bot is read from its sheet.
const src = readFileSync('src/app/runs.tsx', 'utf8');

test('old Runs links open Routines and do not start a spend wave', () => {
  expect(src).toContain('<Redirect href="/routines" />');
  expect(src).not.toContain('readBotSpend');
  expect(src).not.toContain('requestedRunFocus');
});
