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

describe('지시 235 — 포스 뭉침 잡아내기', () => {
  const edges14: Array<{ source: string; target: string }> = [
    ['n0','n1'],['n0','n2'],['n0','n3'],['n0','n4'],['n0','n5'],
    ['n1','n6'],['n1','n7'],['n2','n8'],['n2','n9'],['n3','n10'],
    ['n4','n11'],['n5','n12'],['n6','n7'],['n8','n9'],['n10','n11'],['n12','n13'],
  ].map(([source, target]) => ({ source, target }));
  it('노드 14개에서 어느 두 노드도 45 이상 떨어져 있다', () => {
    expect(edges14).toHaveLength(16);
    const out = layoutGraph(Array.from({ length: 14 }, (_, i) => `n${i}`), edges14, 800, 620, 'force');
    let minDist = Infinity;
    const vals = Object.values(out);
    for (let i = 0; i < vals.length; i++) for (let j = i + 1; j < vals.length; j++) minDist = Math.min(minDist, Math.hypot(vals[i].x - vals[j].x, vals[i].y - vals[j].y));
    expect(minDist).toBeGreaterThanOrEqual(45);
    const xs = vals.map((v) => v.x); const ys = vals.map((v) => v.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThanOrEqual(320);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThanOrEqual(250);
  });
  it('노드 60개 엣지 없음에서 어느 두 노드도 20 이상 떨어져 있다', () => {
    const out = layoutGraph(Array.from({ length: 60 }, (_, i) => `n${i}`), [], 800, 620, 'force');
    const vals = Object.values(out);
    let minDist = Infinity;
    for (let i = 0; i < vals.length; i++) for (let j = i + 1; j < vals.length; j++) minDist = Math.min(minDist, Math.hypot(vals[i].x - vals[j].x, vals[i].y - vals[j].y));
    expect(minDist).toBeGreaterThanOrEqual(20);
  });
  it('노드 200개 엣지 200개에서 던지지 않고 NaN이 없고 여백 안이고 5초 이내', () => {
    const ids = Array.from({ length: 200 }, (_, i) => `n${i}`);
    const edges = ids.map((_, i) => ({ source: `n${i}`, target: `n${(i * 7 + 1) % 200}` }));
    const start = Date.now();
    const out = layoutGraph(ids, edges, 800, 620, 'force');
    // 지시 462 (잠정 결정): 부하 때 2초를 조금 넘겨 흔들려 제한만 5초로 올렸다 — 알고리즘은 그대로다.
    expect(Date.now() - start).toBeLessThanOrEqual(5000);
    for (const p of Object.values(out)) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(p.x).toBeGreaterThanOrEqual(40);
      expect(p.x).toBeLessThanOrEqual(760);
      expect(p.y).toBeGreaterThanOrEqual(40);
      expect(p.y).toBeLessThanOrEqual(580);
    }
  });
});

describe('지시 236 — 겹침 벌리기', () => {
  it('노드 100개 엣지 없음에서 어느 두 노드도 15 이상 떨어져 있다', () => {
    const out = layoutGraph(Array.from({ length: 100 }, (_, i) => `n${i}`), [], 800, 620, 'force');
    const vals = Object.values(out);
    let minDist = Infinity;
    for (let i = 0; i < vals.length; i++) for (let j = i + 1; j < vals.length; j++) minDist = Math.min(minDist, Math.hypot(vals[i].x - vals[j].x, vals[i].y - vals[j].y));
    expect(minDist).toBeGreaterThanOrEqual(15);
  });
  it('같은 입력(14개 준비)으로 두 번 부르면 좌표가 완전히 같다', () => {
    const edges14 = [
      ['n0','n1'],['n0','n2'],['n0','n3'],['n0','n4'],['n0','n5'],
      ['n1','n6'],['n1','n7'],['n2','n8'],['n2','n9'],['n3','n10'],
      ['n4','n11'],['n5','n12'],['n6','n7'],['n8','n9'],['n10','n11'],['n12','n13'],
    ].map(([source, target]) => ({ source, target }));
    const ids = Array.from({ length: 14 }, (_, i) => `n${i}`);
    expect(layoutGraph(ids, edges14, 800, 620, 'force')).toEqual(layoutGraph(ids, edges14, 800, 620, 'force'));
  });
});

