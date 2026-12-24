import { type ElementType } from 'react';
import { Dimensions, PanResponder, StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BaseSheet, houseSheetTone } from '@/components/ui/BaseSheet';
import { Palette } from '@/constants/tokens';
import { BOT_CREST_TONES } from '@/lib/bot-avatar';
import { edgeSheetFrame, SHEET_SIDE, sheetMaxWidth } from '@/lib/motion/sheet-height';
import { mixHex } from '@/lib/stage/composer-light';
import { contrastRatio, hexToLinear, luminance } from '@/lib/stage/lamp';
import { sheetLightPeak } from '@/lib/stage/sheet-light';

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  Easing: { bezier: () => (v: number) => v, elastic: () => (v: number) => v, out: () => 0, cubic: 0 },
  runOnJS: (fn: unknown) => fn,
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: number) => ({ value }),
  withTiming: (value: number) => value,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('@/components/ui/GlassSurface', () => ({ GlassSurface: 'Surface' }));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/PressableScale', () => ({ PressableScale: 'Press' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/lib/haptics', () => ({ haptics: { light: jest.fn(async () => {}) } }));

const PAN = { onMoveShouldSetResponder: () => true };
beforeEach(() => {
  jest.spyOn(PanResponder, 'create').mockReturnValue({ panHandlers: PAN } as never);
});

let view: ReactTestRenderer;
const windowSize = Dimensions.get('window');
async function mount(node: React.ReactElement) {
  await act(async () => {
    view = create(node);
  });
}
afterEach(async () => {
  await act(async () => view?.unmount());
  jest.restoreAllMocks();
});

const host = (testID: string) =>
  view.root.findAll((n) => typeof n.type === 'string' && n.props.testID === testID);
const style = (node: { props: { style?: unknown } }) =>
  StyleSheet.flatten(node.props.style as never) as Record<string, any>;
const sheet = () => view.root.findByType('AnimatedView' as ElementType);
const panned = () =>
  view.root.findAll((n) => typeof n.type === 'string' && n.props.onMoveShouldSetResponder);

test('a sheet with no tone is lit in the house violet, edge to edge', async () => {
  await mount(
    <BaseSheet visible title="Rename" onClose={() => {}}>
      {null}
    </BaseSheet>,
  );
  expect(houseSheetTone(Palette)).toEqual({ from: Palette.accent, to: Palette.accentDeep });
  expect(host('sheet-light')).toHaveLength(1);
  expect(host('sheet-lip')).toHaveLength(1);
  expect(style(sheet()).width).toBe(
    edgeSheetFrame({ windowWidth: windowSize.width, windowHeight: windowSize.height }).width,
  );
  const surface = style(view.root.findByType('Surface' as ElementType));
  expect(surface).toMatchObject({ borderTopLeftRadius: 36, borderTopRightRadius: 36 });
  expect(surface.borderBottomLeftRadius ?? surface.borderRadius).toBe(0);
  expect(surface.backgroundColor).toBe(Palette.backgroundInset);
});

test('the handle, title and note are the drawn sizes, and content keeps the title margin', async () => {
  await mount(
    <BaseSheet visible title="Model" note="One line" onClose={() => {}}>
      {null}
    </BaseSheet>,
  );
  expect(style(host('sheet-handle')[0])).toMatchObject({ width: 38, height: 4, top: 10 });
  const [title, note] = view.root.findAllByType('Text' as ElementType);
  expect(style(title)).toMatchObject({ fontSize: 33, lineHeight: 36, textAlign: 'center' });
  expect(style(note)).toMatchObject({ fontSize: 14.5, textAlign: 'center' });
  expect(style(host('sheet-content')[0]).paddingHorizontal).toBe(SHEET_SIDE);
  expect(SHEET_SIDE).toBe(22);
});

test('content that pads itself is flush to the sheet edges', async () => {
  await mount(
    <BaseSheet visible flush title="Council" onClose={() => {}}>
      {null}
    </BaseSheet>,
  );
  expect(style(host('sheet-content')[0]).paddingHorizontal).toBe(0);
});

