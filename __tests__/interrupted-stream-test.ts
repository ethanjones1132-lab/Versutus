import {
  interruptedRunIds,
  markInterrupted,
  preserveInterruptedAfterReload,
  settleInterruptedFromRuns,
} from '@/lib/gateway/message-reducer';
import type { ChatMessage } from '@/lib/gateway/types';

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'm1',
    role: 'assistant',
    text: 'partial answer',
    timestamp: 1_000,
    ...overrides,
  };
}

describe('preserveInterruptedAfterReload', () => {
  test('drops the interrupted bubble once history contains the finished turn', () => {
    const previous = markInterrupted(
      [{ ...message({ id: 'run-live', text: 'The answer is' }), streaming: true }],
      'live',
    );
    const history = [message({ id: 'h1', text: 'The answer is 42.', timestamp: 1_100 })];

    const result = preserveInterruptedAfterReload(history, previous);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('h1');
  });

  test('keeps the interrupted bubble when history has no matching turn', () => {
    const previous = [
      { ...message({ id: 'live', text: 'Only I have this' }), interrupted: true } as ChatMessage,
    ];
    const history = [message({ id: 'h1', text: 'Something unrelated', timestamp: 900 })];

    const result = preserveInterruptedAfterReload(history, previous);

    expect(result.map((item) => item.id)).toEqual(['h1', 'live']);
  });

  test('a bubble the re-read already put back is not added again', () => {
    const cut = { ...message({ id: 'run-live', turnId: 'live', text: 'Half of it' }), interrupted: true } as ChatMessage;
    const history = [message({ id: 'h1', text: 'Something unrelated', timestamp: 900 }), cut];

    const once = preserveInterruptedAfterReload(history, [cut]);
    const twice = preserveInterruptedAfterReload(once, once);

    expect(once.map((item) => item.id)).toEqual(['h1', 'run-live']);
    expect(twice.map((item) => item.id)).toEqual(['h1', 'run-live']);
  });

  test('keeps an interrupted bubble that never produced any text', () => {
    const previous = [{ ...message({ id: 'live', text: '' }), interrupted: true } as ChatMessage];

    const result = preserveInterruptedAfterReload([], previous);

    expect(result.map((item) => item.id)).toEqual(['live']);
  });

  test('drops an empty interrupted bubble once history holds its turn', () => {
    // VS-151: the turn finished while the app was away, but the bubble dropped
    // before a single delta reached it. Restoring it would put a second
    // assistant message for turn T on the thread, with Send again under it.
    const previous = [
      {
        ...message({
          id: 'run-turn-t',
          text: '',
          turnId: 'turn-t',
          timestamp: 1_100,
        }),
        interrupted: true,
      } as ChatMessage,
    ];
    const history = [
      message({ id: 'h-turn-t', text: 'The settled answer.', turnId: 'turn-t', timestamp: 1_200 }),
    ];

    const result = preserveInterruptedAfterReload(history, previous);
    const forTurn = result.filter((item) => item.role === 'assistant' && item.turnId === 'turn-t');

    expect(forTurn).toHaveLength(1);
    expect(forTurn[0].id).toBe('h-turn-t');
    expect(forTurn[0].interrupted).toBeFalsy();
  });

  test('drops an empty interrupted bubble when its user line is answered in history', () => {
    // History rows as the Gate returns them carry no turn id, so the bubble is
    // attributed by the user line it directly replies to.
    const previous = [
      message({ id: 'u1', role: 'user', text: 'What is 6x7?', timestamp: 1_000 }),
      { ...message({ id: 'run-live', text: '', timestamp: 1_050 }), interrupted: true } as ChatMessage,
    ];
    const history = [
      message({ id: 'h-u', role: 'user', text: 'What is 6x7?', timestamp: 1_000 }),
      message({ id: 'h-a', text: 'Forty-two.', timestamp: 1_100 }),
    ];

    const result = preserveInterruptedAfterReload(history, previous);

    expect(result.map((item) => item.id)).toEqual(['h-u', 'h-a']);
    expect(result.some((item) => item.interrupted)).toBe(false);
  });

  test('restores an empty interrupted bubble whose turn has no reply in history', () => {
    // The offline path: the line is in history, nothing answered it, so the
    // bubble is the only way back to the turn and must stay.
    const previous = [
      message({ id: 'u1', role: 'user', text: 'Offline line', timestamp: 2_000 }),
      { ...message({ id: 'run-live', text: '', timestamp: 2_050 }), interrupted: true } as ChatMessage,
    ];
    const history = [message({ id: 'h-u', role: 'user', text: 'Offline line', timestamp: 2_000 })];

    const result = preserveInterruptedAfterReload(history, previous);

    expect(result.map((item) => item.id)).toEqual(['h-u', 'run-live']);
    expect(result.some((item) => item.interrupted)).toBe(true);
  });

  test('restores an empty interrupted bubble whose user line history never saw', () => {
    const previous = [
      message({ id: 'u1', role: 'user', text: 'Sent while offline', timestamp: 2_000 }),
      { ...message({ id: 'run-live', text: '', timestamp: 2_050 }), interrupted: true } as ChatMessage,
    ];
    const history = [message({ id: 'h-a', text: 'An older answer.', timestamp: 1_000 })];

    const result = preserveInterruptedAfterReload(history, previous);

    expect(result.map((item) => item.id)).toEqual(['h-a', 'run-live']);
  });

  test('restores in timestamp order rather than appending blindly', () => {
    const previous = [
      { ...message({ id: 'live', text: 'orphan', timestamp: 1_050 }), interrupted: true } as ChatMessage,
    ];
    const history = [
      message({ id: 'h1', text: 'first', timestamp: 1_000 }),
      message({ id: 'h2', text: 'later', timestamp: 1_200 }),
    ];

    const result = preserveInterruptedAfterReload(history, previous);

    expect(result.map((item) => item.id)).toEqual(['h1', 'live', 'h2']);
  });

  test('ignores non-interrupted and non-assistant leftovers', () => {
    const previous = [
      message({ id: 'plain', text: 'not interrupted' }),
      { ...message({ id: 'user', role: 'user', text: 'hi' }), interrupted: true } as ChatMessage,
    ];
    const history = [message({ id: 'h1', text: 'answer', timestamp: 1_100 })];

    const result = preserveInterruptedAfterReload(history, previous);

    expect(result.map((item) => item.id)).toEqual(['h1']);
  });

  test('returns a fresh array and does not mutate the history it was given', () => {
    const history = [message({ id: 'h1' })];
    const result = preserveInterruptedAfterReload(history, []);

    expect(result).not.toBe(history);
    expect(history).toHaveLength(1);
  });
});

