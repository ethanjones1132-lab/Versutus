import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Every "are you sure" opened from Tools keeps its way out quiet, not violet.
test.each(['use-discard-guard', 'button-sheet', 'files-section', 'terminal-full', 'workflow-list'])(
  '%s asks for the quiet cancel on each of its confirmations',
  (name) => {
    const source = readFileSync(join(__dirname, '..', 'src', 'components', 'tools', `${name}.tsx`), 'utf8');
    const sheets = source.split('<ConfirmSheet').slice(1);
    expect(sheets.length).toBeGreaterThan(0);
    for (const sheet of sheets) expect(sheet.split('/>')[0]).toMatch(/\bquiet\b/);
  },
);

test('the quiet cancel is light text on the quiet grey fill', () => {
  const source = readFileSync(join(__dirname, '..', 'src', 'components', 'ui', 'ConfirmSheet.tsx'), 'utf8');
  expect(source).toContain("{ fill: '#ffffff12', ink: '#F5F7FA' }");
  expect(source).toContain('colors={QUIET}');
});