test('a hero stands on the top edge in place of the handle, clear of the title', async () => {
  await mount(
    <BaseSheet visible title="Forge" hero={<HeroMark />} onClose={() => {}}>
      {null}
    </BaseSheet>,
  );
  expect(view.root.findAllByType(HeroMark)).toHaveLength(1);
  expect(host('sheet-handle')).toHaveLength(0);
  expect(style(host('sheet-hero')[0])).toMatchObject({ width: 96, height: 96 });
  // The hero's lower half is 48 dp of the sheet; the title starts 14 dp under it.
  expect(style(host('sheet-head')[0]).paddingTop).toBe(48 + 14);
  // The sheet's ceiling includes the hero's upper half, so it never leaves the screen.
  const frame = edgeSheetFrame({
    windowWidth: windowSize.width,
    windowHeight: windowSize.height,
    insetTop: 24,
  });
  expect(style(sheet())).toMatchObject({ paddingTop: 48, maxHeight: frame.maxHeight });
  expect(sheet().props.pointerEvents).toBe('box-none');
  // A hero sheet still swipes away, from the hero and from the title.
  expect(panned().length).toBeGreaterThanOrEqual(2);
});

function HeroMark() {
  return null;
}

test('a sheet that cannot be closed has no handle and no drag', async () => {
  await mount(
    <BaseSheet visible title="Wait">
      {null}
    </BaseSheet>,
  );
  expect(host('sheet-handle')).toHaveLength(0);
  expect(panned()).toHaveLength(0);
});

test('a top sheet is lit and keeps its rounded corners', async () => {
  await mount(
    <BaseSheet visible position="top" title="Pairing required" onClose={() => {}}>
      {null}
    </BaseSheet>,
  );
  expect(host('sheet-light')).toHaveLength(1);
  expect(style(view.root.findByType('Surface' as ElementType)).borderRadius).toBe(36);
  expect(style(sheet()).width).toBe(sheetMaxWidth({ windowWidth: windowSize.width }));
});

test('the light never takes the dimmest text below 4.5:1 where content can start', () => {
  const tones = [...BOT_CREST_TONES, houseSheetTone(Palette)];
  const text = luminance(hexToLinear(Palette.textTertiary));
  for (const tone of tones) {
    const peak = sheetLightPeak(tone.to, Palette.backgroundInset, Palette.textTertiary);
    expect(peak).toBeGreaterThan(0.2);
    // 78 dp down a 270 dp light that halves at 46%.
    const alpha = peak * (1 - 0.5 * (78 / 270 / 0.46));
    const ground = luminance(hexToLinear(mixHex(Palette.backgroundInset, tone.to, alpha)));
    expect(contrastRatio(text, ground)).toBeGreaterThanOrEqual(4.5);
  }
});

const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
  readdirSync(path: string, options: { recursive: boolean }): string[];
};
declare const __dirname: string;

/** Every `<BaseSheet …>` and `<ConfirmSheet …>` opening tag in the app. */
function openingTags(): { file: string; tag: string }[] {
  const root = `${__dirname}/../src`;
  return nodeFs
    .readdirSync(root, { recursive: true })
    .filter((file) => file.endsWith('.tsx'))
    .flatMap((file) => {
      const source = nodeFs.readFileSync(`${root}/${file}`, 'utf8');
      return [...source.matchAll(/<(?:Base|Confirm)Sheet(?=\s)/g)].map((match) => {
        let depth = 0;
        let end = match.index;
        while (end < source.length && !(depth === 0 && source[end] === '>')) {
          if (source[end] === '{') depth += 1;
          if (source[end] === '}') depth -= 1;
          end += 1;
        }
        return { file, tag: source.slice(match.index, end) };
      });
    });
}

test('no sheet passes an eyebrow, and every sheet has a title', () => {
  const tags = openingTags();
  expect(tags.length).toBeGreaterThan(40);
  expect(tags.filter(({ tag }) => /\beyebrow=/.test(tag)).map((t) => t.file)).toEqual([]);
  expect(tags.filter(({ tag }) => !/\btitle=/.test(tag)).map((t) => t.file)).toEqual([]);
});
