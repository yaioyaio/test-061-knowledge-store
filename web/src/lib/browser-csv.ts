import { toCsv } from './csv';
import { formatNodeLabel } from './node-label';
import type { GraphExploreResponse } from './api';

export function nodeCsvRows(nodes: GraphExploreResponse['nodes']): { headers: string[]; rows: string[][] } {
  return {
    headers: ['gid', 'label', 'type', 'bucket', 'confidenceTag', 'confidence', 'source'],
    rows: nodes.map((n) => [n.gid, formatNodeLabel(n.label), n.type, n.bucketName || n.bucketId, n.confidenceTag, String(n.confidence), n.source ?? '']),
  };
}

export function edgeCsvRows(edges: GraphExploreResponse['edges']): { headers: string[]; rows: string[][] } {
  return { headers: ['gid', 'source', 'type', 'target'], rows: edges.map((e) => [e.gid, e.sourceGid, e.type, e.targetGid]) };
}

export function buildBrowserCsv(tab: 'node' | 'edge', explore: GraphExploreResponse): string {
  const r = tab === 'node' ? nodeCsvRows(explore.nodes) : edgeCsvRows(explore.edges);
  return toCsv(r.headers, r.rows);
}
