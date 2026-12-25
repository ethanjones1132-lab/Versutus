declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};
const source = (...parts: string[]) =>
  nodeFs.readFileSync([__dirname, '..', 'src', 'components', ...parts].join(SEP), 'utf8');

// Web only: a field inside a drawn pill drops the browser's own focus ring.
test('the composer and the search pill share one bare field rule', () => {
  expect(source('ui', 'bare-field.ts')).toContain("outlineStyle: 'none'");
  for (const file of [source('chat', 'chat-composer.tsx'), source('chat', 'find-pill.tsx')]) {
    expect(file).toContain("from '@/components/ui/bare-field'");
    expect(file).toContain('BARE_FIELD_ON_WEB');
    expect(file).not.toContain('outlineStyle');
  }
});
