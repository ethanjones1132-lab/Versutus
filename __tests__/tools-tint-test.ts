import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');

test('what is left of the old violet in Tools takes the front Bot’s light', () => {
  const terminal = read('src/components/tools/terminal-full.tsx');
  expect(terminal).not.toContain('color="accent"');
  expect(terminal).toContain('color={lit.from}');
  expect(terminal).toContain("colors={{ fill: 'transparent', ink: lit.from }}");
  expect(terminal).toContain('tint={lit.from}');
  expect(read('src/components/terminal/full-terminal.tsx')).not.toContain('color="accent" style={styles.keyLabel}>{history');
  expect(read('src/components/tools/deck.tsx')).not.toContain('<Text color="accent">');
  expect(read('src/components/tools/files-section.tsx')).toContain("colors={{ fill: 'transparent', ink: tone.from }}");
});

test('adding a folder looks like the other Tools sheets', () => {
  const sheet = read('src/components/tools/button-sheet.tsx');
  const add = sheet.slice(sheet.indexOf('export function AddFolder'), sheet.indexOf('function Toggle'));
  expect(add).toContain('style={field}');
  expect(add).toContain('<BigButton');
  expect(add).not.toContain('<Button');
});
