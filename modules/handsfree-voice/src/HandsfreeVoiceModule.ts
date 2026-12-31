import { NativeModule, requireNativeModule } from 'expo';

import type {
  HandsfreeAvailability,
  HandsfreeGateLinkBatch,
  HandsfreeGateMediaOptions,
  HandsfreeSpeakOptions,
  HandsfreeStartOutcome,
  HandsfreeStartSessionOptions,
  HandsfreeVoiceModuleEvents,
} from './HandsfreeVoice.types';

// The one native boundary a hands-free call crosses. Every method is a
// request to the platform's own microphone/speech/voice APIs; every event is
// something the platform observed. Nothing here is a provider call and
// nothing here records audio.
export declare class HandsfreeVoiceModule extends NativeModule<HandsfreeVoiceModuleEvents> {
  /** What this device can do, asked before Start is offered. */
  getAvailability(): Promise<HandsfreeAvailability>;
  /**
   * Ask for the call's microphone before the Gate is asked for a session or a
   * start timer is armed, so the OS dialog never sits inside a timed start.
   * `unavailable` means this build cannot preflight; the start still asks
   * natively. iOS does not implement it and answers by the native start.
   */
  requestMicrophonePermission(): Promise<'granted' | 'denied' | 'unavailable'>;
  /**
   * Open a call session and promote the user-visible lifetime. `startId` names
   * this attempt so a later `stopSession` can cancel exactly it; `openUrl` is
   * the call's own thread, which the notification's tap opens.
   */
  startSession(options: HandsfreeStartSessionOptions): Promise<HandsfreeStartOutcome>;
  /** Begin recognizing one listening turn. Answers false if it could not start. */
  startListening(): Promise<boolean>;
  /** Stop the current recognition turn. */
  stopListening(): Promise<void>;
  /** Speak an ordered list of chunks through the call's own audio session. */
  speak(options: HandsfreeSpeakOptions): Promise<boolean>;
  /** Flush the speech queue; never emits a stale completion. */
  stopSpeaking(): Promise<void>;
  /** Mute or unmute recognition without touching reply playback. */
  setMuted(muted: boolean): Promise<void>;
  /** Play the short, bundled send earcon, fire-and-forget. */
  playSendEarcon(): Promise<void>;
  /**
   * End the call and release recognition, TTS, audio focus and the service.
   * With a `startId`, cancels only that attempt — a stale id is ignored so an
   * old cleanup never ends a newer call; without one, this is the user's End.
   */
  stopSession(options?: { startId?: string }): Promise<void>;
  /**
   * Open the Gate media socket for a Gate-powered call: raw PCM up, PCM and
   * JSON frames down. Answers false if the options or phone audio cannot open.
   */
  startGateMedia(options: HandsfreeGateMediaOptions): Promise<boolean>;
  /**
   * The bridged link of a Gate reached through the relay (`startGateMedia` with
   * a `linkId`): native asks for its frames to be sent and is told what the
   * relay socket did. Android only; absent on builds that predate it.
   */
  takeGateFrames?(linkId: string): Promise<HandsfreeGateLinkBatch>;
  gateLinkOpened?(linkId: string): void;
  gateLinkText?(linkId: string, text: string): void;
  gateLinkAudio?(linkId: string, data: string): void;
  gateLinkClosed?(linkId: string, code: number, reason: string): void;
  /** Send one phone → Gate control frame (`mute` | `skip` | `bargein` | `end`). */
  sendGateControl(json: string): Promise<boolean>;
  /** Close the Gate media socket, capture and playback. */
  stopGateMedia(): Promise<void>;
  /**
   * How many Gate frames the media socket opened last has read, counted on the
   * native side (-1 if it failed). It proves the Gate is on the link without relying on the
   * `gate` event reaching JS. Absent on iOS and on builds that predate it.
   */
  gateMediaFramesReceived?(): number;
  /**
   * Whether the microphone is muted right now, as the service and the capture
   * hold it. Answers without waiting on the capture thread, so a mute the Gate
   * never confirmed can be checked against what the phone is really doing.
   * Absent on iOS and on builds that predate it.
   */
  isMuted?(): boolean;
  /**
   * True when a `versutus://call` link carries this app's own HMAC signature
   * and a recent timestamp (§4.4). A link alone never opens the microphone.
   */
  verifyLaunch(url: string): Promise<boolean>;
}

export default requireNativeModule<HandsfreeVoiceModule>('HandsfreeVoice');
