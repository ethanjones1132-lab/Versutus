import { appEndReasonForGate } from './gate-call';
import { handsfreeEndReasonCopy } from './handsfree-call-copy';

const terminalReasons = [
  ['user', 'user', null],
  [
    'engine',
    'engine-failed',
    'The call ended because the voice engine on your computer stopped working.',
  ],
  [
    'engine-error',
    'engine-failed',
    'The call ended because the voice engine on your computer stopped working.',
  ],
  [
    'engine_open_failed',
    'engine-failed',
    'The call ended because the voice engine on your computer stopped working.',
  ],
  [
    'gate-restart',
    'gate-restart',
    'The call ended because Versutus Gate restarted on your computer.',
  ],
  [
    'voice-disabled',
    'voice-disabled',
    'The call ended because voice calls were turned off on your computer.',
  ],
  [
    'backpressure',
    'backpressure',
    'The call ended because the audio connection couldn’t keep up.',
  ],
  [
    'no-audio-timeout',
    'no-audio-timeout',
    'The call ended because no call audio arrived from this phone.',
  ],
  [
    'network',
    'link-lost',
    'The call ended because the audio link to the PC dropped.',
  ],
  [
    'abandoned',
    'link-lost',
    'The call ended because the audio link to the PC dropped.',
  ],
  ['expired', 'gate-ended', 'Your computer ended the call.'],
  ['unspecified', 'gate-ended', 'Your computer ended the call.'],
] as const;

describe.each(terminalReasons)('Gate terminal reason %s', (wireReason, appReason, copy) => {
  test('maps to its phone-facing reason and sentence', () => {
    const reason = appEndReasonForGate(wireReason);
    expect(reason).toBe(appReason);
    expect(handsfreeEndReasonCopy(reason)).toBe(copy);
  });
});

test('a phone-observed app kill keeps its local reason copy', () => {
  expect(handsfreeEndReasonCopy('app-killed')).toBe('The call ended when Versutus was closed.');
});
