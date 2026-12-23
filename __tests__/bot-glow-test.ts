import { stoneGlow } from '@/components/avatar/figure-body';

// A box shadow is never drawn under its own box, so the box shows as a dark hole wherever the stone does not cover it.
test('the glow under a stone is cast from a box small enough for the narrowest stone to hide', () => {
  for (const size of [40, 62, 150]) {
    const glow = stoneGlow(size, '#8844cc');
    const near = (value: number) => Math.abs(value - size / 2) / size;
    expect(near(glow.left)).toBeLessThan(0.11);
    expect(near(glow.left + glow.width)).toBeLessThan(0.11);
    expect(near(glow.top + glow.height)).toBeLessThan(0.21);
    const spread = Number(glow.boxShadow.split(' ')[3].replace('px', ''));
    expect((glow.width + spread * 2) / size).toBeCloseTo(0.64, 1);
  }
});
