import { describe, expect, it } from 'vitest';
import { twoHopEdgeIds } from './graph-path';
const edges = [
  { gid: 'ab', sourceGid: 'A', targetGid: 'B' },
  { gid: 'bc', sourceGid: 'B', targetGid: 'C' },
  { gid: 'cd', sourceGid: 'C', targetGid: 'D' },
  { gid: 'ef', sourceGid: 'E', targetGid: 'F' },
  { gid: 'aa', sourceGid: 'A', targetGid: 'A' },
];
describe('twoHopEdgeIds', () => {
  it('A를 고르면 A–B·B–C만', () => { expect([...twoHopEdgeIds('A', edges)].sort()).toEqual(['ab', 'bc']); });
  it('엣지 없는 노드는 빈 Set', () => { expect(twoHopEdgeIds('X', edges).size).toBe(0); });
  it('자기 자신 엣지를 제외한다', () => { expect(twoHopEdgeIds('A', edges).has('aa')).toBe(false); });
});
