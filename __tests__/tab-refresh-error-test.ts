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

function readGatewaySetup(): string {
  return readSource(['src', 'app', 'gateway', 'setup.tsx']);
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
    ['runs', readRuns],
    ['Gateway status', readGatewayStatus],
  ])('%s declares a refreshError state', (_name, read) => {
    expect(read()).toContain(REFRESH_STATE);
  });

  test.each([
    ['activity', readActivity],
    ['runs', readRuns],
    ['Gateway status', readGatewayStatus],
  ])('%s onRefresh captures the rejection instead of swallowing it', (_name, read) => {
    const body = onRefreshBody(read());
    expect(body).not.toMatch(/\.catch\(\(\) => undefined\)/);
    expect(body).toMatch(/setRefreshError\(/);
    expect(body).toMatch(/setRefreshError\(null\)/);
  });

  test.each([
    ['activity', readActivity],
    ['runs', readRuns],
    ['Gateway status', readGatewayStatus],
  ])('%s renders an ErrorCard gated on refreshError', (_name, read) => {
    const src = read();
    expect(src).toMatch(/refreshError \? \(\s*<ErrorCard/);
    expect(src).toContain('onDismiss={() => setRefreshError(null)}');
    expect(src).toContain('onRetry={() => void onRefresh()}');
  });

  test('the Activity notice renders below the title row and above the runs entry card', () => {
    const src = readActivity();
    const titleAt = src.indexOf("title={allRoutines ? 'Routines' : 'Activity'}");
    const errorAt = src.indexOf('refreshError ? (');
    const entryAt = src.indexOf('<ActivityPage');
    expect(titleAt).toBeGreaterThanOrEqual(0);
    expect(errorAt).toBeGreaterThan(titleAt);
    expect(entryAt).toBeGreaterThan(errorAt);
  });

  test('the Runs notice renders below the title row and above the start card', () => {
    const src = readRuns();
    const headerAt = src.indexOf('<AppHeader');
    const listAt = src.lastIndexOf('<FlatList');
    const listHeaderAt = src.indexOf('const listHeader');
    const errorAt = src.indexOf('refreshError ? (');
    const startAt = src.indexOf('styles.startCard');
    // The page header owns the title above the list (the title moves out of
    // the list's header so it no longer scrolls), and the notice stays inside
    // that list header, above the start card.
    expect(headerAt).toBeGreaterThanOrEqual(0);
    expect(listAt).toBeGreaterThan(headerAt);
    expect(listHeaderAt).toBeGreaterThanOrEqual(0);
    expect(errorAt).toBeGreaterThan(listHeaderAt);
    expect(startAt).toBeGreaterThan(errorAt);
  });

  test('the Gateway status notice stays below the page title and before the dashboard', () => {
    const src = readGatewayStatus();
    const setup = readGatewaySetup();
    const headerAt = setup.indexOf('<AppHeader');
    const statusAt = setup.indexOf('<GatewayStatusSection');
    const errorAt = src.indexOf('refreshError ? (');
    const dashAt = src.indexOf('<GatewayHomeDashboard');
    expect(headerAt).toBeGreaterThanOrEqual(0);
    expect(statusAt).toBeGreaterThan(headerAt);
    expect(errorAt).toBeGreaterThanOrEqual(0);
    expect(dashAt).toBeGreaterThan(errorAt);
  });

  test('all three keep the 400 ms minimum spinner hold', () => {
    for (const read of [readActivity, readRuns, readGatewayStatus]) {
      expect(onRefreshBody(read())).toContain('400 - elapsed');
    }
  });

  test('Activity refreshes Today and Routines after the approvals inbox read', () => {
    const body = onRefreshBody(readActivity());
    expect(body).toContain('await refreshPendingApprovals();');
    expect(body).toContain('void day.refresh();');
    expect(body).toContain('setRoutinesReloadSignal((n) => n + 1);');
  });

  test('Runs still bumps the runs reload signal', () => {
    expect(onRefreshBody(readRuns())).toContain('setRunsReloadSignal((n) => n + 1);');
  });

  test('Gateway status still folds reloadHistory into the same refresh', () => {
    expect(onRefreshBody(readGatewayStatus())).toContain('reloadHistory()');
  });
});
