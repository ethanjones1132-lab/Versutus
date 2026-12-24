import { buildReply, isReplyMessage } from '@/lib/chat/reply-blocks';
import { stableTranscriptItems } from '@/lib/chat/transcript-items';
import type { ChatMessage, ChatToolCall } from '@/lib/gateway/types';

const assistant = (id: string, patch: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: 'assistant', text: '', ...patch });
const user = (id: string, text = 'hi'): ChatMessage => ({ id, role: 'user', text });
const read = (id: string, file: string, patch: Partial<ChatToolCall> = {}): ChatToolCall => ({
  id, name: 'read_file', status: 'complete', detail: JSON.stringify({ path: file }), ...patch,
});
const labels = () => 'today';
const shape = (reply: ReturnType<typeof buildReply>) =>
  reply.parts.map((part) => (part.type === 'words' ? part.text : part.steps.map((s) => s.label)));

describe('one reply from several stored messages', () => {
  test('eleven tool-only messages and an answer are one thread and one answer', () => {
    const messages = Array.from({ length: 11 }, (_, i) => assistant(`t${i}`, { toolCalls: [read(`c${i}`, `r${i}.pdf`)] }));
    const reply = buildReply([...messages, assistant('a', { text: 'Done.' })]);
    expect(shape(reply)).toEqual([['Read 11 files'], 'Done.']);
    const thread = reply.parts[0];
    expect(thread.type === 'steps' && thread.steps[0].calls).toHaveLength(11);
  });

  test('words between the work split it into two threads', () => {
    const reply = buildReply([
      assistant('a', { text: 'Let me look.', toolCalls: [read('1', 'a.md')] }),
      assistant('b', { toolCalls: [read('2', 'b.md')] }),
      assistant('c', { text: 'Found it.' }),
    ]);
    expect(shape(reply)).toEqual(['Let me look.', ['Read 2 files'], 'Found it.']);
  });

  test('a lone history message keeps its work above its answer', () => {
    expect(shape(buildReply([assistant('a', { text: 'All good.', toolCalls: [read('1', 'a.md')] })]))).toEqual([
      ['Read a.md'], 'All good.',
    ]);
  });

  test('the anchor keeps words written before the work above it, even mid-line', () => {
    const live = assistant('run-1', {
      text: 'Let me check.All good.', activityAnchor: 'Let me check.'.length, streaming: true, toolCalls: [read('1', 'a.md')],
    });
    expect(shape(buildReply([live]))).toEqual(['Let me check.', ['Read a.md'], 'All good.']);
    expect(shape(buildReply([{ ...live, text: 'Let me check.' }]))).toEqual(['Let me check.', ['Read a.md']]);
  });

  test('the same file twice is one file', () => {
    const reply = buildReply([assistant('a', { toolCalls: [read('1', 'a.md'), read('2', 'a.md')] })]);
    expect(shape(reply)).toEqual([['Read a.md']]);
  });

  test('a failed step stands on its own with the first line the tool said', () => {
    const reply = buildReply([assistant('a', {
      toolCalls: [
        read('1', 'a.md'),
        { id: '2', name: 'read_file', status: 'error', detail: 'It needs a password\nTraceback…' },
        read('3', 'c.md'),
      ],
    })]);
    const [thread] = reply.parts;
    if (thread.type !== 'steps') throw new Error('expected a thread');
    expect(thread.steps.map((s) => [s.label, s.state, s.detail])).toEqual([
      ['Read a.md', 'done', undefined],
      ['Couldn’t read a file', 'failed', 'It needs a password'],
      ['Read c.md', 'done', undefined],
    ]);
  });

  test('a failure that only carries its arguments invents no reason', () => {
    const reply = buildReply([assistant('a', { toolCalls: [read('1', 'a.md', { status: 'error' })] })]);
    const [thread] = reply.parts;
    expect(thread.type === 'steps' && thread.steps[0].detail).toBeUndefined();
  });

  test('a structured result gives its own error line', () => {
    const reply = buildReply([assistant('a', { toolCalls: [{ name: 'terminal', status: 'error', detail: '{"output":"","error":"no such file\\nmore","exit_code":1}' }] })]);
    const [thread] = reply.parts;
    expect(thread.type === 'steps' && thread.steps[0].detail).toBe('no such file');
  });

  test('a thought is a step of its own, running only while nothing follows it', () => {
    const live = assistant('run-1', { reasoning: 'Paper and ink.', streaming: true });
    const [thread] = buildReply([live]).parts;
    expect(thread.type === 'steps' && thread.steps[0]).toMatchObject({ kind: 'thought', state: 'running', label: 'Thinking it through', detail: 'Paper and ink.' });
    const [done] = buildReply([{ ...live, streaming: false, text: 'Ok' }]).parts;
    expect(done.type === 'steps' && done.steps[0]).toMatchObject({ state: 'done', label: 'Thought it through' });
  });

  test('a running step never merges with finished ones, and times add only where known', () => {
    const reply = buildReply([assistant('a', {
      streaming: true,
      toolCalls: [read('1', 'a', { durationMs: 1000 }), read('2', 'b', { durationMs: 2000 }), read('3', 'c', { status: 'running' })],
    })]);
    const [thread] = reply.parts;
    if (thread.type !== 'steps') throw new Error('expected a thread');
    expect(thread.steps.map((s) => [s.label, s.state, s.ms])).toEqual([['Read 2 files', 'done', 3000], ['Reading c', 'running', undefined]]);
  });

  test('what may join a reply', () => {
    expect(isReplyMessage(assistant('a', { text: 'x' }))).toBe(true);
    expect(isReplyMessage(user('u'))).toBe(false);
    expect(isReplyMessage(assistant('c', { command: { title: 'status' } }))).toBe(false);
    expect(isReplyMessage(assistant('e', { text: 'Error: nope' }))).toBe(false);
    expect(isReplyMessage(assistant('e', { text: 'x', synthetic: 'error' }))).toBe(false);
    expect(isReplyMessage({ id: 's', role: 'system', text: 'note' })).toBe(false);
  });
});

