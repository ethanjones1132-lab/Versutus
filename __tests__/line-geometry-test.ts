import { CABLES, cablePoints } from '@/lib/gateway/line-geometry';

describe('cablePoints', () => {
  it.each(['phone', 'pc', 'direct'] as const)('starts and ends on the ends of the %s cable', (cable) => {
    const points = cablePoints(cable, 12);
    const [start, , , end] = CABLES[cable];
    expect(points).toHaveLength(12);
    expect(points[0]).toEqual({ x: start[0], y: start[1] });
    expect(points[11]).toEqual({ x: end[0], y: end[1] });
  });

  it('keeps the prototype’s ends', () => {
    expect(cablePoints('phone', 2)).toEqual([{ x: 87, y: 88 }, { x: 158, y: 92 }]);
    expect(cablePoints('pc', 2)).toEqual([{ x: 192, y: 92 }, { x: 247, y: 82 }]);
    expect(cablePoints('direct', 2)).toEqual([{ x: 87, y: 88 }, { x: 247, y: 82 }]);
  });

  it('spaces its points evenly along the curve, so the light keeps one pace', () => {
    const points = cablePoints('phone', 20);
    const steps = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
    expect(Math.max(...steps) / Math.min(...steps)).toBeLessThan(1.1);
  });
});
