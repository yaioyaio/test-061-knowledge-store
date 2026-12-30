'use client';

// 그래프 그림 컴포넌트 (지시 234) — SVG 직접 그리기.
import { useMemo } from 'react';
import { GraphNode, GraphExploreEdge, CommunityItem } from '@/src/lib/api';
import { layoutGraph, LayoutMode } from '@/src/lib/graph-layout';
import { formatNodeLabel } from '@/src/lib/node-label';
import { splitNodeLabel } from '@/src/lib/graph-label';

export interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: GraphExploreEdge[];
  communities: CommunityItem[];
  selectedGid: string | null;
  onSelect: (gid: string) => void;
  onOpen: (gid: string) => void;
  mode: LayoutMode;
  zoom: number;
  showLabels?: boolean;
  highlightEdgeIds?: Set<string>;
}

export default function GraphCanvas(props: GraphCanvasProps) {
  const { nodes, edges, communities, selectedGid, onSelect, onOpen, mode, zoom, showLabels = true, highlightEdgeIds = new Set<string>() } = props;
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
    <svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="그래프" viewBox="0 0 800 620" width="100%" style={{ background: '#fbfcfe', border: '1px solid #d1d5db', borderRadius: '10px' }}>
      <g transform={`translate(${400 * (1 - z)} ${310 * (1 - z)}) scale(${z})`}>
        {edges.map((e) => {
          const a = positions[e.sourceGid]; const b = positions[e.targetGid];
          if (!a || !b) return null;
          const sa = byGid.get(e.sourceGid); const ta = byGid.get(e.targetGid);
          const ambiguous = sa?.confidenceTag === 'AMBIGUOUS' || ta?.confidenceTag === 'AMBIGUOUS';
          const inferred = sa?.confidenceTag === 'INFERRED' || ta?.confidenceTag === 'INFERRED';
          const comm = sa?.communityId ? communities.find((c) => c.id === sa.communityId) : undefined;
          const highlighted = highlightEdgeIds.has(e.gid);
          return (
            <line
              key={e.gid}
              data-testid="graph-edge"
              data-highlight={highlighted ? 'true' : undefined}
              x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              strokeWidth={highlighted ? 4 : 1.5}
              stroke={highlighted ? '#f97316' : ambiguous ? '#9ca3af' : inferred ? '#f59e0b' : comm?.color ?? '#9ca3af'}
              opacity={highlighted ? 0.85 : undefined}
              strokeDasharray={highlighted ? undefined : ambiguous ? '4 3' : inferred ? '5 3' : undefined}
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
          const { lines, fontSize } = splitNodeLabel(label, r);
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
              {showLabels && (
                <text x={p.x} textAnchor="middle" fontSize={fontSize} fontWeight={r >= 26 ? 700 : undefined} fill={ambiguous ? '#6b7280' : '#ffffff'} pointerEvents="none">
                  {lines.length === 1 ? (
                    <tspan x={p.x} y={p.y + fontSize * 0.35}>{lines[0]}</tspan>
                  ) : (
                    <>
                      <tspan x={p.x} y={p.y - 2}>{lines[0]}</tspan>
                      <tspan x={p.x} y={p.y + fontSize}>{lines[1]}</tspan>
                    </>
                  )}
                </text>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
