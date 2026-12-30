export function twoHopEdgeIds(selectedGid: string, edges: Array<{ gid: string; sourceGid: string; targetGid: string }>): Set<string> {
  const result = new Set<string>();
  const firstNeighbors = new Set<string>();
  for (const e of edges) {
    if (e.sourceGid === e.targetGid) continue;
    if (e.sourceGid === selectedGid || e.targetGid === selectedGid) {
      result.add(e.gid);
      firstNeighbors.add(e.sourceGid === selectedGid ? e.targetGid : e.sourceGid);
    }
  }
  for (const e of edges) {
    if (e.sourceGid === e.targetGid || result.has(e.gid)) continue;
    if (firstNeighbors.has(e.sourceGid) || firstNeighbors.has(e.targetGid)) result.add(e.gid);
  }
  return result;
}
