import { composerCopy, composerDockUtilities } from '@/lib/gateway/composer-copy';
import type { ConnectionStatus } from '@/lib/gateway/types';

const STATUSES: ConnectionStatus[] = [
  'disconnected',
  'connecting',
  'reconnecting',
  'pairing',
  'connected',
];

describe('composerCopy', () => {
  test('connected send still reads as a live send', () => {
    expect(
      composerCopy({ canSend: true, isStreaming: false, status: 'connected' }),
    ).toEqual({
      placeholder: 'Ask anything',
      sendLabel: 'Send message',
    });
  });

  test('a Bot thread names who the words go to', () => {
    expect(
      composerCopy({ canSend: true, isStreaming: false, status: 'connected', recipient: 'Forge' }).placeholder,
    ).toBe('Message Forge');
    // A name that would wrap the pill falls back to the plain prompt.
    expect(
      composerCopy({
        canSend: true,
        isStreaming: false,
        status: 'connected',
        recipient: 'Quarterly Research Director',
      }).placeholder,
    ).toBe('Ask anything');
    // Queue and offline copy still win: the operator must know it will wait.
    expect(
      composerCopy({ canSend: true, isStreaming: false, status: 'disconnected', recipient: 'Forge' }).placeholder,
    ).toBe('Sends when you’re back');
  });

  test('disconnected send says the turn will queue', () => {
    expect(
      composerCopy({ canSend: true, isStreaming: false, status: 'disconnected' }),
    ).toEqual({
      placeholder: 'Sends when you’re back',
      sendLabel: 'Queue message',
    });
  });

  test.each(['connecting', 'reconnecting', 'pairing'] as const)(
    '%s still queues, so the composer does not read as a live send',
    (status) => {
      const copy = composerCopy({ canSend: true, isStreaming: false, status });
      expect(copy.placeholder).toBe('Sends when you’re back');
      expect(copy.sendLabel).toBe('Queue message');
    },
  );

  test('no gateway still asks to connect, even when disconnected', () => {
    expect(
      composerCopy({ canSend: false, isStreaming: false, status: 'disconnected' }),
    ).toEqual({
      placeholder: 'Connect a gateway to chat',
      sendLabel: 'Send message',
    });
  });

  test('streaming stop wins over queue copy on the send label', () => {
    expect(
      composerCopy({ canSend: true, isStreaming: true, status: 'disconnected' }).sendLabel,
    ).toBe('Stop streaming');
    expect(
      composerCopy({ canSend: true, isStreaming: true, status: 'connected' }).sendLabel,
    ).toBe('Stop streaming');
  });

  test('streaming with a queued message surfaces the queued count in the placeholder', () => {
    const idle = composerCopy({ canSend: true, isStreaming: true, status: 'connected' });
    const oneQueued = composerCopy({ canSend: true, isStreaming: true, status: 'connected', queuedCount: 1 });
    const twoQueued = composerCopy({ canSend: true, isStreaming: true, status: 'connected', queuedCount: 2 });

    expect(idle.placeholder).toBe('Ask anything');
    expect(oneQueued.placeholder).toBe('1 queued — sends next');
    expect(twoQueued.placeholder).toBe('2 queued — sends in order');
    expect(oneQueued.placeholder).not.toBe(idle.placeholder);
  });

  test('queuedCount is ignored when not streaming', () => {
    expect(
      composerCopy({ canSend: true, isStreaming: false, status: 'connected', queuedCount: 1 }).placeholder,
    ).toBe('Ask anything');
  });

  test('every placeholder stays short enough to hold one line at 375px', () => {
    // The pill's field is the only text on an empty draft, and RN cannot
    // ellipsize a placeholder — a long one wraps the composer's first line.
    const samples = [
      composerCopy({ canSend: true, isStreaming: false, status: 'connected' }),
      composerCopy({ canSend: true, isStreaming: false, status: 'disconnected' }),
      composerCopy({ canSend: false, isStreaming: false, status: 'disconnected' }),
      composerCopy({ canSend: true, isStreaming: true, status: 'connected', queuedCount: 1 }),
      composerCopy({ canSend: true, isStreaming: true, status: 'connected', queuedCount: 9 }),
    ];
    for (const copy of samples) {
      expect(copy.placeholder.length).toBeLessThanOrEqual(26);
    }
  });

  test('every status is classified — connected is live, the rest queue when send is open', () => {
    for (const status of STATUSES) {
      const copy = composerCopy({ canSend: true, isStreaming: false, status });
      if (status === 'connected') {
        expect(copy.sendLabel).toBe('Send message');
      } else {
        expect(copy.sendLabel).toBe('Queue message');
      }
    }
  });
});

describe('composerDockUtilities', () => {
  test('browse-commands stays on the dock; reload and reconnect do not', () => {
    expect(composerDockUtilities({ canBrowseCommands: true })).toEqual(['browse-commands']);
    expect(composerDockUtilities({ canBrowseCommands: false })).toEqual([]);
  });
});

test('while Hermes is down the field says when to write, on one line at 360 wide', () => {
  const base = { canSend: true, isStreaming: false, status: 'connected' as const, waits: true };
  expect(composerCopy({ ...base, recipient: 'Aria' }).placeholder).toBe('Message Aria when it’s back');
  expect(composerCopy({ ...base, recipient: 'Kalshi Monster Desk' }).placeholder).toBe('Message this Bot when it’s back');
  expect(composerCopy({ ...base }).placeholder).toBe('Message this Bot when it’s back');
});
