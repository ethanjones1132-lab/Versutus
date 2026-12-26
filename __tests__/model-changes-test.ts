import {
  forgetModelChanges,
  loadModelChanges,
  noteSend,
  withModelChanges,
} from '@/lib/chat/model-changes';
import type { ChatMessage } from '@/lib/gateway/types';

const mockStore = new Map<string, string>();

jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: {
    getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      mockStore.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      mockStore.delete(key);
    }),
    getAllKeys: jest.fn(async () => [...mockStore.keys()]),
    multiRemove: jest.fn(async (keys: string[]) => {
      for (const key of keys) mockStore.delete(key);
    }),
  },
}));

const CHAT = { gatewayId: 'pc-1', sessionId: 'ses-1' };
const msg = (id: string, role: ChatMessage['role'], text: string, timestamp: number): ChatMessage =>
  ({ id, role, text, timestamp });

beforeEach(() => {
  mockStore.clear();
});

test('three picks and one message make one line', async () => {
  // The operator sends on alpha, then picks beta, gamma and delta before the
  // next message goes out on delta: one recorded change, naming delta.
  expect(await noteSend(CHAT, 'alpha', 100)).toBeNull();
  const change = await noteSend(CHAT, 'delta', 200);
  expect(change).toEqual({ at: 200, model: 'delta' });
  expect(await loadModelChanges(CHAT)).toEqual([{ at: 200, model: 'delta' }]);

  const placed = withModelChanges(
    [msg('u1', 'user', 'hi', 100), msg('a1', 'assistant', 'hello', 150), msg('u2', 'user', 'again', 200)],
    await loadModelChanges(CHAT),
  );
  const lines = placed.filter((m) => m.modelChange);
  expect(lines).toHaveLength(1);
  expect(lines[0].text).toBe('delta from here');
});

test('picking back before sending makes none', async () => {
  expect(await noteSend(CHAT, 'alpha', 100)).toBeNull();
  // Picks away and back: the send itself is on alpha again.
  expect(await noteSend(CHAT, 'alpha', 200)).toBeNull();
  expect(await loadModelChanges(CHAT)).toEqual([]);
});

test('the first message of a chat has no line', async () => {
  const change = await noteSend(CHAT, 'alpha', 100);
  expect(change).toBeNull();
  const placed = withModelChanges([msg('u1', 'user', 'hi', 100)], await loadModelChanges(CHAT));
  expect(placed.filter((m) => m.modelChange)).toHaveLength(0);
});

test('an unknown earlier model has no line', async () => {
  // A send with no model known records nothing to change from.
  expect(await noteSend(CHAT, undefined, 100)).toBeNull();
  expect(await noteSend(CHAT, 'beta', 200)).toBeNull();
  expect(await loadModelChanges(CHAT)).toEqual([]);
  // From here the model is known, so the next change is a real one.
  expect(await noteSend(CHAT, 'gamma', 300)).toEqual({ at: 300, model: 'gamma' });
});

test('the line is above the message that used the new model', async () => {
  await noteSend(CHAT, 'alpha', 100);
  await noteSend(CHAT, 'moonshot/kimi-k3', 300);
  const placed = withModelChanges(
    [
      msg('u1', 'user', 'one', 100),
      msg('a1', 'assistant', 'first', 150),
      msg('u2', 'user', 'two', 300),
      msg('a2', 'assistant', 'second', 350),
    ],
    await loadModelChanges(CHAT),
  );
  const lineAt = placed.findIndex((m) => m.modelChange);
  expect(lineAt).toBeGreaterThan(-1);
  expect(placed[lineAt].role).toBe('system');
  expect(placed[lineAt].modelChange).toBe('moonshot/kimi-k3');
  expect(placed[lineAt].text).toBe('kimi-k3 from here');
  expect(placed[lineAt + 1].id).toBe('u2');
});

test('the line is above the message that used the new model, with a reply still streaming when the pick was made', async () => {
  await noteSend(CHAT, 'alpha', 100);
  const change = await noteSend(CHAT, 'beta', 300);
  const placed = withModelChanges(
    [
      msg('u1', 'user', 'one', 100),
      { ...msg('a1', 'assistant', 'partial', 150), streaming: true },
      msg('u2', 'user', 'two', 300),
    ],
    [change!],
  );
  const lineAt = placed.findIndex((m) => m.modelChange);
  expect(placed[lineAt - 1].id).toBe('a1');
  expect(placed[lineAt + 1].id).toBe('u2');
});

test('a waiting message sent after the pick has the line once', async () => {
  // Typed (and queued) at 50 on alpha; the pick to beta happens at 80; the
  // line lands when it is finally sent, above that very message.
  await noteSend(CHAT, 'alpha', 10);
  const history = [msg('u0', 'user', 'earlier', 10), msg('a0', 'assistant', 'ok', 20)];
  const queued = { ...msg('q1', 'user', 'waiting words', 50), queued: true };
  expect(await noteSend(CHAT, 'beta', 50)).toEqual({ at: 50, model: 'beta' });

  const placed = withModelChanges([...history, queued], await loadModelChanges(CHAT));
  const lines = placed.filter((m) => m.modelChange);
  expect(lines).toHaveLength(1);
  expect(placed[placed.indexOf(lines[0]) + 1].id).toBe('q1');

  // Sent again (a resend after a dropped socket): no second change, no
  // second line.
  expect(await noteSend(CHAT, 'beta', 50)).toBeNull();
  const resent = withModelChanges(placed.filter((m) => !m.modelChange), await loadModelChanges(CHAT));
  expect(resent.filter((m) => m.modelChange)).toHaveLength(1);
});

