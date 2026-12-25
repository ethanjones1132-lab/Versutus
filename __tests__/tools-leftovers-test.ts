import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');

test('the Tools header stays clear while the page scrolls, as on Bots', () => {
  const page = read('src/components/tools/tools-page.tsx');
  expect(page).not.toContain('scrolled={scrolled}');
  expect(page).not.toContain('useHeaderScrolled');
});

test('the shorter words and the plain End shell', () => {
  expect(read('src/components/tools/tools-page.tsx')).toContain("router.push('/routines')");
  expect(read('src/components/tools/bot-tools.tsx')).toContain("'Bots pass a job along'");
  expect(read('src/components/tools/bot-tools.tsx')).toContain("'One question, every answer'");
  expect(read('src/components/tools/terminal-full.tsx')).toContain('title="End shell?"');
});
