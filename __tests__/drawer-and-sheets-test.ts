import { teamPresence } from '@/lib/activity/presence';
import { providerDisplayName } from '@/lib/gateway/model-selection';
import type { ActivityRun } from '@/lib/gateway/runs';

declare const __dirname: string;

function source(...parts: string[]): string {
  const fs = jest.requireActual('fs') as { readFileSync(path: string, encoding: string): string };
  const sep = __dirname.includes('\\') ? '\\' : '/';
  return fs.readFileSync([__dirname, '..', ...parts].join(sep), 'utf8').replace(/\r\n/g, '\n');
}

function run(id: string, botId: string | undefined, status: ActivityRun['status']): ActivityRun {
  return { id, botId, status, prompt: id, startedAt: 0, events: [] };
}

describe('the drawer says what each teammate is doing', () => {
  test('a waiting run means "needs you", and outranks a run in flight for the same Bot', () => {
    const presence = teamPresence([
      run('a', 'forge', 'running'),
      run('b', 'forge', 'waiting-approval'),
      run('c', 'ledger', 'running'),
      run('d', 'muse', 'complete'),
      run('e', undefined, 'running'),
    ]);
    expect(presence.get('forge')).toBe('needs-you');
    expect(presence.get('ledger')).toBe('working');
    expect(presence.has('muse')).toBe(false);
    expect(presence.size).toBe(2);
    // Order does not matter: working after waiting still reads "needs you".
    expect(teamPresence([run('b', 'forge', 'waiting-approval'), run('a', 'forge', 'running')]).get('forge')).toBe(
      'needs-you',
    );
  });

  test('a restored run whose fate was never learned still means its Bot is working', () => {
    // `unresolved` with no finish of its own: the gateway may still be running
    // it, so the roster must not go quiet about that Bot while the glance and
    // Activity call the same row live.
    const restored: ActivityRun = {
      id: 'restored',
      botId: 'forge',
      status: 'unresolved',
      prompt: 'restored',
      startedAt: 0,
      events: [],
    };
    expect(teamPresence([restored]).get('forge')).toBe('working');
    // A waiting run for the same Bot still outranks it.
    expect(teamPresence([restored, { ...restored, id: 'wait', status: 'waiting-approval' }]).get('forge')).toBe(
      'needs-you',
    );
    // Once a settle learns a real end, the row carries a finish and is quiet.
    expect(teamPresence([{ ...restored, finishedAt: 1 }]).has('forge')).toBe(false);
  });

  test('what waits on the operator wears amber, and work wears the Bot’s own colour', () => {
    const drawer = source('src', 'components', 'nav', 'side-drawer-content.tsx');
    expect(drawer).toContain("state === 'working' ? tone.from : tokens.statusConnecting");
  });
});

describe('the model sheet', () => {
  test('providers read as people write them', () => {
    expect(providerDisplayName('openai')).toBe('OpenAI');
    expect(providerDisplayName('anthropic')).toBe('Anthropic');
    expect(providerDisplayName('xai')).toBe('xAI');
    expect(providerDisplayName('DeepSeek')).toBe('DeepSeek'); // an owner's capitals are kept
    expect(providerDisplayName('  google ')).toBe('Google');
    expect(providerDisplayName('')).toBe('');
  });

  test('a catalog id that names an Object.prototype member reads as an ordinary unknown id', () => {
    // Untrusted gateway catalog ids: on a bare PROVIDER_NAMES[key] lookup these
    // matched inherited Object.prototype members (a function or Object.prototype
    // itself) instead of falling through to the unknown-id path.
    expect(providerDisplayName('constructor')).toBe('Constructor');
    expect(providerDisplayName('toString')).toBe('toString');
    expect(providerDisplayName('__proto__')).toBe('__proto__');
    expect(providerDisplayName('valueOf')).toBe('valueOf');
    for (const id of ['constructor', 'toString', '__proto__', 'valueOf']) {
      const name = providerDisplayName(id);
      expect(typeof name).toBe('string');
      expect(name.length).toBeGreaterThan(0);
    }
    // The pre-existing behaviours still hold through the same own-key check.
    expect(providerDisplayName('DeepSeek')).toBe('DeepSeek'); // an owner's capitals are kept
    expect(providerDisplayName('  google ')).toBe('Google');
    expect(providerDisplayName('')).toBe('');
    expect(providerDisplayName('openai')).toBe('OpenAI');
  });

  test('"Current" in the thread picker is the model the thread runs on, not the Gate default', () => {
    const screen = source('src', 'components', 'chat', 'chat-screen.tsx');
    expect(screen).toContain(
      "currentModel={modelPicker.mode === 'default' ? threadModel ?? activeGateway.model : activeGateway.model}",
    );
    expect(screen).toContain('const modelLabel = threadModel ?? \'Default model\';');
  });

  test('a collapsed provider still shows its true count', () => {
    const sheet = source('src', 'components', 'chat', 'thread-config-sheet.tsx');
    expect(sheet).toContain('count: section.data.length,');
    expect(sheet).toContain('{String(section.count)}');
    expect(sheet).not.toContain('String(section.data.length)');
  });

  test('available is the default and wears nothing; only current and locked are marked', () => {
    const sheet = source('src', 'components', 'chat', 'thread-config-sheet.tsx');
    expect(sheet).not.toContain("'Available'");
    expect(sheet).not.toContain('label="Current"');
    // Chats keep the bar; the current model stands first with a tick instead.
    expect(sheet.match(/<CurrentBar \/>/g)).toHaveLength(1);
    expect(sheet).toContain('<Tick tone={tone} />');
  });
});

describe('the segmented control', () => {
  test('its thumb travels the inner width, so the last segment stays inside the track', () => {
    const control = source('src', 'components', 'ui', 'SegmentedControl.tsx');
    expect(control).toContain('const innerWidth = Math.max(0, trackWidth - Spacing.half * 2);');
    expect(control).toContain('innerWidth / options.length');
  });
});

describe('the session sheet', () => {
  test('the one row that ends something reads as danger; its neighbours do not', () => {
    const sheet = source('src', 'components', 'chat', 'chat-overflow-sheet.tsx');
    expect(sheet.match(/color=\{tokens\.statusDisconnected\}/g)).toHaveLength(1);
    const at = sheet.indexOf('color={tokens.statusDisconnected}');
    expect(sheet.lastIndexOf('label=', at)).toBe(sheet.lastIndexOf('label="Disconnect"', at));
  });
});
