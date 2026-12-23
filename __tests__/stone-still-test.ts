import { resetStoneStills, stillPixels, stoneStill } from '@/lib/avatar/stone-still';

const mockMakeOffscreen = jest.fn();
let mockFields: unknown;

jest.mock('@/lib/avatar/use-stone-fields', () => ({
  stoneFields: () => mockFields,
  useStoneFields: () => mockFields,
}));
jest.mock('@shopify/react-native-skia', () => ({
  FilterMode: { Linear: 1 },
  MipmapMode: { None: 0 },
  TileMode: { Clamp: 0 },
  ImageFormat: { PNG: 4 },
  Skia: {
    RuntimeEffect: { Make: () => ({ makeShaderWithChildren: () => ({}) }) },
    Path: { MakeFromSVGString: () => ({}) },
    Paint: () => ({ setAntiAlias: jest.fn(), setShader: jest.fn() }),
    Surface: { MakeOffscreen: (w: number, h: number) => mockMakeOffscreen(w, h) },
  },
}));

const violetOrb = { form: 'orb', tone: { from: '#A78BFA', to: '#5B3FD1' } } as const;
const cobaltOrb = { form: 'orb', tone: { from: '#7DA2FF', to: '#2448C8' } } as const;

beforeEach(() => {
  resetStoneStills();
  mockFields = { makeShaderOptions: () => ({}) };
  mockMakeOffscreen.mockReset().mockImplementation(() => ({
    getCanvas: () => ({ scale: jest.fn(), drawPath: jest.fn() }),
    flush: jest.fn(),
    makeImageSnapshot: () => ({ encodeToBase64: () => 'cGl4ZWxz', dispose: jest.fn() }),
    dispose: jest.fn(),
  }));
});

test('one look and size is drawn once', () => {
  const first = stoneStill(violetOrb, 42, 3);
  expect(first).toBe('data:image/png;base64,cGl4ZWxz');
  expect(stoneStill(violetOrb, 44, 3)).toBe(first);
  expect(mockMakeOffscreen).toHaveBeenCalledTimes(1);
  expect(mockMakeOffscreen).toHaveBeenCalledWith(160, 160);
});

test('a new colour is a new still', () => {
  stoneStill(violetOrb, 42, 3);
  stoneStill(cobaltOrb, 42, 3);
  expect(mockMakeOffscreen).toHaveBeenCalledTimes(2);
});

test('the cache holds 48 stills and drops the oldest', () => {
  const tone = (i: number) => ({ form: 'orb', tone: { from: `#0000${(16 + i).toString(16)}`, to: '#000000' } }) as const;
  for (let i = 0; i < 49; i += 1) stoneStill(tone(i), 42, 3);
  stoneStill(tone(48), 42, 3);
  expect(mockMakeOffscreen).toHaveBeenCalledTimes(49);
  stoneStill(tone(0), 42, 3);
  expect(mockMakeOffscreen).toHaveBeenCalledTimes(50);
});

test('sizes round up to a stored size', () => {
  expect([90, 126, 200, 354, 900].map(stillPixels)).toEqual([96, 160, 256, 384, 384]);
});

test('no surface means null, and is asked for again next time', () => {
  mockMakeOffscreen.mockReturnValueOnce(null);
  expect(stoneStill(violetOrb, 42, 3)).toBeNull();
  expect(stoneStill(violetOrb, 42, 3)).not.toBeNull();
});

test('nothing is drawn before the measured forms have loaded', () => {
  mockFields = null;
  expect(stoneStill(violetOrb, 42, 3)).toBeNull();
  expect(mockMakeOffscreen).not.toHaveBeenCalled();
});
