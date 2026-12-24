declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readThreadConfigSource(): string {
  return nodeFs.readFileSync(
    [__dirname, '..', 'src', 'components', 'chat', 'thread-config-sheet.tsx'].join(SEP),
    'utf8',
  );
}

// The thread-config sheet renders two picker cards that already know which
// entry is current: the session card binds `isCurrent = item.id ===
// currentSessionId` (:189, driving borderColor at :209 and the Current Badge
// at :223) and the model card binds `isCurrent = sameModelId(item.id,
// currentDefault) || ...` (:432, driving borderColor at :450 and the Current
// Badge at :465-466). The session card carries selected-only state; the model
// card carries selected + disabled (the disabled half landed after this file
// was written — see thread-config-model-disabled-state-test.ts). PressableScale
// spreads PressableProps (which includes accessibilityState) onto its inner
// Pressable, so binding the existing boolean is a one-line call-site change
// per card, mirroring the run-card.tsx:135 / gateway-capabilities.tsx:48 /
// environment-card.tsx:53 expanded pattern with `selected` instead.
describe('Thread-config picker-card screen-reader state', () => {
  test('the model card declares accessibilityState.selected bound to isCurrent', () => {
    const src = readThreadConfigSource();
    // Anchor on the model card's unique label so the match cannot land on
    // the session card or the section header. The state object also carries
    // disabled (see thread-config-model-disabled-state-test.ts) so the pin
    // allows the trailing disabled half after selected — widened 2026-09-16
    // to `item.available === false || locked` for the model-turn lock.
    expect(src).toMatch(
      /accessibilityLabel=\{`Apply model \$\{name\}`\}[\s\S]*?accessibilityState=\{\{\s*selected:\s*isCurrent,\s*disabled:\s*item\.available === false \|\| locked\s*\}\}/,
    );
  });

  test('both cards keep accessibilityRole="button" byte-identical', () => {
    const src = readThreadConfigSource();
    // Both cards are tappable rows; the role is what the screen reader uses
    // for the control verb. accessibilityState supplements it.
    const roles = src.match(/accessibilityRole="button"/g) ?? [];
    // Model card, section header, model-lock Clear (2026-09-16), Look for new
    // models, and the backend row.
    expect(roles.length).toBe(5);
  });

  test('the picker label stays byte-identical', () => {
    const src = readThreadConfigSource();
    expect(src).toContain('accessibilityLabel={`Apply model ${name}`}');
  });

  test('the model card keeps its disabled gate bound to the availability gate plus the lock', () => {
    const src = readThreadConfigSource();
    // The disabled gate dims unavailable models; the new selected state must
    // follow isCurrent, not bypass the availability gate. The boolean widened
    // 2026-09-16 to `|| locked` (the model-turn lock).
    expect(src).toContain('disabled={item.available === false || locked}');
  });

  test('exactly three accessibilityState props exist in the file', () => {
    const src = readThreadConfigSource();
    // Model card, section-header expanded state (iter-145) and backend row.
    const states = src.match(/accessibilityState=/g) ?? [];
    expect(states.length).toBe(3);
  });
});
