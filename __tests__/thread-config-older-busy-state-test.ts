declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(rel: string[]): string {
  return nodeFs.readFileSync([__dirname, '..', ...rel].join(SEP), 'utf8').replace(/\r\n/g, '\n');
}

function readSheet(): string {
  return readSource(['src', 'components', 'chat', 'bot-chats-sheet.tsx']);
}

// "Show older" holds a real in-flight boolean that swaps the label and disables
// the row; a screen reader has to hear it as busy too. The behaviour is in
// bot-chats-sheet-test.tsx.
describe('show-older busy state', () => {
  test('the Show-older row is busy and disabled on loadingOlderSessions', () => {
    const src = readSheet();
    expect(src).toContain("words={loadingOlderSessions ? 'Loading older…' : 'Show older'}");
    expect(src).toContain('busy={loadingOlderSessions}');
    expect(src).toContain('accessibilityState={busy === undefined ? undefined : { busy, disabled: busy }}');
  });
});
