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

// The sandbox, root and bound providers are what the operator verifies before a
// run. They are in the sheet the agent's row opens, never clipped.
describe('environment config is readable whole', () => {
  test('the row hands policy, providers and budget to its sheet', () => {
    const src = readSource('environment-card.tsx');
    expect(src).toContain(
      '`${environment.workspacePolicy.defaultSandbox} · ${environment.workspacePolicy.defaultRoot}`',
    );
    expect(src).toContain("`Bound providers: ${environment.providerRefs.join(', ')}`");
    expect(src).toContain("'Uses its own credentials — no Gate provider bound.'");
    expect(src).toContain('environmentRunBudgetLine(environment)');
    expect(src).toContain("'Interactive operations require desktop presence.'");
  });
});
