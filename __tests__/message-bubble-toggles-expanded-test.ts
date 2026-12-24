declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readMessageBubbleSource(): string {
  return nodeFs.readFileSync(
    [__dirname, '..', 'src', 'components', 'chat', 'message-bubble.tsx'].join(SEP),
    'utf8',
  );
}

// The raw toggle flips `setRawOpen`, which gates the raw card; it must say
// whether the card is open. (The old tools/thinking toggle is now the work
// thread, one button that opens a sheet; reply-view-test covers it.)
describe('MessageBubble raw toggle screen-reader state', () => {
  test('the raw PressableScale declares accessibilityState.expanded bound to rawOpen', () => {
    const src = readMessageBubbleSource();
    // The raw toggle block must carry an accessibilityState prop whose
    // expanded value mirrors `rawOpen` — the same value that already drives
    // the caption ternary and the raw card gate.
    expect(src).toMatch(
      /<PressableScale[\s\S]*?accessibilityState=\{\{\s*expanded:\s*rawOpen\s*\}\}[\s\S]*?style=\{styles\.rawButton\}/,
    );
  });

  test('the toggle declares accessibilityRole="button"', () => {
    const src = readMessageBubbleSource();
    const roles = src.match(/accessibilityRole="button"/g) ?? [];
    expect(roles.length).toBeGreaterThanOrEqual(1);
  });

  test('the toggle keeps a text-mirroring accessibilityLabel and caption', () => {
    const src = readMessageBubbleSource();
    expect(src).toContain("accessibilityLabel={rawOpen ? 'Hide raw' : 'Raw'}");
    expect(src).toContain("{rawOpen ? 'Hide raw' : 'Raw'}");
  });

  test('the gated card and the plain state flip stay', () => {
    const src = readMessageBubbleSource();
    expect(src).toMatch(/\{rawOpen \? \([\s\S]*?styles\.rawCard/);
    expect(src).toContain('onPress={() => setRawOpen((open) => !open)}');
  });

  test('the interrupted Resume control stays byte-identical', () => {
    const src = readMessageBubbleSource();
    // Resume (interrupted) is a separate action pair (interrupted send
    // again); the expanded change must not touch it.
    expect(src).toMatch(/\{isInterrupted && onResume \? \([\s\S]*?style=\{styles\.actionButton\}/);
    expect(src).toContain('{interruptedSendAgainLabel()}');
  });

  test('accessibilityState.expanded appears exactly once', () => {
    const src = readMessageBubbleSource();
    const carriers = src.match(/accessibilityState=\{\{\s*expanded:/g) ?? [];
    expect(carriers).toHaveLength(1);
  });

});
