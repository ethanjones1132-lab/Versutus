declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(name: string): string {
  return nodeFs
    .readFileSync([__dirname, '..', 'src', 'components', 'gateway', name].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

// The readiness line is the only place the operator reads WHY a provider is not
// ready. The row says the state in a word; the whole reason is in the sheet the
// row opens, never clipped.
describe('provider readiness reason', () => {
  test('the row hands the full readiness message to its sheet', () => {
    expect(readSource('provider-card.tsx')).toContain("snapshot.readiness.message ?? ''");
  });

  test('the sheet draws it with no line clamp', () => {
    const src = readSource('sheet-about.tsx');
    expect(src).toContain('{line}');
    expect(src).not.toContain('numberOfLines');
  });
});
