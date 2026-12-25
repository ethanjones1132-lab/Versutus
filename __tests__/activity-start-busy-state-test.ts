declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(rel: string[]): string {
  return nodeFs.readFileSync([__dirname, '..', ...rel].join(SEP), 'utf8').replace(/\r\n/g, '\n');
}

function readScreen(): string {
  return readSource(['src', 'app', 'runs.tsx']);
}

function readButton(): string {
  return readSource(['src', 'components', 'ui', 'Button.tsx']);
}

// The Start-a-run button left with the Runs page. Button still announces busy.
describe('activity start busy state', () => {
  test('the Runs page no longer starts a run', () => {
    const src = readScreen();
    expect(src).toContain('<Redirect href="/routines" />');
    expect(src).not.toContain('busy={starting}');
    expect(src).not.toContain('Run task');
  });

  test('Button spreads a defined-only busy half', () => {
    const src = readButton();
    expect(src).toContain('...(busy !== undefined ? { busy } : null)');
  });
});
