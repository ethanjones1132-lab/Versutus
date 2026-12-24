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

// The card's two expand toggles are gone: nothing on the row is clipped behind
// a control, so there is no expanded state to announce.
describe('environment row has one control', () => {
  test('no toggle or overflow button is left to announce', () => {
    const src = readSource('environment-card.tsx');
    expect(src).not.toContain('PressableScale');
    expect(src).not.toContain('numberOfLines');
    expect(src.match(/<RowGroupRow/g)).toHaveLength(1);
  });
});
