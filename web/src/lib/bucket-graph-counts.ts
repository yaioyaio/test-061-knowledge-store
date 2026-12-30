export type GraphCounts = { nodeCount: number; relCount: number };
export function formatCount(n: number): string { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
export async function loadBucketGraphCounts(ids: string[], fetchStats: (id: string) => Promise<{ graph?: { available: boolean; nodeCount?: number; relCount?: number } } | null>, concurrency = 4): Promise<Record<string, GraphCounts>> {
  const out: Record<string, GraphCounts> = {};
  let idx = 0;
  async function worker() {
    while (idx < ids.length) {
      const id = ids[idx++];
      try {
        const res = await fetchStats(id);
        const g = res?.graph;
        if (g && g.available && typeof g.nodeCount === 'number' && typeof g.relCount === 'number') out[id] = { nodeCount: g.nodeCount, relCount: g.relCount };
      } catch { /* skip */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, () => worker()));
  return out;
}
export async function loadBucketReviewCounts(ids: string[], fetchStats: (id: string) => Promise<{ review?: { pendingCount?: number } } | null>, concurrency = 4): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  let idx = 0;
  async function worker() {
    while (idx < ids.length) {
      const id = ids[idx++];
      try {
        const res = await fetchStats(id);
        const p = res?.review?.pendingCount;
        if (typeof p === 'number' && p > 0) out[id] = p;
      } catch { /* skip */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, () => worker()));
  return out;
}
