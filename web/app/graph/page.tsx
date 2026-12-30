'use client';

/**
 * 그래프 탐색기 화면 (화면 08) — 버킷 노드 목록 탐색.
 * 규격: 목업 SCREEN-08-GRAPH-EXPLORER, API 명세 §4.4 GET /graph/explore.
 * 뷰어(그림)는 필수(요구사항 F8) — 에디터(노드·엣지 생성/수정)만 보류.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Card, Heading, Stack, Text } from '@astryxdesign/core';
import { graph, GraphNode, GraphExploreEdge, CommunityItem, ApiError } from '@/src/lib/api';
import GraphCanvas from '@/src/components/GraphCanvas';
import { LayoutMode } from '@/src/lib/graph-layout';
import { formatNodeLabel } from '@/src/lib/node-label';
import { userMessage } from '@/src/lib/user-message';
import { nodePath } from '@/src/lib/gid';
import { confidencePillStyle } from '@/src/lib/confidence-pill';
import { buildGraphHtml } from '@/src/lib/graph-export';
import { twoHopEdgeIds } from '@/src/lib/graph-path';
import { MOCK_SCREEN_08_BUCKETS, MOCK_SCREEN_08_NODE_TYPES, MOCK_SCREEN_08_COMMUNITIES, MOCK_SCREEN_08_EDGE_TAG_LABEL } from '@/src/lib/mock/screen-08';

const CONFIDENCE_OPTIONS = [
  { value: 'all', label: '전체 (AMBIGUOUS 포함)' },
  { value: 'exclude-ambiguous', label: '전체 (AMBIGUOUS 제외)' },
];

export default function GraphExplorerPage() {
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphExploreEdge[]>([]);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('force');
  const [zoom, setZoom] = useState(100);
  const [communities, setCommunities] = useState<CommunityItem[]>([]);
  const [meta, setMeta] = useState<{
    storesQueried: number;
    nodeCount: number;
    edgeCount?: number;
    truncated?: boolean;
  } | null>(null);
  const [confidence, setConfidence] = useState('all');
  const [selectedGid, setSelectedGid] = useState<string | null>(null);
  const [neighborCount, setNeighborCount] = useState<{ gid: string; count: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [hideOrphans, setHideOrphans] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [pathMode, setPathMode] = useState(false);

  function handleExport() {
    const svg = document.querySelector('svg[aria-label="그래프"]');
    if (!svg) return;
    const html = buildGraphHtml(svg.outerHTML, '지식 스튜디오 그래프');
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'graph.html';
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  }
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    async function load() {
      try {
        const res = await graph.explore(undefined, 200, confidence);
        setNodes(res.nodes);
        setEdges(res.edges ?? []);
        setSelectedGid((v) => (v && !res.nodes.some((n) => n.gid === v) ? null : v));
        setMeta(res.meta);
        // 커뮤니티 목록 로드 (화면 08 범례 — SDD §2.5)
        const commRes = await graph.communities();
        setCommunities(commRes.items);
      } catch (err) {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '그래프를 불러오지 못했습니다.'));
        }
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [confidence, router]);

  useEffect(() => {
    if (!selectedGid) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await graph.getNeighbors(selectedGid, 200);
        if (!cancelled) setNeighborCount({ gid: selectedGid, count: res.items.length >= 200 || (res.count ?? 0) > 200 ? 201 : res.items.length });
      } catch (err) {
        if (err instanceof ApiError && err.problem.status === 401) router.replace('/login');
        if (!cancelled) setNeighborCount(null);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedGid, router]);

  const connectedGids = new Set<string>();
  for (const e of edges) {
    if (e.sourceGid !== e.targetGid) { connectedGids.add(e.sourceGid); connectedGids.add(e.targetGid); }
  }
  const visibleNodes = hideOrphans ? nodes.filter((n) => connectedGids.has(n.gid)) : nodes;
  const visibleEdges = hideOrphans ? edges.filter((e) => visibleNodes.some((n) => n.gid === e.sourceGid) && visibleNodes.some((n) => n.gid === e.targetGid)) : edges;
  const highlightEdgeIds = pathMode && selectedGid ? twoHopEdgeIds(selectedGid, edges) : new Set<string>();

  return (
    <Stack direction="horizontal" gap={5} style={{ padding: '8px 4px', alignItems: 'stretch' }}>
      <Card padding={5} style={{ width: '200px', display: 'flex', flexDirection: 'column', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px' }}>
        <Stack gap={3} style={{ flex: 1 }}>
          <Text style={{ color: '#111827', fontSize: '13px', fontWeight: 700 }}>필터</Text>
          <Stack gap={2}>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>버킷</Text>
            {MOCK_SCREEN_08_BUCKETS.map((b) => (
              <button key={b.label} type="button" data-mock="true" style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'transparent', border: 'none', padding: '2px 0', fontSize: '12px', color: '#374151', textAlign: 'left', cursor: 'pointer' }}>
                <span style={{ display: 'inline-block', width: '14px', height: '14px', borderRadius: '3px', background: b.checked ? '#2563eb' : '#ffffff', border: b.checked ? 'none' : '1px solid #9ca3af' }} />
                {b.label}
              </button>
            ))}
          </Stack>
          <Stack gap={2}>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>신뢰도</Text>
            <select aria-label="신뢰도" data-testid="graph-confidence-select" value={confidence} onChange={(e) => { const v = e.target.value as typeof confidence; if (v !== confidence) { setLoading(true); setError(null); setConfidence(v); } }} style={{ width: '100%', height: '28px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px', padding: '0 8px' }}>
              {CONFIDENCE_OPTIONS.map((opt) => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
            </select>
          </Stack>
          <Stack gap={2}>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>커뮤니티 (서브시스템)</Text>
            {communities.length === 0 ? (
              <Stack gap={0}>{MOCK_SCREEN_08_COMMUNITIES.map((c) => (<Stack key={c.label} direction="horizontal" gap={1} data-mock="true" style={{ height: '22px', alignItems: 'center' }}><span style={{ display: 'inline-block', width: '12px', height: '12px', borderRadius: 'var(--radius-full)', backgroundColor: c.color }} /><Text style={{ color: '#374151', fontSize: '11px' }}>{c.label}</Text></Stack>))}</Stack>
            ) : (
              <Stack gap={0}>
                {communities.map((c) => (
                  <Stack key={c.id} direction="horizontal" gap={1} style={{ height: '22px', alignItems: 'center' }}>
                    <span style={{ display: 'inline-block', width: '12px', height: '12px', borderRadius: 'var(--radius-full)', backgroundColor: c.color }} />
                    <Text style={{ color: '#374151', fontSize: '11px' }}>{formatNodeLabel(c.label)} ({c.size})</Text>
                  </Stack>
                ))}
              </Stack>
            )}
          </Stack>
          <Stack gap={2}>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>노드 유형</Text>
            {MOCK_SCREEN_08_NODE_TYPES.map((l) => (<Text key={l} data-mock="true" style={{ color: '#374151', fontSize: '11px' }}>{l}</Text>))}
          </Stack>
          <Stack gap={2} style={{ borderTop: '1px solid #e5e7eb', paddingTop: '12px' }}>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>표시 옵션</Text>
            <button type="button" data-mock="true" style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'transparent', border: 'none', padding: '2px 0', fontSize: '11px', color: '#374151', textAlign: 'left', cursor: 'pointer' }}><span style={{ display: 'inline-block', width: '14px', height: '14px', borderRadius: '3px', background: '#2563eb', border: '1px solid #2563eb' }} />{MOCK_SCREEN_08_EDGE_TAG_LABEL}</button>
            <button type="button" role="checkbox" aria-checked={hideOrphans} aria-label="고아 노드 숨김" onClick={() => setHideOrphans(!hideOrphans)} style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'transparent', border: 'none', padding: '2px 0', fontSize: '11px', color: '#374151', textAlign: 'left', cursor: 'pointer' }}><span style={{ display: 'inline-block', width: '14px', height: '14px', borderRadius: '3px', background: hideOrphans ? '#2563eb' : '#ffffff', border: hideOrphans ? '1px solid #2563eb' : '1px solid #d1d5db' }} />고아 노드 숨김</button>
            <button type="button" role="checkbox" aria-checked={showLabels} aria-label="레이블 표시" onClick={() => setShowLabels(!showLabels)} style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'transparent', border: 'none', padding: '2px 0', fontSize: '11px', color: '#374151', textAlign: 'left', cursor: 'pointer' }}><span style={{ display: 'inline-block', width: '14px', height: '14px', borderRadius: '3px', background: showLabels ? '#2563eb' : '#ffffff', border: showLabels ? '1px solid #2563eb' : '1px solid #d1d5db' }} />레이블 표시</button>
          </Stack>
          <Text style={{ color: '#9ca3af', fontSize: '10px' }}>노드 {nodes.length} · 엣지 {edges.length}</Text>
          <Text style={{ color: '#9ca3af', fontSize: '10px' }}>표시 중 {visibleNodes.length} (줌 {zoom}%)</Text>
          {!loading && meta && (
            <Stack gap={1} style={{ marginTop: 'auto' }}>
              <Text style={{ color: '#9ca3af', fontSize: '10px' }}>
                노드 {meta.nodeCount}개
                {meta.edgeCount !== undefined && <> · 간선 {meta.edgeCount}개</>}
                {` · 스토어 ${meta.storesQueried}개 조회`}
              </Text>
              {meta.truncated && (<Text role="status" data-testid="graph-truncated" style={{ color: '#b45309', fontSize: '10px' }}>노드가 많아 일부만 읽었습니다 — 버킷·신뢰도 필터로 범위를 좁히십시오</Text>)}
            </Stack>
          )}
        </Stack>
      </Card>
      <Stack gap={3} style={{ flex: '1 1 0', minWidth: 0 }}>
        <Card padding={4} style={{ height: '40px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '8px', padding: '0 16px' }}>
          <Stack direction="horizontal" hAlign="between" style={{ height: '40px', alignItems: 'center' }}>
            <Heading level={1} style={{ color: '#111827', fontSize: '13px', fontWeight: 700 }}>그래프 탐색기</Heading>
            <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
              <Button label="포스 레이아웃" aria-pressed={layoutMode === 'force'} style={{ height: '24px', borderRadius: '6px', background: layoutMode === 'force' ? '#eff6ff' : '#f9fafb', border: layoutMode === 'force' ? '1px solid #2563eb' : '1px solid #d1d5db', color: layoutMode === 'force' ? '#1d4ed8' : '#374151', fontSize: '11px' }} clickAction={() => setLayoutMode('force')} />
              <Button label="반경형" aria-pressed={layoutMode === 'radial'} style={{ height: '24px', borderRadius: '6px', background: layoutMode === 'radial' ? '#eff6ff' : '#f9fafb', border: layoutMode === 'radial' ? '1px solid #2563eb' : '1px solid #d1d5db', color: layoutMode === 'radial' ? '#1d4ed8' : '#374151', fontSize: '11px' }} clickAction={() => setLayoutMode('radial')} />
              <Text style={{ color: '#374151', fontSize: '11px' }}>줌</Text>
              <Button label="−" isDisabled={zoom <= 40} style={{ height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px' }} clickAction={() => setZoom((z) => Math.max(40, z - 20))} />
              <Text style={{ color: '#374151', fontSize: '11px' }}>{zoom}%</Text>
              <Button label="+" isDisabled={zoom >= 200} style={{ height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px' }} clickAction={() => setZoom((z) => Math.min(200, z + 20))} />
              <Button label={pathMode ? '경로 모드: 켜기' : '경로 모드: 끄기'} aria-pressed={pathMode} style={{ height: '24px', borderRadius: '6px', background: pathMode ? '#eff6ff' : '#f9fafb', border: pathMode ? '1px solid #2563eb' : '1px solid #d1d5db', color: pathMode ? '#1d4ed8' : '#374151', fontSize: '11px' }} clickAction={() => setPathMode((v) => !v)} />
            </Stack>
            <Stack direction="horizontal" gap={2}>
              <Button label="데이터 브라우저" style={{ height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px' }} clickAction={() => router.push('/browser')} />
              <Button label="코드 그래프" style={{ height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px' }} clickAction={() => router.push('/code-graph')} />
              <button type="button" data-mock="true" style={{ height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px', padding: '0 12px' }}>정렬</button>
              <Button label="내보내기" isDisabled={nodes.length === 0} style={{ height: '24px', borderRadius: '6px', background: '#2563eb', color: '#ffffff', fontSize: '11px' }} clickAction={handleExport} />
            </Stack>
          </Stack>
        </Card>
        <Card padding={5} style={{ background: '#fbfcfe', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px', minHeight: '620px', overflowY: 'auto' }}>
          {error && (
            <Text color="accent" role="alert">
              {error}
            </Text>
          )}
          {loading ? (
            <Text color="secondary">불러오는 중…</Text>
          ) : nodes.length === 0 ? (
            <Stack hAlign="center" vAlign="center" style={{ minHeight: '480px' }}>
              <Text style={{ color: '#6b7280' }}>
                노드가 없습니다. 인제스트 후 그래프가 채워집니다.
              </Text>
            </Stack>
          ) : (
            <Stack gap={2}>
              <GraphCanvas nodes={visibleNodes} edges={visibleEdges} showLabels={showLabels} highlightEdgeIds={highlightEdgeIds} communities={communities} selectedGid={selectedGid} onSelect={(gid) => setSelectedGid((v) => (v === gid ? null : gid))} onOpen={(gid) => router.push(nodePath(gid))} mode={layoutMode} zoom={zoom} />
              <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                <span style={{ display: 'inline-block', width: '16px', height: '0', borderTop: '1.5px solid #374151' }} />
                <Text style={{ color: '#6b7280', fontSize: '10px' }}>EXTRACTED 엣지</Text>
                <span style={{ display: 'inline-block', width: '16px', height: '0', borderTop: '1.5px dashed #f59e0b' }} />
                <Text style={{ color: '#6b7280', fontSize: '10px' }}>INFERRED</Text>
                <span style={{ display: 'inline-block', width: '12px', height: '12px', borderRadius: 'var(--radius-full)', border: '1px dashed #9ca3af', background: '#ffffff' }} />
                <Text style={{ color: '#6b7280', fontSize: '10px' }}>검수 대기</Text>
                <span style={{ display: 'inline-block', width: '24px', height: '0', borderTop: '3px solid #f97316' }} />
                <Text style={{ color: '#6b7280', fontSize: '10px' }}>경로 하이라이트</Text>
                <Text style={{ color: '#6b7280', fontSize: '10px' }}>노드 클릭=선택 · 더블클릭=상세</Text>
                {pathMode && !selectedGid && (<Text style={{ color: '#6b7280', fontSize: '10px' }}>노드를 선택하면 2홉 경로를 표시합니다</Text>)}
              </Stack>
              {visibleNodes.map((node) => (
                <Card key={node.gid} role="button" aria-pressed={selectedGid === node.gid} tabIndex={0} onClick={() => setSelectedGid((v) => (v === node.gid ? null : node.gid))} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedGid((v) => (v === node.gid ? null : node.gid)); } }} style={{ background: selectedGid === node.gid ? '#eff6ff' : '#ffffff', border: selectedGid === node.gid ? '2px solid #2563eb' : '1px solid #e5e7eb', borderRadius: '6px', padding: '12px', cursor: 'pointer' }}>
                  <Stack gap={1}>
                    <Stack direction="horizontal" gap={2} hAlign="end">
                      <Text weight="medium">{formatNodeLabel(node.label)}</Text>
                      <Badge label={node.type} />
                      <Badge label={node.confidenceTag} />
                      <Badge label={node.bucketName} />
                      {node.communityId && <Badge label={node.communityId} />}
                    </Stack>
                    <Text color="secondary" size="xsm" style={{ fontFamily: 'monospace' }}>
                      {node.gid}
                    </Text>
                  </Stack>
                </Card>
              ))}
              {selectedGid && (() => {
                const sel = nodes.find((n) => n.gid === selectedGid);
                if (!sel) return null;
                const comm = sel.communityId ? communities.find((c) => c.id === sel.communityId) : undefined;
                return (
                  <Card width={300} padding={6} style={{ background: '#ffffff', border: '2px solid #2563eb', borderRadius: '10px', padding: '16px' }}>
                    <Stack gap={2}>
                      <Text style={{ color: '#111827', fontSize: '13px', fontWeight: 700 }}>선택: {sel.type} — {formatNodeLabel(sel.label)}</Text>
                      <Text style={{ color: '#6b7280', fontSize: '11px', fontFamily: 'monospace' }}>{sel.gid}</Text>
                      <Stack direction="horizontal" gap={2}>
                        <Text style={confidencePillStyle(sel.confidenceTag)}>{sel.confidenceTag}</Text>
                        {neighborCount !== null && neighborCount.gid === selectedGid ? (<Text style={{ color: '#6b7280', fontSize: '10px' }}>{neighborCount.count >= 201 ? '연결 200+' : `연결 ${neighborCount.count}`}{comm ? ` · 커뮤니티: ${formatNodeLabel(comm.label)}` : ''}</Text>) : comm && (<Text style={{ color: '#6b7280', fontSize: '10px' }}>커뮤니티: {formatNodeLabel(comm.label)}</Text>)}
                      </Stack>
                      {pathMode && (
                        <Text style={{ color: '#f97316', fontSize: '11px', fontWeight: 600 }}>경로 모드: 이 노드에서 2홉 경로 표시 중</Text>
                      )}
                      <Stack direction="horizontal" gap={2}>
                        <Button label="상세 보기" style={{ width: '120px', height: '28px', background: '#2563eb', color: '#ffffff', fontSize: '11px', borderRadius: '6px' }} clickAction={() => router.push(nodePath(sel.gid))} />
                        <Button label="맥락 보기" style={{ width: '120px', height: '28px', background: '#ffffff', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px', borderRadius: '6px' }} clickAction={() => router.push(nodePath(sel.gid, 'context'))} />
                      </Stack>
                    </Stack>
                  </Card>
                );
              })()}
            </Stack>
          )}
        </Card>
      </Stack>
    </Stack>
  );

}
