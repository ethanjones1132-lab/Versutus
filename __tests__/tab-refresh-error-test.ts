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

function readGatewayStatus(): string {
  return readSource(['src', 'components', 'gateway', 'gateway-status-section.tsx']);
}

function onRefreshBody(src: string): string {
  const match = src.match(/const onRefresh = async \(\) => \{[\s\S]*?\n  \};/);
  expect(match).not.toBeNull();
  return match![0];
}

const REFRESH_STATE = "const [refreshError, setRefreshError] = useState<string | null>(null);";

// A pull-to-refresh folds every rejection into `undefined` and then ends the
// spinner unconditionally, so the operator sees the refresh "succeed" on a
// failed read. Each of the two tabs and the Gateway status surface capture the refusal, clear
// it on the next success, and surface it below the header as the repo's
// ErrorCard — while the 400 ms spinner hold and the reload-signal bumps stay.
describe('tab pull-to-refresh failure is surfaced', () => {
  test.each([
    ['activity', readActivity],
    ['Gateway status', readGatewayStatus],
  ])('%s declares a refreshError state', (_name, read) => {
    expect(read()).toContain(REFRESH_STATE);
  });

  test.each([
    ['activity', readActivity],
    ['Gateway status', readGatewayStatus],
  ])('%s onRefresh captures the rejection instead of swallowing it', (_name, read) => {
    const body = onRefreshBody(read());
    expect(body).not.toMatch(/\.catch\(\(\) => undefined\)/);
    expect(body).toMatch(/setRefreshError\(/);
    expect(body).toMatch(/setRefreshError\(null\)/);
  });

  test.each([
    ['activity', readActivity],
    ['Gateway status', readGatewayStatus],
  ])('%s renders an ErrorCard gated on refreshError', (_name, read) => {
    const src = read();
    expect(src).toMatch(/refreshError \? \(\s*<ErrorCard/);
    expect(src).toContain('onDismiss={() => setRefreshError(null)}');
    expect(src).toContain('onRetry={() => void onRefresh()}');
  });

  test('the Activity notice renders below the title row and above the runs entry card', () => {
    const src = readActivity();
    const titleAt = src.indexOf('title="Activity"');
    const errorAt = src.indexOf('refreshError ? (');
    const entryAt = src.indexOf('<ActivityPage');
    expect(titleAt).toBeGreaterThanOrEqual(0);
    expect(errorAt).toBeGreaterThan(titleAt);
    expect(entryAt).toBeGreaterThan(errorAt);
  });

  test('the Runs page no longer has a refresh notice', () => {
    const src = readRuns();
    expect(src).toContain('<Redirect href="/routines" />');
    expect(src).not.toContain('refreshError');
  });

  test('the Gateway status notice stays below the page title and before the dashboard', () => {
    const src = readGatewayStatus();
    const errorAt = src.indexOf('refreshError ? (');
    const dashAt = src.indexOf('<GatewayHomeDashboard');
    expect(errorAt).toBeGreaterThanOrEqual(0);
    expect(dashAt).toBeGreaterThan(errorAt);
    const page = readSource(['src', 'components', 'gateway', 'gateways-page.tsx']);
    expect(page.indexOf('<GateLine')).toBeGreaterThan(page.indexOf('refreshError ? ('));
    expect(page.indexOf('refreshError ? (')).toBeGreaterThan(page.indexOf('<PageTop'));
  });

  test('Activity and Gateway status keep the 400 ms minimum spinner hold', () => {
    for (const read of [readActivity, readGatewayStatus]) {
      expect(onRefreshBody(read())).toContain('400 - elapsed');
    }
  });

  test('Activity refreshes the day after the approvals inbox read', () => {
    const body = onRefreshBody(readActivity());
    expect(body).toContain('await refreshPendingApprovals();');
    expect(body).toContain('void day.refresh();');
    expect(body).not.toContain('setRoutinesReloadSignal');
  });

  test('Runs no longer bumps a reload signal', () => {
    expect(readRuns()).not.toContain('setRunsReloadSignal');
  });

  test('Gateway status still folds reloadHistory into the same refresh', () => {
    expect(onRefreshBody(readGatewayStatus())).toContain('reloadHistory()');
  });
});
