// VS-225: the app's own microphone disclosure and the record of the operator's
// agreement to it. Play's User Data policy asks for a prominent in-app notice
// before the microphone is accessed; the call sheet has shown one since it
// landed, and dictation had none. The seam's refusal to start without this
// record is pinned in `voice-speech-recognition-test.ts`; what is pinned here
// is the words, the one stored `true` that records agreement, and that the
// call's own disclosure is untouched by either.

import {
  SPEECH_RECOGNITION_DISCLOSURE,
  SPEECH_RECOGNITION_DISCLOSURE_STORAGE_KEY,
  acknowledgeSpeechRecognitionDisclosure,
  speechRecognitionDisclosureAcknowledged,
  speechRecognitionDisclosureFromStored,
} from '@/lib/voice/mic-disclosure';
import { keyValueStorage } from '@/lib/storage/key-value';

declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(...parts: string[]): string {
  return nodeFs
    .readFileSync([__dirname, '..', ...parts].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: {
    getItem: jest.fn(),
    setItem: jest.fn(),
  },
}));

const storage = keyValueStorage as jest.Mocked<typeof keyValueStorage>;

beforeEach(() => {
  storage.getItem.mockReset();
  storage.setItem.mockReset();
});

describe('the words the operator reads first', () => {
  test('says what is collected, where it goes and that nothing sends itself', () => {
    // The three facts Play's prominence test asks for, in the operator's
    // terms: only while held, speech handed to the phone's recognition service
    // (which may be remote), and no send without a press.
    expect(SPEECH_RECOGNITION_DISCLOSURE).toContain('only while you hold it');
    expect(SPEECH_RECOGNITION_DISCLOSURE).toContain('speech recognition service');
    expect(SPEECH_RECOGNITION_DISCLOSURE).toContain(
      'may process it on this device or on the provider',
    );
    expect(SPEECH_RECOGNITION_DISCLOSURE).toContain('Nothing is sent until you press send');
  });

  test('never reads as always-listening or as a wake-word feature', () => {
    expect(SPEECH_RECOGNITION_DISCLOSURE).not.toMatch(/wake[\s-]?word/i);
    expect(SPEECH_RECOGNITION_DISCLOSURE).not.toMatch(/always-listening/i);
    expect(SPEECH_RECOGNITION_DISCLOSURE).not.toMatch(/full[\s-]?duplex/i);
  });

  test('is dictation’s own sentence, not the call’s', () => {
    // A hold does none of the call's promises: it does not stream while
    // backgrounded and it never auto-sends. Reusing the call's wording would
    // tell a first-time holder something untrue about this control.
    expect(SPEECH_RECOGNITION_DISCLOSURE).not.toContain('streams continuously');
    expect(SPEECH_RECOGNITION_DISCLOSURE).not.toContain('background');
    expect(SPEECH_RECOGNITION_DISCLOSURE).not.toContain('automatically');
  });

  test('the sheet draws the module’s words and offers agreement or nothing', () => {
    const sheet = readSource('src', 'components', 'chat', 'mic-disclosure-sheet.tsx');
    expect(sheet).toContain('SPEECH_RECOGNITION_DISCLOSURE');
    expect(sheet).toContain('label="I agree"');
    expect(sheet).toContain('label="Cancel"');
  });
});

describe('the record of agreement', () => {
  test('only a stored true records it; a missing or foreign entry does not', () => {
    expect(speechRecognitionDisclosureFromStored('true')).toBe(true);
    expect(speechRecognitionDisclosureFromStored('false')).toBe(false);
    expect(speechRecognitionDisclosureFromStored('1')).toBe(false);
    expect(speechRecognitionDisclosureFromStored('')).toBe(false);
    expect(speechRecognitionDisclosureFromStored(null)).toBe(false);
  });

  test('the answer is read from the device, under its own key', async () => {
    storage.getItem.mockResolvedValue('true');
    await expect(speechRecognitionDisclosureAcknowledged()).resolves.toBe(true);
    expect(storage.getItem).toHaveBeenCalledWith(SPEECH_RECOGNITION_DISCLOSURE_STORAGE_KEY);

    storage.getItem.mockResolvedValue(null);
    await expect(speechRecognitionDisclosureAcknowledged()).resolves.toBe(false);
  });

  test('a store that cannot answer has recorded nothing, so the answer is no', async () => {
    storage.getItem.mockRejectedValue(new Error('The database is closed'));
    await expect(speechRecognitionDisclosureAcknowledged()).resolves.toBe(false);
  });

  test('agreeing writes the one stored true', async () => {
    storage.setItem.mockResolvedValue(undefined);
    await expect(acknowledgeSpeechRecognitionDisclosure()).resolves.toBe(true);
    expect(storage.setItem).toHaveBeenCalledWith(
      SPEECH_RECOGNITION_DISCLOSURE_STORAGE_KEY,
      'true',
    );
  });

  test('a refused write answers false rather than claiming an agreement', async () => {
    // The next hold must ask again; a record the device did not keep cannot
    // stand in for the operator's consent.
    storage.setItem.mockRejectedValue(new Error('The database is full'));
    await expect(acknowledgeSpeechRecognitionDisclosure()).resolves.toBe(false);
  });
});
