declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readProviderCardSource(): string {
  return nodeFs
    .readFileSync([__dirname, '..', 'src', 'components', 'gateway', 'provider-card.tsx'].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

// The whole row opens the actions sheet; there is no separate overflow control.
describe('provider row opens the actions sheet', () => {
  test('the row press opens it and close clears it', () => {
    const src = readProviderCardSource();
    expect(src).toContain('onPress={() => setActionsVisible(true)}');
    expect(src).toMatch(/visible=\{actionsVisible\}/);
    expect(src).toMatch(/onClose=\{\(\) => setActionsVisible\(false\)\}/);
  });

  test('every action the card had is still handed to the sheet', () => {
    const src = readProviderCardSource();
    for (const name of ['onSetKey', 'onAuthorize', 'onCheck', 'onRefresh', 'onEnable', 'onRename', 'onDelete']) {
      expect(src).toContain(`props.${name}`);
    }
  });
});
