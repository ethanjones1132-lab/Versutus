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

const sheet = () => readSource('src', 'components', 'chat', 'bot-chats-sheet.tsx');

// P3's pin/rename surface (`FUTURE-ITEMS.md:523-531`): a pinned chat stands
// first under the operator's own name. The store and the folds are pinned in
// session-labels-test.ts, the behaviour in bot-chats-sheet-test.tsx; these are
// the wiring pins.
describe('the chats sheet reads the label store', () => {
  test('rows are printed through the operator-name rule and the one shared store', () => {
    const src = sheet();
    expect(src).toContain('sessionLabelTitle(session.title, label)');
    expect(src.match(/useSessionLabels\(\)/g)).toHaveLength(1);
    expect(src).toMatch(/update\(sessionLabelKey\(gatewayId, /);
    expect(src).not.toContain('saveSessionLabels');
  });

  test('pinned first is the shared list rule', () => {
    expect(sheet()).toContain('chatSections(');
  });

  test("the rename copy says the name is this phone's, never the gateway's", () => {
    const src = readSource('src', 'components', 'chat', 'chat-rename-sheet.tsx');
    expect(src).toContain('Kept on this phone');
    expect(src).not.toMatch(/renamed on the gateway|gateway renamed|renamed the chat on/i);
  });
});

describe('the chat screen hands the selector the gateway its labels are keyed by', () => {
  const screen = () => readSource('src', 'components', 'chat', 'chat-screen.tsx');

  test('ThreadConfigSheet is given the active gateway id', () => {
    const src = screen();
    expect(src).toContain('gatewayId={activeGateway.id}');
  });

  // The title rule names TWO surfaces — `sessionListTitle`'s own doc says it is
  // "What the selector and header print for a session" — so the header is the
  // rule's second caller rather than a surface with a rule of its own. These
  // pins hold the header to the fold the row prints.
  test('the header label is folded through the operator-name rule', () => {
    const src = screen();
    expect(src).toContain("from '@/lib/gateway/session-labels'");
    expect(src).toMatch(/sessionLabelTitle\(\s*currentSession\?\.title,/);
    // The bare gateway-title rule no longer reaches the header, so the two
    // surfaces cannot disagree about one thread.
    expect(src).not.toContain('sessionListTitle');
  });

  test('the header looks the name up under the active gateway, as the sheet does', () => {
    const src = screen();
    expect(src).toContain('sessionLabelKey(activeGateway.id, currentSessionId)');
    expect(src).toMatch(/const sessionLabel = currentSessionId[\s\S]{0,240}?sessionLabels\[/);
  });

  test('the screen reads the label blob on the way back from the sheet', () => {
    const src = screen();
    // One read site, hanging off the sheet's own visibility flag, writing one
    // state: the name is never fetched and never re-derived from a send.
    expect(src.match(/loadSessionLabels\(\)/g)).toHaveLength(1);
    const gateAt = src.indexOf('if (sessionSelector.visible) return;');
    expect(gateAt).toBeGreaterThan(-1);
    expect(src.indexOf('loadSessionLabels()')).toBeGreaterThan(gateAt);
    expect(src).toContain('}, [sessionSelector.visible]);');
  });
});