describe('markInterrupted', () => {
  test('stops streaming and flags the bubble so the UI can offer resume', () => {
    // The reducer keys the in-flight bubble as `run-${runId}`.
    const messages = [{ ...message({ id: 'run-live' }), streaming: true }];
    const result = markInterrupted(messages, 'live');

    expect(result[0].streaming).toBe(false);
    expect(result[0].interrupted).toBe(true);
  });

  test('is a no-op when the run id is not present', () => {
    const messages = [message({ id: 'other' })];
    const result = markInterrupted(messages, 'missing');

    expect(result[0].interrupted).toBeUndefined();
  });
});

describe('interruptedRunIds', () => {
  test('returns the gateway handle of an interrupted assistant bubble', () => {
    const messages = [
      { ...message({ id: 'run-a', runHandle: 'handle-a' }), interrupted: true } as ChatMessage,
      { ...message({ id: 'run-b', runHandle: 'handle-b' }), interrupted: true } as ChatMessage,
      message({ id: 'run-c', runHandle: 'handle-c' }),
    ];
    expect(interruptedRunIds(messages)).toEqual(['handle-a', 'handle-b']);
  });

  test('a bubble with no handle is not a run the gateway ever issued', () => {
    // A chat turn's bubble is keyed by a client-local id. Asking the gateway to
    // resolve that string as a run costs a backend resolve and a round trip per
    // interrupted bubble per recovery window, and can only ever come back an
    // error — so it is never asked about.
    const messages = [
      { ...message({ id: 'run-1762-a1b2c3' }), interrupted: true } as ChatMessage,
      { ...message({ id: 'local-1' }), interrupted: true } as ChatMessage,
      { ...message({ id: 'run-u', role: 'user', runHandle: 'handle-u' }), interrupted: true } as ChatMessage,
    ];
    expect(interruptedRunIds(messages)).toEqual([]);
  });

  test('de-duplicates', () => {
    const messages = [
      { ...message({ id: 'run-a', runHandle: 'handle-a' }), interrupted: true } as ChatMessage,
      { ...message({ id: 'run-a2', runHandle: 'handle-a' }), interrupted: true } as ChatMessage,
    ];
    expect(interruptedRunIds(messages)).toEqual(['handle-a']);
  });
});

describe('settleInterruptedFromRuns', () => {
  test('replaces an interrupted bubble with the run result', () => {
    const messages = [{ ...message({ id: 'run-a', runHandle: 'handle-a', text: 'partial' }), interrupted: true } as ChatMessage];
    const result = settleInterruptedFromRuns(messages, [{ runId: 'handle-a', text: 'the full answer' }]);

    expect(result[0].text).toBe('the full answer');
    expect(result[0].interrupted).toBe(false);
    expect(result[0].streaming).toBe(false);
  });

  test('keeps the partial text when the run reports no text', () => {
    const messages = [{ ...message({ id: 'run-a', runHandle: 'handle-a', text: 'partial' }), interrupted: true } as ChatMessage];
    const result = settleInterruptedFromRuns(messages, [{ runId: 'handle-a' }]);

    expect(result[0].text).toBe('partial');
    expect(result[0].interrupted).toBe(true);
  });

  test('marks a failed run as errored while keeping what was streamed', () => {
    const messages = [{ ...message({ id: 'run-a', runHandle: 'handle-a', text: 'partial' }), interrupted: true } as ChatMessage];
    const result = settleInterruptedFromRuns(messages, [{ runId: 'handle-a', failed: true }]);

    expect(result[0].interrupted).toBe(false);
    expect(result[0].text).toBe('partial');
    expect(result[0].command?.status).toBe('error');
  });

  test('leaves bubbles with no matching resolution alone', () => {
    const messages = [{ ...message({ id: 'run-a', runHandle: 'handle-a' }), interrupted: true } as ChatMessage];
    const result = settleInterruptedFromRuns(messages, [{ runId: 'other', text: 'nope' }]);

    expect(result[0].interrupted).toBe(true);
  });

  test('never touches a bubble that is not interrupted', () => {
    const messages = [message({ id: 'run-a', runHandle: 'handle-a', text: 'settled already' })];
    const result = settleInterruptedFromRuns(messages, [{ runId: 'handle-a', text: 'overwrite me' }]);

    expect(result[0].text).toBe('settled already');
  });

  test('an empty resolution list returns an equivalent fresh array', () => {
    const messages = [message({ id: 'run-a', runHandle: 'handle-a' })];
    const result = settleInterruptedFromRuns(messages, []);

    expect(result).not.toBe(messages);
    expect(result).toEqual(messages);
  });
});
