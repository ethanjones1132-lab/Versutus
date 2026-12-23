import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FaceLayer } from '@/components/avatar/face-layer';
import { AVATAR_FORMS, FORM_GEOMETRY } from '@/lib/avatar/forms';
import { AVATAR_FACES } from '@/lib/avatar/look';
import { BOT_CREST_TONES } from '@/lib/bot-avatar';

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  Easing: new Proxy({}, { get: () => () => (v: number) => v }),
  useAnimatedStyle: (make: () => unknown) => make(),
}));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Defs: 'Defs',
  Ellipse: 'Ellipse',
  LinearGradient: 'LinearGradient',
  Path: 'Path',
  RadialGradient: 'RadialGradient',
  Stop: 'Stop',
}));

const value = (v: number) => ({ get: () => v }) as never;
const tracks = { blink: value(1), gazeX: value(0), gazeY: value(0), think: value(0), joy: value(0), cycle: value(0) };
const violetOrb = { form: 'orb', tone: BOT_CREST_TONES[0] } as const;

function draw(face: (typeof AVATAR_FACES)[number], extra: object = {}): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<FaceLayer look={{ ...violetOrb, face, initial: '', ...extra }} size={42} tracks={tracks} />);
  });
  return tree;
}

test.each(AVATAR_FACES)('%s draws without a name to spell', (face) => {
  expect(() => draw(face)).not.toThrow();
});

test.each(AVATAR_FACES)('%s has no broken number in it, on any form or colour', (face) => {
  for (const form of AVATAR_FORMS) {
    const tone = BOT_CREST_TONES[AVATAR_FORMS.indexOf(form) % BOT_CREST_TONES.length];
    expect(JSON.stringify(draw(face, { form, tone }).toJSON())).not.toMatch(/NaN|undefined|Infinity/);
  }
});

test('the face sits where its form keeps it', () => {
  const layer = draw('calm', { form: 'drop' }).toJSON() as unknown as { props: { style: Record<string, number>[] } }[];
  const [style] = [Object.assign({}, ...[layer[0].props.style].flat())];
  const { x, y } = FORM_GEOMETRY.drop.face;
  expect(style.left + style.width / 2).toBeCloseTo((x / 100) * 42, 1);
  expect(style.top + style.height / 2).toBeCloseTo((y / 100) * 42, 1);
});

test('bare draws nothing at all', () => {
  expect(draw('bare').toJSON()).toBeNull();
});
