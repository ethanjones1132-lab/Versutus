declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
  existsSync(path: string): boolean;
};

function readSource(rel: string[]): string {
  return nodeFs
    .readFileSync([__dirname, '..', ...rel].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

const exists = (rel: string[]) =>
  nodeFs.existsSync([__dirname, '..', ...rel].join(SEP));

/**
 * Structural end-state: our own bottom tabs beside the side drawer,
 * Chat header opens the drawer on the roster, and Screen owns the bottom
 * safe-area edge now that NativeTabs is gone.
 */
describe('S6 side drawer structural end-state', () => {
  test('drawer content + menu button modules exist', () => {
    expect(exists(['src', 'components', 'nav', 'side-drawer-content.tsx'])).toBe(true);
    expect(exists(['src', 'components', 'nav', 'drawer-menu-button.tsx'])).toBe(true);
  });

  test('Chat roster opens the drawer; threads keep back-to-roster', () => {
    const header = readSource(['src', 'components', 'chat', 'chat-header.tsx']);
    expect(header).toContain('onMenuPress');
    expect(header).toContain('Open navigation menu');
    expect(header).toContain('Back to roster');

    const screen = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    expect(screen).toContain("type: 'OPEN_DRAWER'");
    expect(screen).toContain("surface.kind === 'opening'");
  });

  test('Activity and Tools mount a drawer menu; Gateway status remains a settings entry', () => {
    expect(readSource(['src', 'app', '(tabs)', 'activity.tsx'])).toContain('DrawerMenuButton');
    expect(readSource(['src', 'components', 'terminal', 'terminal-screen.tsx'])).toContain(
      'DrawerMenuButton',
    );
    const drawer = readSource(['src', 'components', 'nav', 'side-drawer-content.tsx']);
    expect(drawer).toContain("presses['/gateway/setup']()");
    expect(drawer).not.toContain("go('/home')");
  });

  test('each main screen mounts the tab bar, and Chat only outside a conversation', () => {
    expect(readSource(['src', 'app', '(tabs)', 'bots.tsx'])).toContain('<TabBar active="bots"');
    expect(readSource(['src', 'app', '(tabs)', 'activity.tsx'])).toContain('<TabBar active="activity"');
    expect(readSource(['src', 'components', 'terminal', 'terminal-screen.tsx'])).toContain('<TabBar active="tools"');
    expect(readSource(['src', 'components', 'chat', 'chat-screen.tsx'])).toContain(
      "{surface.kind === 'opening' ? <TabBar active=\"chat\"",
    );
  });

  test('top-level screens and Gateway status respect the bottom safe area', () => {
    for (const rel of [
      ['src', 'components', 'chat', 'chat-screen.tsx'],
      ['src', 'components', 'terminal', 'terminal-screen.tsx'],
      ['src', 'app', '(tabs)', 'activity.tsx'],
    ]) {
      const src = readSource(rel);
      expect(src).toMatch(/hasDock:\s*true/);
      expect(src).not.toMatch(/hasDock:\s*false/);
    }
    const status = readSource(['src', 'components', 'gateway', 'gateway-status-section.tsx']);
    expect(status).toContain('tabContentPaddingBottom({ platform: Platform.OS, insetBottom: insets.bottom })');
  });
});