test('the line is back in place after the chat is reopened and after older messages load', async () => {
  await noteSend(CHAT, 'alpha', 100);
  await noteSend(CHAT, 'beta', 500);

  // Reopened: the stored changes are read back and placed over fresh history.
  const reopened = withModelChanges(
    [
      msg('u1', 'user', 'one', 100),
      msg('a1', 'assistant', 'first', 150),
      msg('u2', 'user', 'two', 500),
      msg('a2', 'assistant', 'second', 550),
      msg('u3', 'user', 'three', 900),
    ],
    await loadModelChanges(CHAT),
  );
  let lineAt = reopened.findIndex((m) => m.modelChange);
  expect(reopened[lineAt + 1].id).toBe('u2');

  // Older messages load underneath: the same fold over the merged list puts
  // the line back above u2, not above the newly prepended page.
  const merged = withModelChanges(
    [
      msg('u0', 'user', 'before', 10),
      msg('a0', 'assistant', 'earlier still', 20),
      ...reopened.filter((m) => !m.modelChange),
    ],
    await loadModelChanges(CHAT),
  );
  lineAt = merged.findIndex((m) => m.modelChange);
  expect(merged[lineAt + 1].id).toBe('u2');
  expect(merged.filter((m) => m.modelChange)).toHaveLength(1);
});

test('the line is not in what is sent to a model, in a copied chat, or in a shared one', async () => {
  await noteSend(CHAT, 'alpha', 100);
  await noteSend(CHAT, 'beta', 200);
  const placed = withModelChanges(
    [msg('u1', 'user', 'one', 100), msg('u2', 'user', 'two', 200)],
    await loadModelChanges(CHAT),
  );
  const line = placed.find((m) => m.modelChange)!;
  expect(line).toBeDefined();

  // Sent to a model: the send path carries user/assistant turns only
  // (gateway-provider's conversation filter), and the line is a system
  // message, so it never travels.
  const wire = placed
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => m.text)
    .join('\n');
  expect(wire).not.toContain('from here');

  // Copied or shared: those paths carry a named message's own text (the
  // actions sheet and the reply foot copy `shown.text` / the reply text),
  // and the line is its own message — no message's text holds it.
  for (const message of placed.filter((m) => !m.modelChange)) {
    expect(message.text).not.toContain('from here');
  }
  expect(line.command).toBeUndefined();
  expect(line.attachments).toBeUndefined();
});

const NOON = Date.UTC(2026, 11, 26, 12);

test('the line keeps its place when the PC’s clock and the phone’s differ', async () => {
  for (const skew of [-20_000, -2_000, 0, 2_000, 20_000]) {
    const placed = withModelChanges(
      [
        msg('u1', 'user', 'one', NOON + skew),
        msg('a1', 'assistant', 'first', NOON + 40_000 + skew),
        msg('u2', 'user', 'two', NOON + 120_000 + skew),
        msg('a2', 'assistant', 'second', NOON + 125_000 + skew),
      ],
      [{ at: NOON + 120_000, model: 'beta' }],
    );
    expect(placed.map((m) => m.modelChange ?? m.id)).toEqual(['u1', 'a1', 'beta', 'u2', 'a2']);
  }
});

test('a PC that counts in seconds places the line the same', async () => {
  const placed = withModelChanges(
    [msg('u1', 'user', 'one', NOON / 1000), msg('a1', 'assistant', 'x', NOON / 1000 + 5), msg('u2', 'user', 'two', NOON / 1000 + 60)],
    [{ at: NOON + 60_000, model: 'beta' }],
  );
  expect(placed.map((m) => m.modelChange ?? m.id)).toEqual(['u1', 'a1', 'beta', 'u2']);
});

test('a change from messages not loaded yet is not drawn on this page', async () => {
  const page = [
    msg('a4', 'assistant', 'old answer', NOON + 600_000),
    msg('u5', 'user', 'five', NOON + 700_000),
  ];
  const changes = [{ at: NOON, model: 'beta' }, { at: NOON + 595_000, model: 'gamma' }];
  expect(withModelChanges(page, changes)).toBe(page);
  // Once the earlier page is in, both are where they belong.
  const whole = withModelChanges(
    [msg('u1', 'user', 'one', NOON), msg('a1', 'assistant', 'x', NOON + 5_000), msg('u4', 'user', 'four', NOON + 595_000), ...page],
    changes,
  );
  expect(whole.map((m) => m.modelChange ?? m.id)).toEqual(['beta', 'u1', 'a1', 'gamma', 'u4', 'a4', 'u5']);
});

test('one PC’s changes never show on another', async () => {
  const otherPc = { gatewayId: 'pc-2', sessionId: 'ses-1' };
  await noteSend(CHAT, 'alpha', 100);
  await noteSend(CHAT, 'beta', 200);
  expect(await loadModelChanges(otherPc)).toEqual([]);
  expect(await noteSend(otherPc, 'beta', 200)).toBeNull();
});

test('a chat deleted in the app drops its changes', async () => {
  await noteSend(CHAT, 'alpha', 100);
  await noteSend(CHAT, 'beta', 200);
  await forgetModelChanges(CHAT);
  expect(await loadModelChanges(CHAT)).toEqual([]);
  // The next send is a first message again: no line from the deleted chat.
  expect(await noteSend(CHAT, 'beta', 300)).toBeNull();
});
