import { describe, expect, it } from 'vitest';
import { layoutGraph } from './graph-layout';

describe('graph-layout', () => {
  it('같은 입력 두 번이 같은 결과', () => {
    const ids = ['a', 'b', 'c'];
    const edges = [{ source: 'a', target: 'b' }];
    expect(layoutGraph(ids, edges, 800, 620, 'force')).toEqual(layoutGraph(ids, edges, 800, 620, 'force'));
    expect(layoutGraph(ids, edges, 800, 620, 'radial')).toEqual(layoutGraph(ids, edges, 800, 620, 'radial'));
  });
  it('좌표가 여백 안이고 NaN이 없다', () => {
    for (const n of [1, 2, 50]) {
      const ids = Array.from({ length: n }, (_, i) => `n${i}`);
      const edges = n > 1 ? [{ source: 'n0', target: 'n1' }] : [];
      for (const mode of ['force', 'radial'] as const) {
        const out = layoutGraph(ids, edges, 800, 620, mode);
        expect(Object.keys(out)).toHaveLength(n);
        for (const p of Object.values(out)) {
          expect(Number.isFinite(p.x)).toBe(true);
          expect(Number.isFinite(p.y)).toBe(true);
          expect(p.x).toBeGreaterThanOrEqual(40);
          expect(p.x).toBeLessThanOrEqual(760);
          expect(p.y).toBeGreaterThanOrEqual(40);
          expect(p.y).toBeLessThanOrEqual(580);
        }
      }
    }
  });
  it('노드 0개면 빈 객체, 1개면 가운데', () => {
    expect(layoutGraph([], [], 800, 620, 'force')).toEqual({});
    expect(layoutGraph(['a'], [], 800, 620, 'force')).toEqual({ a: { x: 400, y: 310 } });
  });
  it('radial에서 연결이 가장 많은 노드가 가운데', () => {
    const out = layoutGraph(['a', 'b', 'c', 'd'], [{ source: 'b', target: 'a' }, { source: 'b', target: 'c' }, { source: 'b', target: 'd' }], 800, 620, 'radial');
    expect(out.b).toEqual({ x: 400, y: 310 });
  });
  it('없는 노드 엣지와 자기 자신 엣지를 줘도 던지지 않는다', () => {
    expect(() => layoutGraph(['a', 'b'], [{ source: 'a', target: 'x' }, { source: 'a', target: 'a' }], 800, 620, 'force')).not.toThrow();
  });
  it('force에서 이어진 두 노드 사이 거리가 이어지지 않은 사이보다 짧다', () => {
    const out = layoutGraph(['a', 'b', 'c', 'd'], [{ source: 'a', target: 'b' }], 800, 620, 'force');
    const dist = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y);
    expect(dist(out.a, out.b)).toBeLessThan(dist(out.c, out.d));
  });
});
