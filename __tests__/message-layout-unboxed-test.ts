declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readBubbleSource(): string {
  return nodeFs
    .readFileSync(
      [__dirname, '..', 'src', 'components', 'chat', 'message-bubble.tsx'].join(SEP),
      'utf8',
    )
    .replace(/\r\n/g, '\n');
}

function readRoomSource(): string {
  return nodeFs
    .readFileSync(
      [__dirname, '..', 'src', 'components', 'chat', 'group-room-view.tsx'].join(SEP),
      'utf8',
    )
    .replace(/\r\n/g, '\n');
}

const bubble = readBubbleSource();
const room = readRoomSource();

/**
 * The chat's layout: the Bot's words are the hero (no bubble, drawn by
 * ReplyView), your turns are glass in the Bot's colour, and the work between
 * them is one quiet thread. The bubble keeps yours, commands and notices.
 */
describe('message layout: assistant unboxed, yours in the Bot colour, work on a thread', () => {
  test('the assistant reply is full-width text on the stage', () => {
    expect(bubble).not.toMatch(/<Card\b/);
    expect(bubble).not.toContain('styles.monogram');
    expect(bubble).toMatch(/assistantBubble: \{[\s\S]*?padding: 0,/);
    expect(bubble).toMatch(/bubbleColumnAssistant: \{[\s\S]*?alignItems: 'stretch',[\s\S]*?flexGrow: 1,/);
    expect(bubble).not.toContain('bubbleMaxWidth(windowWidth, true)');
  });

  test('your message is glass in the Bot’s colour with no border', () => {
    expect(bubble).toMatch(/userBubble: \{[\s\S]*?borderBottomRightRadius: 7,/);
    expect(bubble).toContain('linear-gradient(160deg');
    expect(bubble).not.toContain('tokens.accentMuted');
    const keyAt = bubble.indexOf('userBubble: {');
    const userBlock = bubble.slice(keyAt, bubble.indexOf('},', keyAt));
    expect(userBlock).not.toMatch(/border(?:Width|Color)/);
    expect(bubble).not.toMatch(/backgroundColor: tokens\.accent/);
  });

  test('the reply has no bubble and its work is one thread, not cards', () => {
    const reply = nodeFs.readFileSync(
      [__dirname, '..', 'src', 'components', 'chat', 'reply', 'reply-view.tsx'].join(SEP),
      'utf8',
    );
    expect(reply).not.toContain('styles.bubble');
    expect(reply).toContain('<WorkThread');
    expect(bubble).not.toContain('ToolCallCard');
  });

  test('the words of yours and of a notice stay unboxed text', () => {
    expect(bubble).toMatch(
      /\) : isUser \? \([\s\S]*?<Text color="primary" variant="body" style=\{styles\.yoursText\}>[\s\S]*?\) : \(\s*<MarkdownText text=\{body\} streaming=\{!!message\.streaming\} \/>\s*\)\}/,
    );
  });
});

/**
 * The group room is the second transcript surface. If the locked layout only
 * lands in Bot Chat, one screen away the assistant is boxed again and the
 * user turns violet — the hero rule has to hold on both.
 */
describe('group room transcript carries the same message layout', () => {
  test('the user pill is the same soft grey as Bot Chat, never the violet tint', () => {
    expect(room).toContain('{ backgroundColor: tokens.backgroundRaised }');
    expect(room).not.toContain('tokens.accentMuted');
    const at = room.indexOf('userBubble: {');
    expect(at).toBeGreaterThan(-1);
    expect(room.slice(at, room.indexOf('},', at))).not.toMatch(/border(?:Width|Color)/);
  });

  test('bot replies sit full-width on the stage and the byline carries who spoke', () => {
    expect(room).toContain('<View style={styles.botEntry}>');
    expect(room).toContain('{botByline(displayNameOf(item.botId), item.at)}');
    expect(room).toContain('<MarkdownText text={item.text} />');
    // No avatar rail and no card fill: the reply is text on the stage.
    expect(room).not.toContain('BotAvatar botId={item.botId}');
    expect(room).not.toContain('botBubble');
    expect(room).not.toMatch(/backgroundColor: tokens\.backgroundElevated\s*\]/);
    expect(room).toContain('progressBackgroundColor={tokens.backgroundElevated}');
    const at = room.indexOf('botEntry: {');
    expect(at).toBeGreaterThan(-1);
    const block = room.slice(at, room.indexOf('},', at));
    expect(block).not.toMatch(/background|border|Radius|padding/);
  });

  test('the answering footer is a quiet line, not a second card', () => {
    expect(room).toContain('<View style={styles.sendingRow}>');
    const at = room.indexOf('sendingRow: {');
    expect(at).toBeGreaterThan(-1);
    expect(room.slice(at, room.indexOf('},', at))).not.toMatch(/background|border/);
  });
});
