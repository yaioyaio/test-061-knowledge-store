'use client';

/**
 * 그래프 탐색기 화면 (화면 08) — 버킷 노드 목록 탐색.
 * 규격: 목업 SCREEN-08-GRAPH-EXPLORER, API 명세 §4.4 GET /graph/explore.
 * 뷰어(그림)는 필수(요구사항 F8) — 에디터(노드·엣지 생성/수정)만 보류.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Heading, Stack, Text } from '@astryxdesign/core';
import { graph, GraphNode, GraphExploreEdge, CommunityItem, ApiError, buckets, BucketItem } from '@/src/lib/api';
import GraphCanvas from '@/src/components/GraphCanvas';
import { LayoutMode } from '@/src/lib/graph-layout';
import { formatNodeLabel } from '@/src/lib/node-label';
import { userMessage } from '@/src/lib/user-message';
import { nodePath } from '@/src/lib/gid';
import { confidencePillStyle } from '@/src/lib/confidence-pill';
import { buildGraphHtml } from '@/src/lib/graph-export';
import { twoHopEdgeIds } from '@/src/lib/graph-path';
import { MOCK_SCREEN_08_NODE_TYPES, MOCK_SCREEN_08_EDGE_TAG_LABEL } from '@/src/lib/mock/screen-08';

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
  // 지시 428: 필터 «버킷» 목록 — 실제 버킷(buckets.list())을 그린다.
  // 불러오는 중·0건·실패는 각 한 줄 안내, 행은 표시 줄(button 아님).
  const [bucketList, setBucketList] = useState<BucketItem[] | null>(null);
  const [bucketError, setBucketError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await buckets.list();
        if (!cancelled) setBucketList(res.items);
      } catch {
        if (!cancelled) setBucketError(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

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
    // 지시 341 항목 8: 필터 카드 672px 고정, 오른쪽 칸은 위에서 늘리지 않는다.
    <Stack direction="horizontal" gap={5} style={{ padding: '8px 4px', alignItems: 'flex-start' }}>
      <Card padding={5} style={{ width: '200px', display: 'flex', flexDirection: 'column', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px', height: '672px' }}>
        <Stack gap={3} style={{ flex: 1 }}>
          <Text style={{ color: '#111827', fontSize: '13px', fontWeight: 700 }}>필터</Text>
          {/* 지시 341 항목 10: 줄 간격 — 체크 줄 24px, 머리글 아래 4px.
              지시 370 화면 08 항목 1: 머리글 아래 간격이 묶음마다 누적돼 카드
              아래쪽으로 11~21px 밀리던 것 — 아래 값들로 ±5px 이내 맞춤. */}
          {/* 지시 428: 버킷 목록은 실제 버킷(buckets.list())으로 그린다 — 불러오는 중·
              0건·실패는 한 줄 안내. 행은 목업 모양(색 네모 + 이름)이지만 걸러 보는
              기능이 없어 누를 수 없는 표시 줄(button 아님)이다. 실제 목록이 있으면
              «예시» 표시와 예시 단추는 없다. */}
          <Stack gap={0}>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, marginBottom: '1px' }}>버킷</Text>
            {bucketList === null && !bucketError && (
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '24px' }}>불러오는 중…</Text>
            )}
            {bucketError && (
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '24px' }}>버킷 목록을 불러오지 못했습니다.</Text>
            )}
            {bucketList !== null && bucketList.length === 0 && (
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '24px' }}>버킷이 없습니다.</Text>
            )}
            {bucketList?.map((b) => (
              <span key={b.id} data-testid="graph-bucket-row" style={{ display: 'flex', alignItems: 'center', gap: '8px', height: '24px', fontSize: '12px', color: '#374151' }}>
                <span style={{ display: 'inline-block', width: '14px', height: '14px', borderRadius: '3px', background: '#ffffff', border: '1px solid #9ca3af' }} />
                {b.name}
              </span>
            ))}
          </Stack>
          {/* 지시 370 화면 08 항목 1: 신뢰도 묶음 간격 2→1 (고르기 상자 높이 26). */}
          <Stack gap={1}>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>신뢰도</Text>
            <select aria-label="신뢰도" data-testid="graph-confidence-select" value={confidence} onChange={(e) => { const v = e.target.value as typeof confidence; if (v !== confidence) { setLoading(true); setError(null); setConfidence(v); } }} style={{ width: '100%', height: '26px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px', padding: '0 8px' }}>
              {CONFIDENCE_OPTIONS.map((opt) => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
            </select>
          </Stack>
          {/* 지시 370 화면 08 항목 1: 커뮤니티 묶음 간격 2→1.
              지시 429: 자료가 오기 전(불러오는 중·실패·0건)에는 목 커뮤니티를 그리지
              않는다 — 불러오는 중 «불러오는 중…», 실패·0건 «커뮤니티가 없습니다.».
              자료가 오면 실제 커뮤니티를 그린다 (지시 428 이전과 동일). */}
          <Stack gap={1}>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>커뮤니티 (서브시스템)</Text>
            {loading && (
              <Text style={{ color: '#6b7280', fontSize: '11px', lineHeight: '22px' }}>불러오는 중…</Text>
            )}
            {!loading && error && (
              <Text style={{ color: '#6b7280', fontSize: '11px', lineHeight: '22px' }}>커뮤니티가 없습니다.</Text>
            )}
            {!loading && !error && communities.length === 0 && (
              <Text style={{ color: '#6b7280', fontSize: '11px', lineHeight: '22px' }}>커뮤니티가 없습니다.</Text>
            )}
            {!loading && !error && communities.length > 0 && (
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
          {/* 지시 349 화면 08 항목 3: «노드 유형» 두 줄 간격 18px (목업 452/470) —
              묶음 간격 0, 머리글 아래 8px, 글자 줄간격 18px.
              지시 370 화면 08 항목 1: 머리글 아래 8px→4px. */}
          <Stack gap={0}>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, marginBottom: '4px' }}>노드 유형</Text>
            {MOCK_SCREEN_08_NODE_TYPES.map((l) => (<Text key={l} data-mock="true" style={{ color: '#374151', fontSize: '11px', lineHeight: '18px' }}>{l}</Text>))}
          </Stack>
          <Stack gap={0} style={{ borderTop: '1px solid #e5e7eb', paddingTop: '12px' }}>
            {/* 지시 370 화면 08 항목 1: «표시 옵션» 머리글 아래 4px→1px. */}
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, marginBottom: '1px' }}>표시 옵션</Text>
            {/* 지시 422: «엣지 신뢰도 태그 표시» — 주는 API 가 없어 준비 중 비활성. */}
            <button type="button" disabled aria-disabled="true" title="준비 중인 기능입니다" data-mock="true" style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'transparent', border: 'none', padding: 0, height: '24px', fontSize: '11px', color: '#374151', textAlign: 'left', cursor: 'default' }}><span style={{ display: 'inline-block', width: '14px', height: '14px', borderRadius: '3px', background: '#2563eb', border: '1px solid #2563eb' }} />{MOCK_SCREEN_08_EDGE_TAG_LABEL}</button>
            <button type="button" role="checkbox" aria-checked={hideOrphans} aria-label="고아 노드 숨김" onClick={() => setHideOrphans(!hideOrphans)} style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'transparent', border: 'none', padding: 0, height: '24px', fontSize: '11px', color: '#374151', textAlign: 'left', cursor: 'pointer' }}><span style={{ display: 'inline-block', width: '14px', height: '14px', borderRadius: '3px', background: hideOrphans ? '#2563eb' : '#ffffff', border: hideOrphans ? '1px solid #2563eb' : '1px solid #d1d5db' }} />고아 노드 숨김</button>
            <button type="button" role="checkbox" aria-checked={showLabels} aria-label="레이블 표시" onClick={() => setShowLabels(!showLabels)} style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'transparent', border: 'none', padding: 0, height: '24px', fontSize: '11px', color: '#374151', textAlign: 'left', cursor: 'pointer' }}><span style={{ display: 'inline-block', width: '14px', height: '14px', borderRadius: '3px', background: showLabels ? '#2563eb' : '#ffffff', border: showLabels ? '1px solid #2563eb' : '1px solid #d1d5db' }} />레이블 표시</button>
          </Stack>
          {/* 지시 349 화면 08 항목 3: 맨 아래 두 줄 간격 16px (목업 618/634).
              지시 429: 불러오는 중에는 건수 줄을 그리지 않는다 — 실패·0건에는
              «노드 0 · 엣지 0» 이 그대로 실제 값이다 (nodes·edges 가 빈 배열). */}
          {!loading && (
            <Stack gap={0}>
              <Text style={{ color: '#9ca3af', fontSize: '10px', lineHeight: '16px' }}>노드 {nodes.length} · 엣지 {edges.length}</Text>
              <Text style={{ color: '#9ca3af', fontSize: '10px', lineHeight: '16px' }}>표시 중 {visibleNodes.length} (줌 {zoom}%)</Text>
            </Stack>
          )}
          {/* 지시 341 항목 9: 카드 맨 아래 «노드 N개 · 간선 N개 · 스토어 N개 조회» 메타
              줄은 위 두 줄과 같은 수가 두 번이라 지웠다 — 잘림 경고만 남긴다. */}
          {!loading && meta?.truncated && (
            <Text role="status" data-testid="graph-truncated" style={{ color: '#b45309', fontSize: '10px' }}>노드가 많아 일부만 읽었습니다 — 버킷·신뢰도 필터로 범위를 좁히십시오</Text>
          )}
        </Stack>
      </Card>
      <Stack gap={3} style={{ flex: '1 1 0', minWidth: 0 }}>
        <Card padding={4} style={{ height: '40px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '8px', padding: '0 16px' }}>
          {/* 지시 341 항목 1: 제목 «그래프 탐색기»는 목업 도구 줄에 없다 — 화면 밖
              숨김(역링크 화면 152행과 같은 꼴)으로 남기고 단추들이 왼쪽부터 채운다. */}
          <Stack direction="horizontal" style={{ height: '40px', alignItems: 'center' }}>
            <Heading level={1} style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>그래프 탐색기</Heading>
            <Stack direction="horizontal" gap={2} style={{ alignItems: 'center', flex: 1 }}>
              {/* 지시 341 항목 2: 포스 레이아웃 — 목업대로 «▾» 포함, 선택 강조 없음
                  (상태 구분을요하면 aria-pressed만 유지). 지시 349 화면 08 항목 1:
                  Button 부품 안쪽 좌우 여백 때문에 «포스 레이아…»로 잘린다 — 문서
                  대체안대로 직접 button 으로 바꾼다 (정렬 단추와 같은 꼴). */}
              <button type="button" aria-pressed={layoutMode === 'force'} onClick={() => setLayoutMode('force')} style={{ width: '88px', height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px', padding: 0 }}>포스 레이아웃 ▾</button>
              <Button label="반경형" aria-pressed={layoutMode === 'radial'} style={{ height: '24px', width: '60px', borderRadius: '6px', background: layoutMode === 'radial' ? '#eff6ff' : '#f9fafb', border: layoutMode === 'radial' ? '1px solid #2563eb' : '1px solid #d1d5db', color: layoutMode === 'radial' ? '#1d4ed8' : '#374151', fontSize: '11px' }} clickAction={() => setLayoutMode('radial')} />
              {/* 지시 341 항목 2: 줌 — «줌 − 40% +» 한 줄 글자(12px #6b7280),
                  −·+ 단추는 테두리 없는 글자 모양. 지시 378 화면 08: 기호 사이
                  간격을 8→4px(안쪽 묶음 gap 1)로 줄여 폭을 목업(약 58px)에
                  가깝게 — «100%» 값 자체는 실제 자료. 예상 659~738. */}
              <Stack direction="horizontal" gap={1} style={{ alignItems: 'center' }}>
                <Text style={{ color: '#6b7280', fontSize: '12px', marginLeft: '19px' }}>줌</Text>
                <Button label="−" isDisabled={zoom <= 40} style={{ background: 'transparent', border: 'none', padding: '0 2px', color: '#6b7280', fontSize: '12px' }} clickAction={() => setZoom((z) => Math.max(40, z - 20))} />
                <Text style={{ color: '#6b7280', fontSize: '12px' }}>{zoom}%</Text>
                <Button label="+" isDisabled={zoom >= 200} style={{ background: 'transparent', border: 'none', padding: '0 2px', color: '#6b7280', fontSize: '12px' }} clickAction={() => setZoom((z) => Math.min(200, z + 20))} />
              </Stack>
              {/* 지시 378 화면 08: «경로 모드» 왼쪽 변을 목업 x=780(±8)으로 —
                  예상 772~892 (줌 묶음 끝 738 + 묶음 간격 8 + 26). */}
              <Button label={pathMode ? '경로 모드: 켜기' : '경로 모드: 끄기'} aria-pressed={pathMode} style={{ marginLeft: '26px', width: '120px', height: '24px', borderRadius: '6px', background: pathMode ? '#eff6ff' : '#f9fafb', border: pathMode ? '1px solid #2563eb' : '1px solid #d1d5db', color: pathMode ? '#1d4ed8' : '#374151', fontSize: '11px' }} clickAction={() => setPathMode((v) => !v)} />
              {/* 지시 341 항목 3: «데이터 브라우저» «코드 그래프» 단추는 목업 SVG에서
                  가려져 보이지만 실제 이동 기능 — 지우지 않고 유지한다(기록).
                  지시 378 화면 08: «경로 모드» 오른쪽 900~1080 빈 공간으로 —
                  예상 «데이터 브라우저» 900~996 · «코드 그래프» 1004~1080
                  («정렬» 시작 1080에 붙음 — 목업 좌표끼리 겨우 들어가는 폭). */}
              <Button label="데이터 브라우저" style={{ height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px' }} clickAction={() => router.push('/browser')} />
              <Button label="코드 그래프" style={{ height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px' }} clickAction={() => router.push('/code-graph')} />
            </Stack>
            <Stack direction="horizontal" gap={2}>
              {/* 지시 422: «정렬» — 정렬을 주는 API 가 없어 준비 중 비활성. */}
            <button type="button" disabled aria-disabled="true" title="준비 중인 기능입니다" data-mock="true" style={{ width: '80px', height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px', padding: 0, cursor: 'default' }}>정렬</button>
              <Button label="내보내기" isDisabled={nodes.length === 0} style={{ width: '76px', height: '24px', borderRadius: '6px', background: '#2563eb', color: '#ffffff', fontSize: '11px' }} clickAction={handleExport} />
            </Stack>
          </Stack>
        </Card>
        {/* 지시 341 항목 4: 캔버스 카드 — 패딩 0, 높이 620px 고정, 넘침 숨김,
            position relative(범례·선택 카드의 absolute 기준). GraphCanvas 안쪽
            테두리는 수정 가능 파일 목록(components 제외)에 없어 그대로 둔다 — 보고. */}
        <Card padding={5} style={{ background: '#fbfcfe', border: '1px solid #d1d5db', borderRadius: '10px', padding: 0, height: '620px', overflow: 'hidden', position: 'relative' }}>
          {error && (
            <Stack style={{ padding: '20px' }}>
              <Text color="accent" role="alert">
                {error}
              </Text>
            </Stack>
          )}
          {loading ? (
            <Stack style={{ padding: '20px' }}>
              <Text color="secondary">불러오는 중…</Text>
            </Stack>
          ) : nodes.length === 0 ? (
            <Stack hAlign="center" vAlign="center" style={{ minHeight: '480px', padding: '20px' }}>
              <Text style={{ color: '#6b7280' }}>
                노드가 없습니다. 인제스트 후 그래프가 채워집니다.
              </Text>
            </Stack>
          ) : (
            <Stack gap={2}>
              <GraphCanvas nodes={visibleNodes} edges={visibleEdges} showLabels={showLabels} highlightEdgeIds={highlightEdgeIds} communities={communities} selectedGid={selectedGid} onSelect={(gid) => setSelectedGid((v) => (v === gid ? null : gid))} onOpen={(gid) => router.push(nodePath(gid))} mode={layoutMode} zoom={zoom} />
              {/* 지시 341 항목 5: 범례 — 캔버스 카드 안 오른쪽 아래 떠 있는 흰 상자
                  (260×52, 테두리 #e5e7eb, 반지름 8). 순서 EXTRACTED → INFERRED →
                  경로 하이라이트 → 검수 대기. EXTRACTED는 파란 점. */}
              <div style={{ position: 'absolute', right: 0, bottom: '16px', width: '260px', height: '52px', background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '10px 20px', display: 'grid', gridTemplateColumns: '1fr 1fr', rowGap: '8px', alignItems: 'center', boxSizing: 'border-box' }}>
                <Stack direction="horizontal" gap={1} style={{ alignItems: 'center' }}>
                  <span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '50%', background: '#2563eb' }} />
                  <Text style={{ color: '#6b7280', fontSize: '10px' }}>EXTRACTED 엣지</Text>
                </Stack>
                <Stack direction="horizontal" gap={1} style={{ alignItems: 'center' }}>
                  <span style={{ display: 'inline-block', width: '16px', height: '0', borderTop: '1.5px dashed #f59e0b' }} />
                  <Text style={{ color: '#6b7280', fontSize: '10px' }}>INFERRED</Text>
                </Stack>
                <Stack direction="horizontal" gap={1} style={{ alignItems: 'center' }}>
                  <span style={{ display: 'inline-block', width: '24px', height: '0', borderTop: '3px solid #f97316' }} />
                  <Text style={{ color: '#6b7280', fontSize: '10px' }}>경로 하이라이트</Text>
                </Stack>
                <Stack direction="horizontal" gap={1} style={{ alignItems: 'center' }}>
                  <span style={{ display: 'inline-block', width: '12px', height: '12px', borderRadius: 'var(--radius-full)', border: '1px dashed #9ca3af', background: '#ffffff' }} />
                  <Text style={{ color: '#6b7280', fontSize: '10px' }}>검수 대기</Text>
                </Stack>
              </div>
              {/* 지시 341 항목 5: 경로 모드 안내는 범례 밖 — 캔버스 왼쪽 위. */}
              {pathMode && !selectedGid && (
                <Text style={{ position: 'absolute', left: '16px', top: '12px', color: '#6b7280', fontSize: '10px' }}>노드를 선택하면 2홉 경로를 표시합니다</Text>
              )}
              {/* 지시 341 항목 6: 노드 목록 카드(노드마다 Card 한 장)는 목업에 없어
                  지웠다 — 키보드 선택 수단은 캔버스의 노드(g role=button)에 있다. */}
              {selectedGid && (() => {
                const sel = nodes.find((n) => n.gid === selectedGid);
                if (!sel) return null;
                const comm = sel.communityId ? communities.find((c) => c.id === sel.communityId) : undefined;
                return (
                  // 지시 341 항목 7: 선택 카드 — 캔버스 카드 안 왼쪽 아래에 떠 있다
                  // (300폭, 테두리 2px #2563eb, 반지름 10, 패딩 20).
                  <Card width={300} padding={6} style={{ position: 'absolute', left: '24px', bottom: '22px', width: '300px', background: '#ffffff', border: '2px solid #2563eb', borderRadius: '10px', padding: '12px 20px 20px' }}>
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
              {/* 지시 422: 아무 노드도 고르지 않은 상태 — 목업 예시 선택 카드 대신
                  «노드를 선택하면 상세가 여기에 보입니다.» 한 줄을 그린다. 노드를
                  고르면 위 실제 카드가 실제 값(이름·종류·신뢰도·연결 수)으로 그린다.
                  지시 427: 그래프 원들에 가려지므로 범례 상자와 같은 방식(흰 배경·
                  테두리 1px #e5e7eb·반지름 8·패딩 6px 10px)으로 읽히게 하고
                  zIndex 를 준다. 위치·글자 색·크기는 지시 422 그대로. */}
              {!selectedGid && (
                <Text style={{ position: 'absolute', left: '24px', bottom: '22px', color: '#6b7280', fontSize: '11px', background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '6px 10px', zIndex: 2 }}>노드를 선택하면 상세가 여기에 보입니다.</Text>
              )}
            </Stack>
          )}
        </Card>
      </Stack>
    </Stack>
  );

}
