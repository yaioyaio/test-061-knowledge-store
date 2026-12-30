import { describe, expect, it } from 'vitest';
import { buildBrowserCsv } from './browser-csv';
describe('buildBrowserCsv', () => {
  it('노드 CSV 첫 줄(머리)에 source가 있다', () => {
    const out = buildBrowserCsv('node', { nodes: [{ gid: 'g1', label: '라벨', type: 'Concept', bucketId: 'b1', bucketName: '버킷', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'docs/store.md' }], edges: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 0, totalNodes: 1 } });
    expect(out.split('\r\n')[0].replace(/^\uFEFF/, '')).toBe('gid,label,type,bucket,confidenceTag,confidence,source');
    expect(out).toContain('docs/store.md');
  });
  it('source가 없으면 빈 칸이다', () => {
    const out = buildBrowserCsv('node', { nodes: [{ gid: 'g1', label: '라벨', type: 'Concept', bucketId: 'b1', bucketName: '버킷', confidenceTag: 'EXTRACTED', confidence: 0.9 }], edges: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 0, totalNodes: 1 } });
    expect(out).toContain('g1,라벨,Concept,버킷,EXTRACTED,0.9,');
  });
});
