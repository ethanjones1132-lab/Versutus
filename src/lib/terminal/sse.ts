import { base64ToBytes } from '@/lib/encoding';
import type { ScreenFrame } from '@/lib/terminal/screen';

export type TerminalSseFrame = {
  event?: string;
  data: string;
};

/**
 * What to do with one terminal SSE frame. `skip` means the payload was not
 * usable JSON (or not an object). The pump keeps reading; the shell stays up.
 */
export type TerminalSseAction =
  | { kind: 'skip' }
  | { kind: 'sid'; sid: string; mode: 'pty' | 'line'; cols?: number; rows?: number; reason?: string }
  | { kind: 'screen'; frame: ScreenFrame }
  | { kind: 'error'; message: string; code?: string }
  // Another of this person's streams took a waiting shell.
  | { kind: 'detached' }
  | { kind: 'exit'; code: number }
  | { kind: 'output'; chunk: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseFrameObject(data: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(data);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function decodeBase64Utf8(base64: string): string {
  // Previously this returned '' when `atob` was missing, so the pane showed a
  // connected session producing no output and reported nothing wrong -- the
  // silent-empty failure the Gate goes out of its way to avoid for chat turns.
  // Decoding directly removes both the dependency and the silent branch.
  return new TextDecoder().decode(base64ToBytes(base64));
}

/**
 * Interpret one terminal SSE frame. Named events (`session`, `error`, `exit`)
 * are JSON objects. A truncated or non-object payload is skipped so one bad
 * event cannot end the shell. Unnamed frames are base64 UTF-8 output.
 */
export function parseTerminalSseEvent(evt: TerminalSseFrame): TerminalSseAction {
  if (evt.event === 'session') {
    const payload = parseFrameObject(evt.data);
    if (!payload) return { kind: 'skip' };
    const error = payload.error;
    if (typeof error === 'string' && error) {
      return { kind: 'error', message: error, ...(typeof payload.code === 'string' ? { code: payload.code } : {}) };
    }
    const sid = payload.sid;
    if (typeof sid !== 'string' || !sid) return { kind: 'skip' };
    // An older Gate names no mode: it only has line mode.
    if (payload.mode === 'pty') {
      return {
        kind: 'sid',
        sid,
        mode: 'pty',
        ...(typeof payload.cols === 'number' ? { cols: payload.cols } : {}),
        ...(typeof payload.rows === 'number' ? { rows: payload.rows } : {}),
      };
    }
    return { kind: 'sid', sid, mode: 'line', ...(typeof payload.reason === 'string' ? { reason: payload.reason } : {}) };
  }
  if (evt.event === 'detached') return { kind: 'detached' };
  if (evt.event === 'screen') {
    const payload = parseFrameObject(evt.data);
    if (!payload || !Array.isArray(payload.lines)) return { kind: 'skip' };
    return { kind: 'screen', frame: payload as unknown as ScreenFrame };
  }
  if (evt.event === 'error') {
    const payload = parseFrameObject(evt.data);
    if (!payload) return { kind: 'skip' };
    const error = payload.error;
    return {
      kind: 'error',
      message: typeof error === 'string' ? error : 'Terminal error',
    };
  }
  if (evt.event === 'exit') {
    const payload = parseFrameObject(evt.data);
    if (!payload) return { kind: 'skip' };
    const code = payload.code;
    return { kind: 'exit', code: typeof code === 'number' ? code : 0 };
  }
  return { kind: 'output', chunk: decodeBase64Utf8(evt.data) };
}
