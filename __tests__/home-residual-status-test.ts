declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(...parts: string[]): string {
  return nodeFs
    .readFileSync([__dirname, '..', ...parts].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

function legacyHomeRoute(): string {
  return readSource('src', 'app', '(tabs)', 'home.tsx');
}

function gatewayStatus(): string {
  return readSource('src', 'components', 'gateway', 'gateway-status-section.tsx');
}

function dashboard(): string {
  return readSource('src', 'components', 'gateway', 'gateway-home-dashboard.tsx');
}

// The charter retires Home as a destination. Its retained Gateway status
// surface keeps the metrics, Diagnostics, and connection actions in Settings.
describe('Home is retired; Gateway status remains under Settings', () => {
  test('the legacy /home route replaces directly with Chat', () => {
    expect(legacyHomeRoute()).toContain('<Redirect href="/chat" />');
    expect(legacyHomeRoute()).not.toContain('GatewayHomeDashboard');
  });

  test('Gateway settings exposes the moved status surface and Settings entry', () => {
    const settings = readSource('src', 'app', 'gateway', 'settings.tsx');
    const setup = readSource('src', 'app', 'gateway', 'setup.tsx');
    expect(settings).toContain('title="Gateways"');
    expect(settings).toContain('href="/gateway/setup"');
    expect(setup).toContain("label: 'Status'");
    expect(setup).toContain('<GatewayStatusSection');
    expect(gatewayStatus()).toContain('<GatewayHomeDashboard');
  });

  test('the StatTile grid is gone — counts live on one flat status strip', () => {
    const src = dashboard();
    expect(src).not.toContain('StatTile');
    expect(src).not.toContain('statsGrid');
    expect(src).toContain('statusStrip');
    // The strip still reports every count the grid used to own, so the
    // memoized derivations keep a consumer (no dead-use lint, no lost glance).
    expect(src).toMatch(/style=\{styles\.statusStrip\}/);
    const strip = src.slice(src.indexOf('<View style={styles.statusStrip}>'), src.indexOf('<HomeBriefingCard />'));
    expect(strip).toBeDefined();
    expect(strip).toContain('gateways.length');
    expect(strip).toContain('activityRuns.length');
    expect(strip).toContain('activeRuns.length');
    expect(strip).toContain('capabilityCount');
    // The Nocturne status figures sit on a raised surface without a border.
    expect(src).toMatch(/statusStrip:[\s\S]*?backgroundColor: Palette\.backgroundElevated/);
    expect(src).toMatch(/statusStrip:[\s\S]*?borderRadius: Radius\.lg/);
  });

  test('the power-user panes stack behind one Diagnostics overflow', () => {
    const src = dashboard();
    const start = src.indexOf('<GlassCollapsible title="Diagnostics">');
    expect(start).toBeGreaterThan(-1);
    const end = src.indexOf('</GlassCollapsible>', start);
    expect(end).toBeGreaterThan(start);
    const block = src.slice(start, end);
    for (const needle of [
      '<HealthChecksPane',
      '<PairedDevicesPane',
      '<CapabilityHive',
      '<GatewayCapabilities',
      'Refresh features',
    ]) {
      expect(block).toContain(needle);
    }
    // They no longer render as loose top-level cards on the status surface.
    const outside = src.slice(0, start) + src.slice(end + '</GlassCollapsible>'.length);
    expect(outside).not.toContain('<HealthChecksPane');
    expect(outside).not.toContain('<PairedDevicesPane');
    expect(outside).not.toContain('<CapabilityHive');
    expect(outside).not.toContain('<GatewayCapabilities');
  });

  test('Gateway setup and status actions stay within reach under Settings > Gateways', () => {
    expect(legacyHomeRoute()).not.toContain("router.push('/gateway/settings')");
    const src = dashboard();
    // The formerly Home-only connect and chat actions remain in Gateway status.
    expect(src).toContain('onConnect={() => void retryAutoConnect()}');
    expect(src).toContain("onOpenChat={() => router.push('/chat')}");
    expect(src).toContain('label="Reconnect"');
    expect(src).toContain('Refresh features');
    expect(src).toContain('<PairingPanel');
    expect(src).toContain('<HealthChecksPane');
    expect(src).toContain('<PairedDevicesPane');
  });
});
