declare const __dirname: string;
const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readFile(relative: string): string {
  return nodeFs.readFileSync([__dirname, '..', ...relative.split('/')].join(SEP), 'utf8');
}

describe('approval sheet is scrollable on short phones', () => {
  test('the request scrolls and gives way, with Approve/Deny whole in the footer', () => {
    const src = readFile('src/components/chat/approval-sheet.tsx');
    expect(src).toContain('keyboardShouldPersistTaps="handled"');
    expect(src).toContain('showsVerticalScrollIndicator={false}');
    expect(src).toContain('contentContainerStyle={styles.scroll}');
    expect(src).toContain('body: { flexGrow: 0, flexShrink: 1 }');
    const footerIdx = src.indexOf('footer={');
    const scrollIdx = src.indexOf('<ScrollView');
    for (const label of ['label="Deny"', 'label="Approve"']) {
      expect(src.indexOf(label)).toBeGreaterThan(footerIdx);
      expect(src.indexOf(label)).toBeLessThan(scrollIdx);
    }
  });

  test('approval-sheet imports ScrollView from react-native', () => {
    const src = readFile('src/components/chat/approval-sheet.tsx');
    expect(src).toMatch(/import[^;]*ScrollView[^;]*from 'react-native'/);
  });

  test('approval-sheet keeps header outside the ScrollView (fixed header)', () => {
    const src = readFile('src/components/chat/approval-sheet.tsx');
    expect(src).toContain('wants to run this on your PC');
    const baseIdx = src.indexOf('<BaseSheet');
    const scrollIdx = src.indexOf('<ScrollView');
    expect(scrollIdx).toBeGreaterThan(baseIdx);
  });
});
