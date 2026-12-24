import { interruptedLine, interruptedSendAgainLabel } from '@/lib/gateway/interrupted-copy';

describe('interruptedSendAgainLabel', () => {
  test('an interrupted bubble says it will send the prompt again', () => {
    expect(interruptedSendAgainLabel()).toBe('Send again');
  });

  test('does not read as a continue of the cut reply', () => {
    expect(interruptedSendAgainLabel()).not.toBe('Resume');
  });
});

test('a dropped connection is said in plain words, and any other reason as it is', () => {
  expect(interruptedLine('Network request failed: the relay connection closed')).toBe(
    'The connection dropped before this finished.',
  );
  expect(interruptedLine('The Gate restarted while this was running.')).toBe(
    'The Gate restarted while this was running.',
  );
  expect(interruptedLine(undefined)).toBeUndefined();
});
