import {
  CODEX_DISCLOSURE,
  GROK_DISABLED_REASON,
  LOCAL_DISCLOSURE,
  VOICE_ENGINE_ROWS,
  voiceEngineDisclosure,
  voiceEngineReadinessCopy,
  voiceUsageCopy,
} from '@/lib/voice/voice-engine-copy';
import { HANDSFREE_DISCLOSURE } from '@/lib/voice/handsfree-call-copy';

declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as { readFileSync(path: string, encoding: string): string };

function readSource(...parts: string[]): string {
  return nodeFs
    .readFileSync([__dirname, '..', ...parts].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

describe('the engine rows Settings and the start sheet share', () => {
  test('lists automatic, this PC, ChatGPT and this phone, in order', () => {
    expect(VOICE_ENGINE_ROWS.map((row) => row.id)).toEqual(['auto', 'local', 'codex', 'phone']);
  });

  test('every row names itself and explains its cost and reach', () => {
    for (const row of VOICE_ENGINE_ROWS) {
      expect(row.label.length).toBeGreaterThan(0);
      expect(row.summary.length).toBeGreaterThan(0);
      expect(row.disclosure.length).toBeGreaterThan(0);
    }
  });

  test('the local disclosure names the PC, the encrypted link and continuous streaming', () => {
    expect(LOCAL_DISCLOSURE).toContain('Versutus on your PC');
    expect(LOCAL_DISCLOSURE).not.toContain('nowhere else');
    expect(LOCAL_DISCLOSURE).toContain('streams continuously');
    expect(LOCAL_DISCLOSURE).toContain('unmuted');
    expect(LOCAL_DISCLOSURE).toContain('encrypted link');
    expect(LOCAL_DISCLOSURE).toContain('Nothing is recorded');
  });

  test('the local disclosure says speech auto-sends and how to end the call', () => {
    expect(LOCAL_DISCLOSURE).toContain('when you pause');
    expect(LOCAL_DISCLOSURE).toContain('End it here');
  });

  test('the codex disclosure names OpenAI, the plan allowance and the transport', () => {
    expect(CODEX_DISCLOSURE).toContain('OpenAI');
    expect(CODEX_DISCLOSURE).toContain("ChatGPT plan's voice allowance");
    expect(CODEX_DISCLOSURE).toContain('streams continuously');
    expect(CODEX_DISCLOSURE).toContain('unmuted');
    expect(CODEX_DISCLOSURE).toContain('encrypted link');
  });

  test('every engine disclosure says audio streams continuously while the call is unmuted', () => {
    for (const row of VOICE_ENGINE_ROWS) {
      expect(row.disclosure).toContain('streams continuously');
      expect(row.disclosure).toContain('unmuted');
    }
  });

  test('every engine disclosure says speech auto-sends and how to end', () => {
    for (const row of VOICE_ENGINE_ROWS) {
      expect(row.disclosure).toContain('sent automatically');
      expect(row.disclosure).toContain('End it here');
    }
  });

  test('no engine claims the audio goes nowhere else', () => {
    for (const row of VOICE_ENGINE_ROWS) {
      expect(row.disclosure).not.toContain('nowhere else');
    }
  });

  test('the phone row keeps the Phase 0 disclosure verbatim', () => {
    expect(voiceEngineDisclosure('phone')).toBe(HANDSFREE_DISCLOSURE);
  });

  test('the phone summary does not claim audio never leaves the phone', () => {
    const phone = VOICE_ENGINE_ROWS.find((row) => row.id === 'phone');
    expect(phone?.summary).not.toContain('never leaves the phone');
    expect(phone?.summary).toContain('speech service');
    expect(phone?.summary).toContain('may send your voice');
  });

  test('an unknown preference still shows the phone disclosure, never a blank', () => {
    expect(voiceEngineDisclosure('grok' as never)).toBe(HANDSFREE_DISCLOSURE);
  });

  test('the Grok row explains why it cannot be chosen', () => {
    expect(GROK_DISABLED_REASON).toContain('dictation only');
    expect(GROK_DISABLED_REASON).toContain('text brain');
  });
});

describe('readiness copy per engine state', () => {
  test('a ready engine says so', () => {
    expect(voiceEngineReadinessCopy('ready')).toBe('Ready.');
  });

  test('the Gate reason wins when there is one', () => {
    expect(voiceEngineReadinessCopy('disabled', 'Codex realtime needs an API key.')).toBe(
      'Codex realtime needs an API key.',
    );
  });

  test('every state has a sentence even without a reason', () => {
    for (const state of [
      'not-installed',
      'installing',
      'starting',
      'unavailable',
      'over-allowance',
      'disabled',
    ] as const) {
      expect(voiceEngineReadinessCopy(state).length).toBeGreaterThan(0);
    }
  });

  test('the installing state says an install is running', () => {
    expect(voiceEngineReadinessCopy('installing')).toBe('Installing on the PC…');
  });
});

describe('Settings renders one Voice section from these words', () => {
  const settings = readSource('src', 'app', 'gateway', 'settings.tsx');

  test('reads the Gate capabilities and the shipped rows', () => {
    expect(settings).toContain("'voice.capabilities'");
    expect(settings).toContain('VOICE_ENGINE_ROWS');
    expect(settings).toContain('voiceEngineReadinessCopy');
  });

  test('saves the choice and shows the disabled Grok row', () => {
    expect(settings).toContain('saveAppSettings({ voiceEngine');
    expect(settings).toContain('GROK_ROW_LABEL');
    expect(settings).toContain('GROK_DISABLED_REASON');
  });

  test('the phone row is always offered, and audio never leaves it by default', () => {
    expect(settings).toContain("if (id === 'phone') return 'Always available on this phone.'");
  });

  test('a not-installed PC can be installed from the phone', () => {
    expect(settings).toContain("'voice.install.start'");
    expect(settings).toContain('Install on this PC');
  });

  test('the install row reports progress from the Gate', () => {
    expect(settings).toContain("'voice.install.status'");
  });

  test("shows today's minutes and the last error", () => {
    expect(voiceUsageCopy({ localMinutes: 12, codexMinutes: 0 }, null)).toBe(
      'Today: 12 min on this PC, 0 min on ChatGPT.',
    );
    expect(voiceUsageCopy(undefined, null)).toBe('No voice calls today.');
    expect(voiceUsageCopy({ localMinutes: 0, codexMinutes: 3 }, 'network')).toBe(
      'Today: 0 min on this PC, 3 min on ChatGPT. Last error: network.',
    );
    expect(settings).toContain('voiceUsageCopy');
  });

  test('a refused voice.capabilities read does not claim a measured zero', () => {
    expect(voiceUsageCopy(undefined, null, 'error')).toBe('Usage unknown.');
    expect(voiceUsageCopy(undefined, null, 'error')).not.toBe('No voice calls today.');
    // Settings maps its refused read state onto the usage line, so a failure
    // names itself there instead of printing the measured-zero sentence.
    expect(settings).toContain('voiceUsageReadState');
    expect(settings).toContain("voiceCheckState === 'failed' ? 'error'");
  });

  test('a read still in flight is not a measured zero either', () => {
    expect(voiceUsageCopy(undefined, null, 'loading')).toBe('Checking usage on this PC…');
    expect(voiceUsageCopy(undefined, null, 'loading')).not.toBe('No voice calls today.');
    expect(settings).toContain("voiceCheckState === 'checking' ? 'loading'");
  });

  test('the refresh after an install publishes the same read state as the first read', () => {
    expect(settings).toContain('applyVoiceRead({ ok: true, capabilities: read })');
    expect(settings).not.toContain('setVoiceCapabilities(read)');
  });
});

test('the phone summary says plainly that the phone\'s speech service may send audio away', () => {
  const phone = VOICE_ENGINE_ROWS.find((row) => row.id === 'phone');
  expect(phone?.summary).toMatch(/may send your voice/);
  expect(phone?.summary).not.toMatch(/on-device/i);
});
