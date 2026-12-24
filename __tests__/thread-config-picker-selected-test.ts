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
  test('the session card declares accessibilityState.selected bound to isCurrent', () => {
    const src = readThreadConfigSource();
    // Anchor on the session card's unique label so the match cannot land on
    // the model card or the section header (which use different labels). The
    // label names the row through `sessionLabelTitle`, so a row the operator
    // renamed is announced by the name they gave it — the same name the row
    // prints (see session-pin-rename-sheet-test.ts).
    expect(src).toMatch(
      /accessibilityLabel=\{`Switch to session \$\{sessionLabelTitle\(item\.title, label\)\}`\}[\s\S]*?accessibilityState=\{\{\s*selected:\s*isCurrent\s*\}\}/,
    );
  });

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
    // for the control verb. accessibilityState supplements it. The session
    // row's own controls count too: the delete button, and the Pin and
    // Rename buttons P3 added (a control without a role is announced as a
    // plain view).
    const roles = src.match(/accessibilityRole="button"/g) ?? [];
    // Session card, session-delete button, session Pin, session Rename,
    // model card, section header, model-lock Clear (2026-09-16), and Look for
    // new models, which is the sheet’s own row rather than a kit Button.
    expect(roles.length).toBe(9);
  });

  test('both picker labels stay byte-identical', () => {
    const src = readThreadConfigSource();
    // The session card names the row the way the row prints it — through
    // `sessionLabelTitle`, which prefers the operator's own rename. That is
    // the one deliberate change to this line; the model card's label is
    // untouched.
    expect(src).toContain(
      'accessibilityLabel={`Switch to session ${sessionLabelTitle(item.title, label)}`}',
    );
    expect(src).toContain('accessibilityLabel={`Apply model ${name}`}');
  });

  test('the model card keeps its disabled gate bound to the availability gate plus the lock', () => {
    const src = readThreadConfigSource();
    // The disabled gate dims unavailable models; the new selected state must
    // follow isCurrent, not bypass the availability gate. The boolean widened
    // 2026-09-16 to `|| locked` (the model-turn lock).
    expect(src).toContain('disabled={item.available === false || locked}');
  });

  test('the session-delete gate stays byte-identical', () => {
    const src = readThreadConfigSource();
    // The delete affordance must never appear on the current session; the new
    // selected state must not change which rows offer deletion.
    expect(src).toContain('onDeleteSession && !isCurrent');
    expect(src).toContain('accessibilityLabel={`Delete session ${sessionListTitle(item.title)}`}');
  });

  test('exactly four accessibilityState props exist in the file', () => {
    const src = readThreadConfigSource();
    // Session card + model card (this item) + the section-header expanded
    // state (iter-145). The session-delete button must not grow one.
    const states = src.match(/accessibilityState=/g) ?? [];
    expect(states.length).toBe(4);
  });
});
