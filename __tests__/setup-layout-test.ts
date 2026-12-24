// ─── Gateways layout ────────────────────────────────────────────────────────
// One page instead of six tabs: the route only chooses between that page and
// the page behind one of its rows, and each of those keeps its intro grouped
// with what it describes. Pinned off the source; what is drawn is covered by
// gateways-page-test.

declare const __dirname: string;

const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(path: string): string {
  return nodeFs.readFileSync(`${__dirname}/../${path}`, 'utf8').replace(/\r\n/g, '\n');
}

const setup = () => readSource('src/app/gateway/setup.tsx');
const page = () => readSource('src/components/gateway/gateways-page.tsx');
const sections = () => readSource('src/components/gateway/section-page.tsx');

test('the route is the page or one of its section pages, with no tabs', () => {
  expect(setup()).toContain('<SectionPage section={page} />');
  expect(setup()).toContain('<GatewaysPage />');
  expect(setup()).not.toContain('SegmentedControl');
});

test('the page leaves behind the chat backend chips and the old dashboard', () => {
  const src = page() + sections();
  expect(src).not.toContain('Chat backend');
  expect(src).not.toContain('GatewayHomeDashboard');
  expect(src).not.toContain('Compare answers');
});

test('one scroller holds the art and the rows, in the redesign’s gutters', () => {
  const src = page();
  expect((src.match(/<ScrollView/g) ?? []).length).toBe(1);
  expect(src.indexOf('<GateLine')).toBeGreaterThan(src.indexOf('<ScrollView'));
  expect(src.match(/content:\s*\{[^}]*\}/)?.[0]).toContain('paddingHorizontal: 20');
});

test('colours come from the theme', () => {
  expect(page() + sections()).not.toMatch(/#[0-9A-Fa-f]{6}/);
});

test('each page intro is grouped in a panel with the section it describes', () => {
  const src = sections();
  const panels = [
    ['Model providers the Gate owns', 'ProvidersSection'],
    ['CLI agents attached to this Gate', 'EnvironmentsSection'],
    ['Instances of non-provider capability kinds', 'CapabilitiesSection'],
    ['Push notifications from this Gate', 'NotificationsSection'],
  ] as const;
  for (const [intro, sectionName] of panels) {
    expect(src).toMatch(
      new RegExp(`<View style=\\{styles\\.panel\\}>[\\s\\S]*?${intro}[\\s\\S]*?<${sectionName}[\\s\\S]*?</View>`),
    );
  }
  expect(src.match(/panel:\s*\{[^}]*\}/)?.[0]).toMatch(/gap:\s*Spacing\.(one|two)/);
  expect(src.match(/content:\s*\{[^}]*\}/)?.[0]).toContain('gap: Spacing.three');
});
