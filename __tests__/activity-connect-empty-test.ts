declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(rel: string[]): string {
  return nodeFs
    .readFileSync([__dirname, '..', ...rel].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

function readActivity(): string {
  return readSource(['src', 'app', '(tabs)', 'activity.tsx']);
}

function readRuns(): string {
  return readSource(['src', 'app', 'runs.tsx']);
}

// The Runs empty states left with that page. Old links redirect to Routines.
describe('the Runs page is a redirect', () => {
  test('old Runs links open Routines and carry no empty state', () => {
    const src = readRuns();
    expect(src).toContain('<Redirect href="/routines" />');
    expect(src).not.toContain('<EmptyState');
    expect(src).not.toContain('Start a run');
  });

  test('Activity leaves gateway selection on Fleet while keeping Today', () => {
    const src = readActivity();
    expect(src).toContain('<ActivityPage');
    expect(src).not.toContain('<RoutinesSection');
    expect(src).not.toContain('<AgentTargets');
    expect(src).not.toContain('connectGateway(');
  });

  test('the weekly opt-in lives on This week', () => {
    const src = readSource(['src', 'components', 'bots', 'this-week.tsx']);
    expect(src).toContain('WEEKLY_REPORT_OPT_IN_LABEL');
    expect(src).toContain('No runs on this phone yet.');
  });
});
