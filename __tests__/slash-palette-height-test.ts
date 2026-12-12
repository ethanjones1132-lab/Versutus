import {
  PALETTE_CHROME,
  PALETTE_LIST_MAX_HEIGHT,
  PALETTE_LIST_MIN_HEIGHT,
  paletteListMaxHeight,
} from '@/lib/motion/slash-palette-height';
import { sheetMaxHeight } from '@/lib/motion/sheet-height';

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

test('palette list keeps full 380 on tall window without IME', () => {
  const h = paletteListMaxHeight({ windowHeight: 812, insetTop: 47, insetBottom: 34 });
  expect(h).toBe(PALETTE_LIST_MAX_HEIGHT);
  expect(h).toBe(380);
});

test('palette list caps at 380 on tall web window without insets', () => {
  expect(paletteListMaxHeight({ windowHeight: 900 })).toBe(380);
});

test('palette list shrinks below 380 on 640px phone with IME open', () => {
  const h = paletteListMaxHeight({
    windowHeight: 640,
    insetTop: 24,
    insetBottom: 42,
    keyboardHeight: 270,
  });
  expect(h).toBeLessThan(PALETTE_LIST_MAX_HEIGHT);
  // Must fit inside the sheet shrunken by the IME, not exceed window - keyboard - chrome
  expect(h).toBeLessThanOrEqual(640 - 270 - 80);
  expect(h).toBeGreaterThanOrEqual(PALETTE_LIST_MIN_HEIGHT);
});

test('palette list bounded by windowHeight minus keyboard and chrome', () => {
  const windowHeight = 640;
  const keyboardHeight = 270;
  const insetTop = 24;
  const insetBottom = 42;
  const h = paletteListMaxHeight({ windowHeight, insetTop, insetBottom, keyboardHeight });
  // chrome leaves breathing room; list must not push past sheet ceiling
  expect(h).toBeLessThanOrEqual(windowHeight - keyboardHeight - 50);
  void PALETTE_CHROME;
});

test('palette list leaves the sheet its full chrome, not six pixels less', () => {
  // The chrome estimate is the list's budget: 116 left the list 6px past the
  // sheet's lower edge, clipping its last row while the keyboard was open.
  expect(PALETTE_CHROME).toBe(122);
  const sheet = sheetMaxHeight({ windowHeight: 640, insetTop: 24, insetBottom: 42, keyboardHeight: 270 });
  expect(paletteListMaxHeight({ windowHeight: 640, insetTop: 24, insetBottom: 42, keyboardHeight: 270 })).toBe(
    sheet - PALETTE_CHROME,
  );
});

test('both sheet lists share one clamping rule', () => {
  // A hand-copied body is how the two chrome budgets drifted apart; the rule
  // lives in sheet-list-height.ts and each list supplies only its constants.
  for (const file of ['slash-palette-height.ts', 'thread-config-list-height.ts']) {
    const src = readSource('src', 'lib', 'motion', file);
    expect(src).toContain('sheetListMaxHeight(');
    expect(src).toContain("from './sheet-list-height'");
    // The old body imported and called sheetMaxHeight itself: the comment may
    // name it, the import may not.
    expect(src).not.toContain("from './sheet-height'");
  }
});

test('palette list never collapses below minimum on tiny or bad window', () => {
  expect(paletteListMaxHeight({ windowHeight: 640, insetTop: 24, insetBottom: 42, keyboardHeight: 320 })).toBeGreaterThanOrEqual(PALETTE_LIST_MIN_HEIGHT);
  expect(paletteListMaxHeight({ windowHeight: 0 })).toBeGreaterThanOrEqual(PALETTE_LIST_MIN_HEIGHT);
  expect(paletteListMaxHeight({ windowHeight: Number.NaN })).toBeGreaterThanOrEqual(PALETTE_LIST_MIN_HEIGHT);
});

test('palette list stays scrollable (keyboard open yields at least min height)', () => {
  const h = paletteListMaxHeight({ windowHeight: 640, insetTop: 10, insetBottom: 10, keyboardHeight: 300 });
  expect(h).toBeGreaterThanOrEqual(PALETTE_LIST_MIN_HEIGHT);
  expect(h).toBeLessThan(PALETTE_LIST_MAX_HEIGHT);
});

test('slash palette component wires dynamic maxHeight via helper', () => {
  const src = readSource('src', 'components', 'chat', 'slash-command-palette.tsx');
  expect(src).toContain('paletteListMaxHeight');
  expect(src).toContain('useWindowDimensions');
  expect(src).toContain('useSafeAreaInsets');
  expect(src).toContain('keyboardHeight');
  expect(src).toContain('maxHeight: listMaxHeight');
  expect(src).toContain('keyboardShouldPersistTaps=\"handled\"');
});

test('palette list height comes only from the dynamic helper, with no dead base copy', () => {
  const src = readSource('src', 'components', 'chat', 'slash-command-palette.tsx');
  // The SectionList always receives the helper's value inline, so a static
  // maxHeight in the style object would never apply — it is gone rather than
  // left to mislead anyone tuning the palette height.
  expect(src).toContain('maxHeight: listMaxHeight');
  expect(src).not.toContain('maxHeight: 380');
  expect(src).not.toMatch(/list:\s*\{[^}]*maxHeight/);
});
