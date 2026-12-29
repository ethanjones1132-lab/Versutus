import { CHAT_MODES, chatModeHeaderLine, chatModeName, modeRulingWords, parseChatMode, parseModeRulings, withModeRulings, withChatMode } from '@/lib/chat/chat-mode';
import type { ChatMessage } from '@/lib/gateway/types';

test('three modes, named as Ethan named them, Ask first', () => {
  expect(CHAT_MODES.map((entry) => entry.name)).toEqual(['Ask', 'Auto', 'Planning']);
  expect(chatModeName('auto')).toBe('Auto');
});

test('only a mode the PC offers is read', () => {
  expect(parseChatMode('planning')).toBe('planning');
  expect(parseChatMode('everything')).toBeNull();
  expect(parseChatMode(undefined)).toBeNull();
});

test('a chat that is not on Ask says so in its header', () => {
  // The header has room for about 18 characters; a cut “changes…” reads as the opposite.
  expect(chatModeHeaderLine('auto')).toBe('Auto: no asking');
  expect(chatModeHeaderLine('planning')).toBe('Planning only');
  expect(chatModeHeaderLine('ask')).toBeUndefined();
  expect(chatModeHeaderLine(null)).toBeUndefined();
});


test('a ruling says what was run, edited or stopped, with the command or file its tool named', () => {
  expect(modeRulingWords({ decision: 'approve', kind: 'command', summary: 'Bash: {"command":"npm test"}' })).toBe('Auto ran: npm test');
  expect(modeRulingWords({ decision: 'approve', kind: 'edit', summary: 'Edit: {"file_path":"/w/src/a.ts","old_string":"x"}' })).toBe('Auto edited: /w/src/a.ts');
  expect(modeRulingWords({ decision: 'deny', kind: 'command', summary: 'npm publish' })).toBe('Planning stopped: npm publish');
  expect(modeRulingWords({ decision: 'approve', kind: 'command', summary: '' })).toBe('Auto ran a command');
  // A summary cut short is no longer JSON, and is shown as it came.
  expect(modeRulingWords({ decision: 'approve', kind: 'command', summary: 'Bash: {"command":"a very long…' })).toBe('Auto ran: Bash: {"command":"a very long…');
});

test('only rulings the PC wrote in full are read', () => {
  expect(parseModeRulings([
    { at: 5, decision: 'approve', mode: 'auto', kind: 'command', summary: 'ls' },
    { at: 'soon', decision: 'approve' },
    { at: 6, decision: 'maybe' },
    null,
  ])).toEqual([{ at: 5, decision: 'approve', mode: 'auto', kind: 'command', summary: 'ls' }]);
  expect(parseModeRulings(undefined)).toEqual([]);
});

test('each line goes under the reply it happened in, after the whole reply, before your next message', () => {
  const messages: ChatMessage[] = [
    { id: 'u1', role: 'user', text: 'run the tests', timestamp: 1_800_000_000_000 },
    { id: 'a1', role: 'assistant', text: 'Running them', timestamp: 1_800_000_001_000 },
    { id: 'a2', role: 'assistant', text: 'All pass', timestamp: 1_800_000_009_000 },
    { id: 'u2', role: 'user', text: 'now publish', timestamp: 1_800_000_020_000 },
    { id: 'a3', role: 'assistant', text: 'Planning only', timestamp: 1_800_000_021_000 },
  ];
  const folded = withModeRulings(messages, [
    { at: 1_800_000_025_000, decision: 'deny', mode: 'planning', kind: 'command', summary: 'npm publish' },
    { at: 1_800_000_002_000, decision: 'approve', mode: 'auto', kind: 'command', summary: 'Bash: {"command":"npm test"}' },
    // From before this page of the thread: not drawn.
    { at: 1_799_000_000_000, decision: 'approve', mode: 'auto', kind: 'command', summary: 'old' },
  ]);
  expect(folded.map((message) => message.modeRuling ? message.text : message.id)).toEqual([
    'u1', 'a1', 'a2', 'Auto ran: npm test', 'u2', 'a3', 'Planning stopped: npm publish',
  ]);
  expect(withModeRulings(messages, [])).toBe(messages);
});

describe('withChatMode', () => {
  it('keeps a wider mode in sight while a reply runs or waits for you', () => {
    expect(withChatMode('Writing', 'auto')).toBe('Writing · Auto');
    expect(withChatMode('Waiting for you', 'planning')).toBe('Waiting for you · Planning');
    expect(withChatMode('Writing', 'ask')).toBe('Writing');
    expect(withChatMode('Writing', null)).toBe('Writing');
  });
});
