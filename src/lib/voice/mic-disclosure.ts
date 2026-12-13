// ─── The microphone's own disclosure ───────────────────────────────────────
// Play's User Data policy asks for the app's OWN prominent disclosure before
// the microphone is accessed — the operating system's dialog does not satisfy
// it on the app's behalf. Hands-free calls have shown one since the call sheet
// landed. Dictation, the composer's hold, asked the platform and started the
// recognizer with nothing of its own, so a phone that had never started a call
// was recorded having agreed to nothing but the OS prompt (VS-225).
//
// This module holds the words and the record of the operator's agreement. The
// seam (`speech-recognition.ts`) reads that record before it asks the platform
// for anything, so a surface cannot start a hold by forgetting to check; the
// sheet in `components/chat/mic-disclosure-sheet.tsx` draws these words and
// writes the record when the operator agrees.
//
// The record is stored, so the disclosure is a first-run moment rather than a
// toll on every hold. It is read on every start rather than cached in memory:
// a read that fails is no acknowledgement, and closing the microphone on a
// store that cannot answer is the honest side to fail on.

import { keyValueStorage } from '@/lib/storage/key-value';

/** Where the operator's agreement is remembered on this device. */
export const SPEECH_RECOGNITION_DISCLOSURE_STORAGE_KEY =
  'versutus:speech-disclosure-acknowledged';

/**
 * What dictation does with the microphone, in the operator's own terms. It
 * names the two facts Play's prominence test asks for — what is collected
 * (speech) and where it goes (the phone's speech recognition service, which
 * may be remote) — and the fact that makes this control safe to try: no hold
 * sends anything.
 *
 * Deliberately dictation's own sentence rather than the call's: a call streams
 * continuously, survives backgrounding and auto-sends, and a hold does none of
 * those. Telling a first-time holder they will be recorded while backgrounded
 * would be a false disclosure in the other direction.
 */
export const SPEECH_RECOGNITION_DISCLOSURE =
  'Voice input turns the microphone on only while you hold it. Your speech goes to your phone’s speech recognition service, which may process it on this device or on the provider’s servers, and comes back as text in the message box for you to review. Nothing is sent until you press send.';

/**
 * Whether a stored value records the agreement. Only the one `true` the
 * writer stores counts: a missing entry, a denied write and anything a future
 * version might hold under the key are all "not yet acknowledged".
 */
export function speechRecognitionDisclosureFromStored(raw: string | null): boolean {
  return raw === 'true';
}

/** Whether the operator has agreed to the disclosure on this device. */
export async function speechRecognitionDisclosureAcknowledged(): Promise<boolean> {
  try {
    return speechRecognitionDisclosureFromStored(
      await keyValueStorage.getItem(SPEECH_RECOGNITION_DISCLOSURE_STORAGE_KEY),
    );
  } catch {
    // A store that cannot answer has recorded nothing: ask again, never assume
    // a consent this device does not hold.
    return false;
  }
}

/**
 * Record the operator's agreement and answer whether it is stored. The
 * caller's button has already read what the sheet shows, so a refused write
 * must not be reported as agreement: the next hold asks again rather than
 * running on a consent the device did not keep.
 */
export async function acknowledgeSpeechRecognitionDisclosure(): Promise<boolean> {
  try {
    await keyValueStorage.setItem(SPEECH_RECOGNITION_DISCLOSURE_STORAGE_KEY, 'true');
    return true;
  } catch {
    return false;
  }
}
