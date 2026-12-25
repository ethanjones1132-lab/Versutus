declare const __dirname: string;
const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readActivitySource(): string {
  // The file is CRLF on disk; normalize so the lookups below are line-ending
  // independent.
  return nodeFs
    .readFileSync([__dirname, '..', 'src', 'app', 'runs.tsx'].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

function readCronTabSource(): string {
  return nodeFs
    .readFileSync([__dirname, '..', 'src', 'app', '(tabs)', 'activity.tsx'].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

describe('the Runs list is gone', () => {
  const src = readActivitySource();

  test('old Runs links redirect and do not window a run list', () => {
    expect(src).toContain('<Redirect href="/routines" />');
    expect(src).not.toContain('<FlatList');
    expect(src).not.toContain('RunCard');
  });

  test('Activity keeps the day and refreshes it', () => {
    const tab = readCronTabSource();
    expect(tab).toContain('<ActivityPage');
    expect(tab).not.toContain('<RoutinesSection');
    expect(tab).toContain('void day.refresh();');
    expect(tab).not.toContain('reloadSignal={routinesReloadSignal}');
    expect(tab).not.toContain('<CronSection');
  });
});
