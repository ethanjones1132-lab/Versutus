declare const __dirname: string;
const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSheetSource(): string {
  return nodeFs
    .readFileSync(
      [__dirname, '..', 'src', 'components', 'chat', 'thread-config-sheet.tsx'].join(SEP),
      'utf8',
    )
    .replace(/\r\n/g, '\n');
}

const nodeFsRead = (file: string): string =>
  nodeFs.readFileSync([__dirname, '..', 'src', 'components', 'chat', file].join(SEP), 'utf8').replace(/\r\n/g, '\n');

describe('chat delete hint', () => {
  test('the delete action carries the destructive accessibilityHint', () => {
    // The held Delete arms an irreversible removal through a ConfirmSheet; the
    // hint names the consequence before the tap.
    expect(nodeFsRead('chat-actions.tsx')).toContain(
      "action === 'delete' ? 'Opens a confirmation, then deletes this chat from your PC.' : undefined",
    );
  });

  test('the only hint left in thread-config is a backend row’s version and capabilities', () => {
    // Model cards and section headers must not grow one.
    const src = readSheetSource();
    expect(src.match(/accessibilityHint=/g)).toHaveLength(1);
    expect(src).toContain('accessibilityHint={detail || undefined}');
  });
});