describe('the row fold makes one row per reply', () => {
  const thread = [user('u1'), assistant('a1'), assistant('a2'), assistant('a3', { text: 'one' }), user('u2'), assistant('b1', { text: 'two' })];

  test('rows keep every message, keyed by the first', () => {
    const items = stableTranscriptItems(thread, labels);
    expect(items.map((i) => [i.message.id, i.messages.length])).toEqual([['u1', 1], ['a1', 3], ['u2', 1], ['b1', 1]]);
    expect(items.map((i) => !!i.latest)).toEqual([false, false, false, true]);
    expect(items[1].asked?.id).toBe('u1');
    expect(items[3].asked?.id).toBe('u2');
  });

  test('command messages, errors and interrupted replies end a run', () => {
    const items = stableTranscriptItems([
      assistant('a'), assistant('c', { command: { title: 'x' } }), assistant('b'),
      assistant('e', { text: 'Error: x' }), assistant('d', { interrupted: true, text: 'half' }), assistant('f', { text: 'new' }),
    ], labels);
    expect(items.map((i) => i.message.id)).toEqual(['a', 'c', 'b', 'e', 'd', 'f']);
  });

  test('a new day starts a new reply so its divider is kept', () => {
    const items = stableTranscriptItems([assistant('a', { timestamp: 1 }), assistant('b', { timestamp: 2 })], (t) => `day${t}`);
    expect(items.map((i) => [i.message.id, i.showDivider])).toEqual([['a', true], ['b', true]]);
  });

  test('a streaming piece replaces only its own reply’s row', () => {
    const before = stableTranscriptItems(thread, labels);
    const streamed = [...thread.slice(0, -1), { ...thread[5], text: 'two more' }];
    const after = stableTranscriptItems(streamed, labels, before);
    expect(after.slice(0, 3).every((row, i) => row === before[i])).toBe(true);
    expect(after[3]).not.toBe(before[3]);
    expect(after[3].message.id).toBe('b1');
  });

  test('a reply that grows a message keeps its key; earlier rows are carried', () => {
    const before = stableTranscriptItems(thread, labels);
    const after = stableTranscriptItems([...thread, assistant('b2', { text: 'three' })], labels, before);
    expect(after).toHaveLength(4);
    expect(after[1]).toBe(before[1]);
    expect(after[3].message.id).toBe('b1');
    expect(after[3].messages).toHaveLength(2);
  });
});
