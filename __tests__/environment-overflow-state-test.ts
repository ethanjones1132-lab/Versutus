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

// The whole row opens the actions sheet; there is no separate overflow control.
describe('environment row opens the actions sheet', () => {
  test('the row press opens it and close clears it', () => {
    const src = readSource('environment-card.tsx');
    expect(src).toContain('onPress={() => setActionsVisible(true)}');
    expect(src).toMatch(/visible=\{actionsVisible\}/);
    expect(src).toMatch(/onClose=\{\(\) => setActionsVisible\(false\)\}/);
  });

  test('every action the card had is still handed to the sheet', () => {
    const src = readSource('environment-card.tsx');
    for (const name of ['onCheck', 'onStart', 'onStop', 'onRun', 'onEdit', 'onRemove']) {
      expect(src).toContain(`${name}={${name}}`);
    }
  });
});
