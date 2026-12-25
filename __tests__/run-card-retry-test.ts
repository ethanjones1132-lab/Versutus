import { describe, expect, test } from '@jest/globals';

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

describe('run card retry affordance', () => {
  test('RunCard exposes an optional onRetry prop that forwards the run prompt', () => {
    // The Activity tab wires Retry for failed / cancelled / unresolved runs.
    // The prop is optional so the existing live card and any other caller
    // stay byte-identical — Retry is opt-in and the finished affordance is
    // gated on both status and prompt, not on the prop alone.
    const src = readSource('src', 'components', 'activity', 'run-card.tsx');
    expect(src).toMatch(/onRetry\?: \(prompt: string\) => void;/);
    expect(src).toMatch(
      /function RunCard\(\{ run, onStop, onOpenTranscript, onRetry(?:, highlighted = false)? \}/,
    );
  });

  test('the Retry button is gated on !live && status !== complete && onRetry && non-empty prompt', () => {
    // The must-still guards: a live run keeps Stop (no Retry alongside — the
    // run is still going); a complete run never gets Retry (it would just
    // re-do finished work); a run with no prompt would forward `/run  ` and
    // the slash command would reply with its own usage line — the card must
    // not invite that.
    const src = readSource('src', 'components', 'activity', 'run-card.tsx');
    expect(src).toMatch(
      /!\s*live\s*&&\s*onRetry\s*&&\s*run\.status\s*!==\s*'complete'\s*&&\s*run\.prompt\.trim\(\)/,
    );
    expect(src).toMatch(/accessibilityLabel="Retry run"/);
    expect(src).toMatch(/Retry run/);
    expect(src).toMatch(/onPress=\{async \(\) => \{[\s\S]*?onRetry\(run\.prompt\)/);
  });

  test('the Retry button uses the established refresh glyph and accent color', () => {
    // The rest of the app (chat overflow Reload, provider Refresh catalog,
    // message actions Retranslate) already uses arrow.clockwise on iOS and
    // refresh on Android / web for the same kind of affordance; the same
    // glyph keeps the activity tab from inventing a fourth icon for retry.
    const src = readSource('src', 'components', 'activity', 'run-card.tsx');
    expect(src).toMatch(
      /name=\{\{\s*ios:\s*'arrow\.clockwise',\s*android:\s*'refresh',\s*web:\s*'refresh'\s*\}\}/,
    );
    expect(src).toMatch(/<Text variant="caption" color="accent">\s*\n\s*Retry run\s*\n\s*<\/Text>/);
  });

  test('the existing live, Stop-run, View-transcript and show-events branches are untouched', () => {
    // must-still: the live branch keeps Stop run (no Retry alongside — the
    // run is still going), the finished branch keeps View transcript, and
    // the show-events toggle is unchanged. A change that "adds a third button"
    // must not silently break the other two.
    const src = readSource('src', 'components', 'activity', 'run-card.tsx');
    expect(src).toMatch(/accessibilityLabel="Stop run"/);
    expect(src).toMatch(/<Icon name=\{\{ ios: 'stop\.fill', android: 'stop', web: 'stop' \}\} size=\{11\}/);
    expect(src).toMatch(/accessibilityLabel="View run transcript"/);
    expect(src).toMatch(/accessibilityLabel=\{expanded \? 'Hide event log' : 'Show event log'\}/);
    expect(src).toMatch(/setExpanded\(\(open\) => !open\)/);
  });
});

describe('runs screen retry wiring', () => {
  test('the Runs page no longer retries a card through sendChatInput', () => {
    const screen = readSource('src', 'app', 'runs.tsx');
    expect(screen).toContain('<Redirect href="/routines" />');
    expect(screen).not.toContain('retryRun');
    expect(screen).not.toContain('sendChatInput');
  });
});