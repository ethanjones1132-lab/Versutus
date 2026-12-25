import { readFileSync } from 'node:fs';

// Two Start presses used to be guarded on the Runs page. That page is gone.
const src = readFileSync('src/app/runs.tsx', 'utf8');

test('old Runs links open Routines', () => {
  expect(src).toContain('<Redirect href="/routines" />');
  expect(src).not.toContain('Start a run');
  expect(src).not.toContain('sendChatInput');
});
