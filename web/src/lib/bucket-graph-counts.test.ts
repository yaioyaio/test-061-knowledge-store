import { describe, expect, it } from 'vitest';
import { formatCount, loadBucketGraphCounts, loadBucketReviewCounts } from './bucket-graph-counts';
describe('loadBucketGraphCounts', () => {
  it('정상 3개 → 3개', async () => { const r = await loadBucketGraphCounts(['a','b','c'], async () => ({ graph: { available: true, nodeCount: 1, relCount: 2 } })); expect(Object.keys(r)).toHaveLength(3); });
  it('available=false·null·던짐 → 빠진다', async () => { expect(await loadBucketGraphCounts(['a'], async () => ({ graph: { available: false, nodeCount: 1, relCount: 2 } }))).toEqual({}); expect(await loadBucketGraphCounts(['a'], async () => null)).toEqual({}); expect(await loadBucketGraphCounts(['a'], async () => { throw new Error('x'); })).toEqual({}); });
  it('동시 호출이 concurrency를 넘지 않는다', async () => { let cur = 0, max = 0; const r = await loadBucketGraphCounts(Array.from({ length: 10 }, (_, i) => `id${i}`), async () => { cur++; max = Math.max(max, cur); await new Promise((res) => setTimeout(res, 5)); cur--; return { graph: { available: true, nodeCount: 1, relCount: 1 } }; }, 4); expect(max).toBeLessThanOrEqual(4); expect(Object.keys(r)).toHaveLength(10); });
  it('ids 비면 {}', async () => { expect(await loadBucketGraphCounts([], async () => null)).toEqual({}); });
  it('formatCount', () => { expect(formatCount(1204)).toBe('1,204'); expect(formatCount(89)).toBe('89'); });
});

describe('loadBucketReviewCounts', () => {
  it('3건·0건·null·던짐이 섞이면 3건짜리만 남는다', async () => {
    const r = await loadBucketReviewCounts(['a','b','c','d'], async (id) => {
      if (id === 'a') return { review: { pendingCount: 3 } };
      if (id === 'b') return { review: { pendingCount: 0 } };
      if (id === 'c') return null;
      throw new Error('x');
    });
    expect(r).toEqual({ a: 3 });
  });
  it('동시 호출이 concurrency를 넘지 않는다', async () => { let cur = 0, max = 0; await loadBucketReviewCounts(Array.from({ length: 10 }, (_, i) => `id${i}`), async () => { cur++; max = Math.max(max, cur); await new Promise((res) => setTimeout(res, 5)); cur--; return { review: { pendingCount: 1 } }; }, 4); expect(max).toBeLessThanOrEqual(4); });
  it('ids 비면 {}', async () => { expect(await loadBucketReviewCounts([], async () => null)).toEqual({}); });
});
