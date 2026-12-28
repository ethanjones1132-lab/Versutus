import { canComment, patchLines, reviewMessage } from '@/lib/chat/review-comments';

const PATCH = [
  'diff --git a/src/app.ts b/src/app.ts',
  'index 1111111..2222222 100644',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -10,4 +10,4 @@ export function start() {',
  ' const name = "app";',
  '-const limit = 5;',
  '+const limit = 50;',
  ' run(limit);',
  '\\ No newline at end of file',
].join('\n') + '\n';

test('a patch reads as lines, numbered as each file numbers them', () => {
  const lines = patchLines(PATCH);
  expect(lines.map((line) => [line.kind, line.line ?? null])).toEqual([
    ['meta', null], ['meta', null], ['meta', null], ['meta', null],
    ['hunk', null],
    ['context', 10],
    ['removed', 11],
    ['added', 11],
    ['context', 12],
    ['meta', null],
  ]);
  expect(lines[6].text).toBe('const limit = 5;');
  expect(lines.filter(canComment).map((line) => line.index)).toEqual([5, 6, 7, 8]);
});

test('two hunks keep counting from their own headers', () => {
  const lines = patchLines('@@ -1,1 +1,2 @@\n a\n+b\n@@ -40,2 +41,1 @@\n-x\n y\n');
  expect(lines.filter(canComment).map((line) => [line.kind, line.line])).toEqual([
    ['context', 1], ['added', 2], ['removed', 40], ['context', 41],
  ]);
});

test('the comments become one message, in file and line order, with the line quoted', () => {
  const message = reviewMessage([
    { path: 'src/z.ts', index: 3, kind: 'added', line: 4, code: 'x()', words: 'Name this.' },
    { path: 'src/app.ts', index: 7, kind: 'added', line: 11, code: 'const limit = 50;', words: 'Make the limit a setting.' },
    { path: 'src/app.ts', index: 6, kind: 'removed', line: 11, code: 'const `old` = 5;', words: 'Why remove this?\nIt was used.' },
  ]);
  expect(message).toBe([
    'I read your changes. Please act on these comments:',
    '',
    "1. src/app.ts, line 11 (removed, old file): `const 'old' = 5;`",
    '   Why remove this?',
    '   It was used.',
    '2. src/app.ts, line 11 (added): `const limit = 50;`',
    '   Make the limit a setting.',
    '3. src/z.ts, line 4 (added): `x()`',
    '   Name this.',
  ].join('\n'));
});

test('a long line is cut in the quote, never in the comment', () => {
  const code = 'a'.repeat(400);
  const message = reviewMessage([{ path: 'f', index: 1, kind: 'context', line: 1, code, words: 'w'.repeat(300) }]);
  expect(message).toContain(`\`${'a'.repeat(159)}…\``);
  expect(message).toContain('w'.repeat(300));
});
