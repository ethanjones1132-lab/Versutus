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

function readChatScreen(): string {
  return readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
}

// The transcript EmptyState titles "Waiting for connection" and describes the
// wait when status is not connected, yet it passed no action. EmptyState renders
// its button from one optional action object, and
// retryAutoConnect is already in scope (LastErrorBanner and the no-gateway
// ChatEmptyState use it). Offer Reconnect on that variant only.
function readTranscriptEmpty(): string {
  const src = readChatScreen();
  const match = src.match(/<EmptyState[\s\S]*?"Waiting for connection"[\s\S]*?\/>/);
  expect(match).not.toBeNull();
  return match![0];
}

describe('Bot Chat waiting-for-connection empty state', () => {
  test('the Waiting-for-connection empty state offers Reconnect wired to retryAutoConnect', () => {
    const empty = readTranscriptEmpty();
    expect(empty).toMatch(/action=\{\{ label: 'Reconnect'/);
    expect(empty).toMatch(/onPress: \(\) => void retryAutoConnect\(\)/);
  });

  test('Reconnect is offered only while status is not connected', () => {
    // The waiting state is its own branch now: a connected empty thread renders
    // the welcome instead, so this EmptyState only ever draws disconnected.
    const src = readChatScreen();
    expect(src).toMatch(/\) : status === 'connected' \? \([\s\S]*?<ThreadWelcome[\s\S]*?\) : \([\s\S]*?"Waiting for connection"/);
    const empty = readTranscriptEmpty();
    expect(empty).toContain("action={{ label: 'Reconnect', onPress: () => void retryAutoConnect() }}");
  });

  test('the Waiting-for-connection title and description stay plain', () => {
    const empty = readTranscriptEmpty();
    expect(empty).toContain('title="Waiting for connection"');
    expect(empty).toContain('body="The chat goes live as soon as the gateway connects."');
  });

  test('a connected empty thread offers starters that fill the composer, never send', () => {
    const src = readChatScreen();
    const welcome = src.match(/<ThreadWelcome[\s\S]*?\/>/)?.[0] ?? '';
    expect(welcome).toContain('onPick={setDraft}');
    expect(src).not.toContain('Type /help to explore your gateway');
  });

  test('EmptyState renders the optional action object', () => {
    const src = readSource(['src', 'components', 'ui', 'EmptyState.tsx']);
    expect(src).toMatch(/action\?: \{ label: string; onPress: \(\) => void \};/);
    expect(src).toContain('{action ? (');
  });

  test('the no-gateway ChatEmptyState still wires onConnect to retryAutoConnect', () => {
    const src = readChatScreen();
    expect(src).toContain('onConnect={() => retryAutoConnect()}');
  });

  test('the group-room empty state keeps its Back-to-the-roster action untouched', () => {
    const src = readChatScreen();
    const match = src.match(/<EmptyState[\s\S]*?'This room is gone'[\s\S]*?\/>/);
    expect(match).not.toBeNull();
    expect(match![0]).toContain("action={{ label: 'Back to the roster', onPress: () => showSurface({ kind: 'roster' }) }}");
  });
});
