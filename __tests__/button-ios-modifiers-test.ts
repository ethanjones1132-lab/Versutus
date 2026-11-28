/**
 * Contract pins for the SwiftUI-backed kit Button (VS-016 quality scan,
 * 2026-10-11: "iOS Button ignores size, busy, expanded, selected and
 * accessibilityHint").
 *
 * The iOS button used to hard-code `controlSize('large')` and drop every
 * accessibility prop the shared `ButtonProps` promises, so an EmptyState
 * action (size="sm") rendered large and a busy or toggled button announced
 * nothing. These pins hold both halves of the fix:
 *   1. the pure translation helpers in src/components/ui/button-ios.ts,
 *   2. the live Button.ios.tsx wiring itself, scanned off disk so a revert of
 *      the modifiers while keeping the helpers still fails here.
 *
 * The scan logic stays a pure helper over file text; node built-ins come
 * through jest.requireActual because the project ships without @types/node.
 */
declare const __dirname: string;

import {
  accessibilityValueFor,
  controlSizeFor,
  selectedTraitFor,
} from '@/components/ui/button-ios';

const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

describe('iOS kit Button size translation', () => {
  test('sm renders SwiftUI small and every other size renders large', () => {
    expect(controlSizeFor('sm')).toBe('small');
    expect(controlSizeFor('md')).toBe('large');
    expect(controlSizeFor(undefined)).toBe('large');
  });
});

describe('iOS kit Button state translations', () => {
  test('busy becomes a spoken value only while it is set', () => {
    expect(accessibilityValueFor({ busy: true })).toBe('busy');
    expect(accessibilityValueFor({ busy: false })).toBeNull();
  });

  test('expanded announces expanded or collapsed, never nothing', () => {
    expect(accessibilityValueFor({ expanded: true })).toBe('expanded');
    expect(accessibilityValueFor({ expanded: false })).toBe('collapsed');
  });

  test('selected: true rides the isSelected trait, false still announces', () => {
    expect(accessibilityValueFor({ selected: true })).toBeNull();
    expect(accessibilityValueFor({ selected: false })).toBe('not selected');
    expect(selectedTraitFor(true)).toBe(true);
    expect(selectedTraitFor(false)).toBe(false);
    expect(selectedTraitFor(undefined)).toBe(false);
  });

  test('a plain action button announces nothing new', () => {
    expect(accessibilityValueFor({})).toBeNull();
    expect(selectedTraitFor(undefined)).toBe(false);
  });
});

/** Wiring fragments whose presence proves the .ios component forwards each prop. */
const REQUIRED_WIRING = [
  'size,',
  'accessibilityHint: hint,',
  'expanded,',
  'busy,',
  'selected,',
  'controlSize(controlSizeFor(size))',
  'accessibilityHint(hint)',
  "selectedTraitFor(selected) ? [accessibilityAddTraits(['isSelected'])] : []",
  'accessibilityValue(stateValue)',
];

export function missingIosWiring(source: string): string[] {
  return REQUIRED_WIRING.filter((fragment) => !source.includes(fragment));
}

describe('the live iOS button forwards what the helpers translate', () => {
  const SEP = __dirname.includes('\\') ? '\\' : '/';
  const source = nodeFs.readFileSync(
    [__dirname, '..', 'src', 'components', 'ui', 'Button.ios.tsx'].join(SEP),
    'utf8',
  );

  test('Button.ios.tsx wires every translated modifier onto the native button', () => {
    expect(missingIosWiring(source)).toEqual([]);
  });

  test('the hard-coded large control size is gone', () => {
    expect(source).not.toContain("controlSize('large')");
  });
});
