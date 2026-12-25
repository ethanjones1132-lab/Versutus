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

const readRootLand = () => readSource(['src', 'app', '(tabs)', 'index.tsx']);
const readHome = () => readSource(['src', 'app', '(tabs)', 'home.tsx']);
const readTabsLayout = () => readSource(['src', 'app', '(tabs)', '_layout.tsx']);
const readChatScreen = () => readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
const readTerminal = () => readSource(['src', 'components', 'tools', 'tools-page.tsx']);
const readDrawerContent = () => readSource(['src', 'components', 'nav', 'side-drawer-content.tsx']);

/**
 * Contract test for navigation (CHARTER / visual-direction, amended
 * 2026-12-22): Chat is the root land, the bottom tabs are our own bar, the drawer holds
 * your Bots, Council, Runs, Usage, settings + thin Gate status, and deep links to the
 * former tab destinations stay named. `/home` is a compatibility redirect,
 * not a user-facing destination.
 */
describe('Navigation — Chat root, our own tabs, side drawer', () => {
  test('the index route hands / to Chat instead of the old dashboard', () => {
    const src = readRootLand();
    expect(src).toContain("from 'expo-router'");
    expect(src).toContain('<Redirect');
    expect(src).toContain('href="/chat"');
    expect(src).not.toContain('GatewayHomeDashboard');
    expect(src).not.toContain('ScreenHeader');
  });

  test('/home redirects to Chat and the retained status surface lives in Gateways', () => {
    const src = readHome();
    expect(src).toContain("from 'expo-router'");
    expect(src).toContain('<Redirect href="/chat" />');
    const settings = readSource(['src', 'app', 'gateway', 'settings.tsx']);
    expect(settings).toContain('<GatewayCard />');
    expect(settings).toContain('href="/gateway/setup"');
    const setup = readSource(['src', 'app', 'gateway', 'setup.tsx']);
    expect(setup).toContain('<GatewaysPage');
  });

  test('the (tabs) layout is a Drawer, with no platform tab bar', () => {
    const src = readTabsLayout();
    expect(src).toContain("from 'expo-router/drawer'");
    expect(src).toContain('<Drawer');
    expect(src).toContain('initialRouteName="chat"');
    expect(src).toContain('SideDrawerContent');
    expect(src).not.toContain('NativeTabs');
    expect(src).not.toContain('NativeTabs.Trigger');
  });

  test('drawer keeps Chat/Activity/Tools and hides the legacy /home route', () => {
    const src = readTabsLayout();
    for (const name of ['chat', 'bots', 'activity', 'terminal', 'home']) {
      expect(src).toContain(`name="${name}"`);
    }
    // `/home` remains registered only so legacy links can redirect to Chat.
    expect(src).toMatch(/name="home"[\s\S]*drawerItemStyle:\s*\{\s*display:\s*'none'/);
    expect(readHome()).toContain('<Redirect href="/chat" />');
  });

  test('drawer content lists what the tabs do not: Council, Routines, Usage, settings, and Gate status', () => {
    const src = readDrawerContent();
    expect(src).toContain("href: '/council'");
    expect(src).toContain("href: '/routines'");
    expect(src).toContain("href: '/usage'");
    for (const tab of ['/chat', '/activity', '/terminal']) expect(src).not.toContain(`href: '${tab}'`);
    expect(src).toContain("href: '/gateway/settings'");
    expect(src).toContain("go('/gateway/setup')");
    // The PC line itself is drawn by the drawer's foot.
    const foot = readSource(['src', 'components', 'nav', 'drawer-foot.tsx']);
    expect(foot).toContain('Gate status');
    expect(foot).toContain('statusLabel(status)');
    expect(src).not.toContain("go('/home')");
  });

  test('selected chrome never falls back to metallic gold', () => {
    const src = readTabsLayout();
    expect(src).not.toContain('Palette.gold');
    expect(src).not.toContain('#D4AF37');
    const drawer = readDrawerContent();
    expect(drawer).not.toContain('Palette.gold');
    expect(drawer).not.toContain('#D4AF37');
  });

  test('the Chat and Tools Gateway doors open Gateway settings, never Home', () => {
    expect(readChatScreen()).toContain("onGateways={() => router.push('/gateway/setup' as Href)}");
    expect(readTerminal()).toContain("onGateways={() => router.push('/gateway/setup')}");
    expect(readChatScreen()).not.toContain("router.replace('/home')");
    expect(readTerminal()).not.toContain("router.replace('/home')");
    expect(readChatScreen()).not.toContain("router.replace('/')}");
    expect(readTerminal()).not.toContain("router.replace('/')}");
  });
});
