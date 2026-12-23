import { applyComposerDraft, composerDraftKey, readComposerDraft } from '@/lib/gateway/composer-draft';
import { createOpeningSend, openingDraftThread } from '@/lib/opening/send';
import type { ChatAttachment } from '@/lib/gateway/chat-parts';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const calls: string[] = [];
let connected = true;
const openBot = jest.fn(async (botId: string, options?: { fresh?: boolean }) => {
  calls.push(`openBot:${botId}:${options?.fresh ? 'fresh' : 'plain'}`);
  return true;
});
const openDirectChat = jest.fn(async () => {
  calls.push('direct');
  return true;
});
const sendChatInput = jest.fn(async (text: string, _options?: unknown): Promise<string> => {
  calls.push(`send:${text}`);
  return connected ? 'sent' : 'queued';
});
const onOpened = jest.fn(() => calls.push('opened'));
let send: ReturnType<typeof createOpeningSend>;

const photo = { uri: 'file://a.jpg' } as unknown as ChatAttachment;
const hello = { botId: 'writer', text: 'hello', attachments: [] };
const withPhoto = { ...hello, attachments: [photo] };

beforeEach(() => {
  jest.clearAllMocks();
  calls.length = 0;
  connected = true;
  send = createOpeningSend({
    isConnected: () => connected,
    openBot,
    openDirectChat,
    sendChatInput: sendChatInput as never,
    onOpened,
  });
});

test('opens, shows the conversation, then sends', async () => {
  expect(await send(hello)).toEqual({ kind: 'sent' });
  expect(calls).toEqual(['openBot:writer:fresh', 'opened', 'send:hello']);
});

test('with no Bot it starts a Direct chat', async () => {
  expect(await send({ ...hello, botId: undefined })).toEqual({ kind: 'sent' });
  expect(calls).toEqual(['direct', 'opened', 'send:hello']);
});

test('two taps make one conversation and one message', async () => {
  const [, second] = await Promise.all([send(hello), send(hello)]);
  expect(second).toEqual({ kind: 'busy' });
  expect(openBot).toHaveBeenCalledTimes(1);
  expect(sendChatInput).toHaveBeenCalledTimes(1);
  expect(await send(hello)).toEqual({ kind: 'sent' });
});

test.each([
  ['answers no', () => openBot.mockResolvedValueOnce(false)],
  ['throws', () => openBot.mockRejectedValueOnce(new Error('asleep'))],
])('a conversation that %s keeps the words and does not send', async (_name, fail) => {
  fail();
  expect(await send(hello)).toEqual({
    kind: 'kept',
    reason: 'That conversation could not be opened. Your message is still here.',
  });
  expect(onOpened).not.toHaveBeenCalled();
  expect(sendChatInput).not.toHaveBeenCalled();
});

test('offline text waits for that Bot; offline photos stay', async () => {
  connected = false;
  expect(await send(hello)).toEqual({ kind: 'queued' });
  expect(openBot).not.toHaveBeenCalled();
  expect(sendChatInput).toHaveBeenCalledWith('hello', expect.objectContaining({ botId: 'writer' }));
  sendChatInput.mockClear();
  expect(await send(withPhoto)).toEqual({
    kind: 'kept',
    reason: 'Photos and files can’t wait offline. They are still here.',
  });
  expect(sendChatInput).not.toHaveBeenCalled();
});

test('a send the thread refuses hands back what it did not carry', async () => {
  sendChatInput.mockResolvedValueOnce('busy');
  expect(await send(hello)).toMatchObject({ kind: 'refused', words: true, attachments: false });
  sendChatInput.mockResolvedValueOnce('failed');
  expect(await send(withPhoto)).toMatchObject({ kind: 'refused', words: false, attachments: true });
});

test('each Gate and Bot has its own opening draft, apart from any conversation', () => {
  const keys = [['g1', 'a'], ['g1', 'b'], ['g2', 'a'], ['g1', undefined]].map(([g, b]) =>
    composerDraftKey(openingDraftThread(g as string, b)),
  );
  expect(new Set(keys).size).toBe(4);
  const drafts = applyComposerDraft({}, openingDraftThread('g1', 'a'), 'half a thought');
  expect(readComposerDraft(drafts, openingDraftThread('g1', 'a'))).toBe('half a thought');
  expect(readComposerDraft(drafts, openingDraftThread('g1', 'b'))).toBe('');
});

describe('one send per message', () => {
  const releases: (() => void)[] = [];
  beforeEach(() => {
    releases.length = 0;
    send = createOpeningSend({
      isConnected: () => connected,
      openBot,
      openDirectChat,
      sendChatInput: sendChatInput as never,
      onOpened,
      afterLeft: (release) => releases.push(release),
    });
  });

  test('a second tap before the words leave the composer does nothing, online', async () => {
    expect(await send(hello)).toEqual({ kind: 'sent' });
    expect(await send(hello)).toEqual({ kind: 'busy' });
    expect(sendChatInput).toHaveBeenCalledTimes(1);
    releases[0]();
    expect(await send({ ...hello, text: 'another' })).toEqual({ kind: 'sent' });
  });

  test('a second tap offline queues once', async () => {
    connected = false;
    const [, second] = await Promise.all([send(hello), send(hello)]);
    expect(second).toEqual({ kind: 'busy' });
    expect(await send(hello)).toEqual({ kind: 'busy' });
    expect(sendChatInput).toHaveBeenCalledTimes(1);
    releases[0]();
    expect(await send(hello)).toEqual({ kind: 'queued' });
  });

  test('a new message goes while the first reply is still streaming', async () => {
    sendChatInput.mockImplementationOnce(() => new Promise<string>(() => undefined));
    void send(hello);
    await Promise.resolve();
    await Promise.resolve();
    releases[0]();
    expect(await send({ ...hello, text: 'another' })).toEqual({ kind: 'sent' });
  });

  test('a late answer does not let go of the next message’s guard', async () => {
    let answer!: (outcome: string) => void;
    sendChatInput.mockImplementationOnce(() => new Promise<string>((resolve) => (answer = resolve)));
    const first = send(hello);
    await Promise.resolve();
    await Promise.resolve();
    releases[0]();
    await send({ ...hello, text: 'another' });
    answer('failed');
    await first;
    expect(send.busy()).toBe(true);
  });

  test.each([
    ['not opened', () => openBot.mockResolvedValueOnce(false), 'kept'],
    ['refused', () => sendChatInput.mockResolvedValueOnce('busy'), 'refused'],
  ])('a message %s can be sent again at once', async (_name, fail, kind) => {
    fail();
    expect((await send(hello)).kind).toBe(kind);
    expect(send.busy()).toBe(false);
  });

  test('offline Direct chat is queued as Direct chat', async () => {
    connected = false;
    await send({ ...hello, botId: undefined });
    expect(sendChatInput).toHaveBeenCalledWith('hello', expect.objectContaining({ direct: true }));
  });
});
