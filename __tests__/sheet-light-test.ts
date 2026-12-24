import { Palette } from '@/constants/tokens';
import { BOT_CREST_TONES } from '@/lib/bot-avatar';
import { mixHex } from '@/lib/stage/composer-light';
import { contrastRatio, hexToLinear, luminance } from '@/lib/stage/lamp';
import { sheetLight } from '@/lib/stage/sheet-light';

jest.mock('react-native-reanimated', () => ({ Easing: { bezier: () => 0, elastic: () => 0 } }));

const BODY = Palette.backgroundInset;
const DIM = Palette.textTertiary;
const lightFor = (hex: string) => sheetLight(hex, BODY, DIM);
const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

function hueAndSaturation(hex: string): { hue: number; saturation: number; lightness: number } {
  const [r, g, b] = channels(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const c = max - min;
  const lightness = (max + min) / 2;
  if (c === 0) return { hue: 0, saturation: 0, lightness };
  const sector = max === r ? ((g - b) / c + 6) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
  return { hue: sector * 60, saturation: c / (1 - Math.abs(2 * lightness - 1)), lightness };
}

const tones = [...BOT_CREST_TONES.map((t) => t.to), Palette.accentDeep];

test.each([
  ['the house violet', Palette.accentDeep, '#34248E'],
  ['Forge’s lagoon', '#12646E', '#0E4E52'],
])('%s comes out a deep colour', (_name, tone, near) => {
  const got = channels(lightFor(tone));
  channels(near).forEach((want, i) => expect(Math.abs(got[i] - want)).toBeLessThanOrEqual(24));
});

test.each(tones)('%s keeps its hue, is never garish, and the dimmest text reads 78 dp down', (tone) => {
  const light = lightFor(tone);
  expect(light).toMatch(/^#[0-9A-F]{6}$/);
  const own = hueAndSaturation(tone);
  const got = hueAndSaturation(light);
  // A grey has no hue to keep.
  if (own.saturation > 0.15) {
    const moved = Math.abs(got.hue - own.hue);
    expect(Math.min(moved, 360 - moved)).toBeLessThanOrEqual(6);
  }
  expect(got.saturation).toBeLessThanOrEqual(0.71);
  expect(got.lightness).toBeLessThanOrEqual(0.365);
  // 270 dp of light, half at 46%: what stands on it 78 dp down.
  const alpha = 1 - 0.5 * (78 / 270 / 0.46);
  const ground = luminance(hexToLinear(mixHex(BODY, light, alpha)));
  expect(contrastRatio(luminance(hexToLinear(DIM)), ground)).toBeGreaterThanOrEqual(4.5);
});

test('a grey tone stays grey', () => {
  expect(hueAndSaturation(lightFor('#646878')).saturation).toBeLessThan(0.12);
});

test('it is as light as the text allows', () => {
  // Any lighter and either the ceiling or the contrast would be broken.
  const got = hueAndSaturation(lightFor('#12646E'));
  const alpha = 1 - 0.5 * (78 / 270 / 0.46);
  const ground = luminance(hexToLinear(mixHex(BODY, lightFor('#12646E'), alpha)));
  expect(got.lightness < 0.36 && contrastRatio(luminance(hexToLinear(DIM)), ground) < 4.65).toBe(true);
});
