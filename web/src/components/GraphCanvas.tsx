'use client';

// 그래프 그림 컴포넌트 (지시 234) — SVG 직접 그리기.
import { useMemo } from 'react';
import { GraphNode, GraphExploreEdge, CommunityItem } from '@/src/lib/api';
import { layoutGraph, LayoutMode } from '@/src/lib/graph-layout';
import { formatNodeLabel } from '@/src/lib/node-label';

export interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: GraphExploreEdge[];
  communities: CommunityItem[];
  selectedGid: string | null;
  onSelect: (gid: string) => void;
  onOpen: (gid: string) => void;
  mode: LayoutMode;
  zoom: number;
}

export default function GraphCanvas(props: GraphCanvasProps) {
  const { nodes, edges, communities, selectedGid, onSelect, onOpen, mode, zoom } = props;
  const positions = useMemo(
    () => layoutGraph(nodes.map((n) => n.gid), edges.map((e) => ({ source: e.sourceGid, target: e.targetGid })), 800, 620, mode),
    [nodes, edges, mode],
  );
  const byGid = new Map(nodes.map((n) => [n.gid, n]));
  const degree = new Map<string, number>();
  for (const e of edges) {
    if (byGid.has(e.sourceGid) && byGid.has(e.targetGid) && e.sourceGid !== e.targetGid) {
      degree.set(e.sourceGid, (degree.get(e.sourceGid) ?? 0) + 1);
      degree.set(e.targetGid, (degree.get(e.targetGid) ?? 0) + 1);
    }
  }
  const z = zoom / 100;
  return (
    <svg role="img" aria-label="그래프" viewBox="0 0 800 620" width="100%" style={{ background: '#fbfcfe', border: '1px solid #d1d5db', borderRadius: '10px' }}>
      <g transform={`translate(${400 * (1 - z)} ${310 * (1 - z)}) scale(${z})`}>
        {edges.map((e) => {
          const a = positions[e.sourceGid]; const b = positions[e.targetGid];
          if (!a || !b) return null;
          const sa = byGid.get(e.sourceGid); const ta = byGid.get(e.targetGid);
          const ambiguous = sa?.confidenceTag === 'AMBIGUOUS' || ta?.confidenceTag === 'AMBIGUOUS';
          const inferred = sa?.confidenceTag === 'INFERRED' || ta?.confidenceTag === 'INFERRED';
          const comm = sa?.communityId ? communities.find((c) => c.id === sa.communityId) : undefined;
          return (
            <line
              key={e.gid}
              data-testid="graph-edge"
              x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              strokeWidth={1.5}
              stroke={ambiguous ? '#9ca3af' : inferred ? '#f59e0b' : comm?.color ?? '#9ca3af'}
              strokeDasharray={ambiguous ? '4 3' : inferred ? '5 3' : undefined}
            />
          );
        })}
        {nodes.map((node) => {
          const p = positions[node.gid];
          if (!p) return null;
          const r = Math.min(30, 13 + 3 * (degree.get(node.gid) ?? 0));
          const ambiguous = node.confidenceTag === 'AMBIGUOUS';
          const comm = node.communityId ? communities.find((c) => c.id === node.communityId) : undefined;
          const fill = ambiguous ? '#ffffff' : comm?.color ?? '#9ca3af';
          const label = formatNodeLabel(node.label);
          const short = label.length > 6 ? label.slice(0, 6) + '…' : label;
          const selected = selectedGid === node.gid;
          return (
            <g
              key={node.gid}
              role="button"
              tabIndex={0}
              aria-label={label}
              aria-pressed={selected}
              onClick={() => onSelect(node.gid)}
              onDoubleClick={() => onOpen(node.gid)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(node.gid); } }}
            >
              {selected && (
                <circle data-testid="graph-selected-ring" cx={p.x} cy={p.y} r={r + 6} fill="none" stroke="#f97316" strokeWidth={2} strokeDasharray="4 3" />
              )}
              <circle
                data-testid="graph-node"
                cx={p.x} cy={p.y} r={r}
                fill={fill}
                stroke={selected ? '#1d4ed8' : ambiguous ? '#9ca3af' : '#ffffff'}
                strokeWidth={selected ? 4 : ambiguous ? 2 : 1}
                strokeDasharray={ambiguous ? '4 3' : undefined}
              />
              <title>{label}</title>
              <text x={p.x} y={p.y} textAnchor="middle" dominantBaseline="middle" fontSize={9} fill={ambiguous ? '#6b7280' : '#ffffff'} pointerEvents="none">
                {short}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}
