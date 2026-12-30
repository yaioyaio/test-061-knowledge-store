'use client';

/**
 * 역링크 뷰 화면 (화면 27) — 이 노드를 참조하는 모든 링크.
 * 규격: 목업 SCREEN-27-BACKLINKS, API 명세 §4.4 GET /nodes/{gid}/backlinks.
 * 진입: 노드 상세(17) 링크 클릭 (NAV-MODEL). 내비 예외(개체 상세 전폭).
 * 지시 35: 버킷 그룹별 목록·필터(신뢰도·관계)·내 검색·이동 버튼. 크로스 버킷
 * 그룹은 API가 버킷별 분리를 안 주므로 클라이언트에서 bucketId로 나눈다 (보고).
 */

import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Badge, Button, Card, Heading, Stack, Text, TextInput } from '@astryxdesign/core';
import { graph, ApiError, NodeDetail, NodeLinkItem, BacklinksMeta } from '@/src/lib/api';
import { useBucketNames } from '@/src/lib/use-bucket-names';
import { formatNodeLabel } from '@/src/lib/node-label';
import { userMessage } from '@/src/lib/user-message';
import { nodePath, decodeGid } from '@/src/lib/gid';
import { SCREEN27_MOCK_GROUPS, SCREEN27_MOCK_DASHED, SCREEN27_MOCK_MOVE_LABEL } from '@/src/lib/mock/screen-27';

// 이 화면은 라우트 파라미터 gid로 조회한다 — 정적 프리렌더 금지.
export const dynamic = 'force-dynamic';

/** 신뢰도 필터 값 (목업: 전체 ▾). */
const CONFIDENCE_FILTERS = ['전체', 'EXTRACTED', 'INFERRED', 'AMBIGUOUS'] as const;

export default function BacklinksPage() {
  const router = useRouter();
  const params = useParams();
  const rawGid = typeof params.gid === 'string' ? params.gid : '';
  const gid = decodeGid(rawGid);

  const [items, setItems] = useState<NodeLinkItem[]>([]);
  const [nodeDetail, setNodeDetail] = useState<NodeDetail | null>(null);
  const bucketNames = useBucketNames();
  // 지시 37 D-27: 크로스 버킷 백링크 조회 메타 — '스토어 N개 조회 완료' 표시.
  const [meta, setMeta] = useState<BacklinksMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 필터 상태 (목업: 신뢰도 ▾ · 관계 ▾ · 내 검색)
  const [confidenceFilter, setConfidenceFilter] = useState<string>('전체');
  const [edgeTypeFilter, setEdgeTypeFilter] = useState<string>('전체');
  const [innerQuery, setInnerQuery] = useState('');
  const [bucketFilter, setBucketFilter] = useState('전체');

  useEffect(() => {
    let active = true;

    async function load() {
      if (!gid) {
        setLoading(false);
        setError('노드를 찾을 수 없습니다.');
        return;
      }
      try {
        const res = await graph.getBacklinks(gid);
        if (!active) return;
        setItems(res.items);
        setMeta(res.meta ?? null);
        setError(null);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.problem.status === 404) {
          setError('노드를 찾을 수 없습니다.');
        } else if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '역링크를 불러오지 못했습니다.'));
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [gid, router]);

  // 노드 머리 — best-effort: 실패해도 역링크 목록은 그대로 보인다.
  useEffect(() => {
    let active = true;
    if (!gid) return;
    graph.getNode(gid).then((res) => { if (active) setNodeDetail(res); }).catch(() => undefined);
    return () => { active = false; };
  }, [gid]);

  /** 관계(간선 타입) 목록 — 응답에서 중복 제거 (목업 '관계: 전체 ▾'). */
  const edgeTypes = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) if (item.edgeType) set.add(item.edgeType);
    return Array.from(set);
  }, [items]);

  /** 필터 + 내 검색 통과 항목. */
  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (confidenceFilter !== '전체' && item.confidenceTag !== confidenceFilter) return false;
      if (edgeTypeFilter !== '전체' && item.edgeType !== edgeTypeFilter) return false;
      const bucketKey = item.bucketId ?? item.gid.split(':')[1] ?? '기타';
      if (bucketFilter !== '전체' && bucketKey !== bucketFilter) return false;
      if (
        innerQuery.trim() &&
        !item.label.toLowerCase().includes(innerQuery.trim().toLowerCase()) &&
        !(item.excerpt ?? '').toLowerCase().includes(innerQuery.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [items, confidenceFilter, edgeTypeFilter, innerQuery, bucketFilter]);

  const bucketOptions = useMemo(() => { const keys = new Map<string, string>(); for (const item of items) { const k = item.bucketId ?? item.gid.split(':')[1] ?? '기타'; keys.set(k, bucketNames[k] ?? k); } return [...keys.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ko')); }, [items, bucketNames]);
  /** 버킷 그룹 — bucketId 없으면 gid 2번째 마디에서 유추 (지시 37: 백링크 항목은 bucketId 미포함). */
  const groups = useMemo(() => {
    const map = new Map<string, NodeLinkItem[]>();
    for (const item of filtered) {
      const key = item.bucketId ?? item.gid.split(':')[1] ?? '기타';
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  if (loading) {
    return (
      <Stack gap={4} padding={4}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  if (error) {
    return (
      <Stack gap={4} padding={4} style={{ maxWidth: '988px', marginLeft: '220px' }}>
        <Heading level={1}>역링크 뷰</Heading>
        <Text color="accent" role="alert">
          {error}
        </Text>
        <Stack direction="horizontal" gap={2}>
          <Button label="노드 상세로" clickAction={() => router.push(nodePath(gid))} />
        </Stack>
      </Stack>
    );
  }

  return (
    <Stack gap={4} padding={4}>
      <Heading level={1} style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>역링크</Heading>
      <Card data-testid="backlinks-head" style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '16px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Stack gap={1}>
          {nodeDetail?.type && nodeDetail?.label ? (
            <>
              <Text style={{ fontSize: '16px', fontWeight: 600, color: '#111827' }}>{nodeDetail.type}: {formatNodeLabel(nodeDetail.label)}</Text>
              <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                <Text style={{ fontFamily: 'monospace', fontSize: '12px', color: '#4b5563' }}>{gid}</Text>
                {nodeDetail.confidenceTag && (
                  <Badge label={nodeDetail.confidenceTag} variant={nodeDetail.confidenceTag === 'EXTRACTED' ? 'success' : nodeDetail.confidenceTag === 'INFERRED' ? 'warning' : nodeDetail.confidenceTag === 'AMBIGUOUS' ? 'error' : 'neutral'} />
                )}
                <Text style={{ fontSize: '11px', color: '#4b5563' }}>{nodeDetail.bucketId ? `${bucketNames[nodeDetail.bucketId] ?? nodeDetail.bucketId} · ` : ''}이 노드를 참조하는 모든 링크를 아래에 표시</Text>
              </Stack>
            </>
          ) : (
            <>
              <Text style={{ fontSize: '16px', fontWeight: 600, color: '#111827' }}>노드: {gid}</Text>
              <Text style={{ fontSize: '11px', color: '#4b5563' }}>{nodeDetail?.bucketId ? `${bucketNames[nodeDetail.bucketId] ?? nodeDetail.bucketId} · ` : ''}이 노드를 참조하는 모든 링크를 아래에 표시</Text>
            </>
          )}
        </Stack>
        <Stack direction="horizontal" gap={2} style={{ gap: '8px' }}>
          <Button label="정방향" aria-label="정방향 링크 보기 (노드 상세)" style={{ height: '32px', borderRadius: '6px', background: '#ffffff', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px' }} clickAction={() => router.push(nodePath(gid))} />
          <Button label="역링크" aria-pressed={true} style={{ height: '32px', borderRadius: '6px', background: '#2563eb', color: '#ffffff', fontSize: '11px' }} />
        </Stack>
      </Card>

      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <select aria-label="버킷" value={bucketFilter} onChange={(e) => setBucketFilter(e.target.value)} style={{ height: '28px', borderRadius: '14px', border: '1px solid #d1d5db', background: '#111827', color: '#ffffff', fontSize: '11px', padding: '0 12px' }}>
          <option value="전체">전체 버킷</option>
          {bucketOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="신뢰도" value={confidenceFilter} onChange={(e) => setConfidenceFilter(e.target.value)} style={{ height: '28px', borderRadius: '14px', border: '1px solid #d1d5db', background: '#ffffff', fontSize: '11px', padding: '0 12px' }}>
          {CONFIDENCE_FILTERS.map((f) => (<option key={f} value={f}>신뢰도: {f}</option>))}
        </select>
        <select aria-label="관계" value={edgeTypeFilter} onChange={(e) => setEdgeTypeFilter(e.target.value)} style={{ height: '28px', borderRadius: '14px', border: '1px solid #d1d5db', background: '#ffffff', fontSize: '11px', padding: '0 12px' }}>
          <option value="전체">관계: 전체</option>
          {edgeTypes.map((t) => (<option key={t} value={t}>관계: {t}</option>))}
        </select>
        <div style={{ marginLeft: 'auto', width: '260px' }}>
          <TextInput label="역링크 내 검색" isLabelHidden value={innerQuery} onChange={setInnerQuery} placeholder="역링크 내 검색…" />
        </div>
      </div>

      {/* 역링크 내 검색 (목업) */}
      <TextInput
        label="역링크 내 검색"
        value={innerQuery}
        onChange={setInnerQuery}
        placeholder="역링크 내 검색…"
      />

      {/* 버킷 그룹별 목록 */}
      {groups.map(([bucketKey, bucketItems]) => (
        <Stack key={bucketKey} gap={2}>
          <Text weight="semibold" size="xsm">
            {bucketNames[bucketKey] ?? bucketKey} 버킷 ({bucketItems.length})
          </Text>
          {bucketItems.map((item) => (
            <Stack
              key={`${item.gid}-${item.edgeType ?? ''}`}
              gap={1}
              style={{
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-lg)',
                padding: 'var(--spacing-3)',
              }}
            >
              <Stack direction="horizontal" gap={2} style={{ flexWrap: 'wrap' }}>
                <Text weight="medium">{formatNodeLabel(item.label)}</Text>
                {item.confidenceTag && (
                  <Badge
                    label={item.confidenceTag}
                    variant={
                      item.confidenceTag === 'EXTRACTED'
                        ? 'success'
                        : item.confidenceTag === 'INFERRED'
                          ? 'warning'
                          : item.confidenceTag === 'AMBIGUOUS'
                            ? 'error'
                            : 'neutral'
                    }
                  />
                )}
                {/* 지시 157 마: 서버가 주는데 화면이 안 쓰던 상대 신뢰도 수치.
                    표기는 노드 상세 화면(화면 17)과 같다 — 1 미만일 때만 싣는다. */}
                {item.confidence != null && item.confidence < 1 && (
                  <Text color="secondary" size="xsm">confidence {item.confidence}</Text>
                )}
              </Stack>
              {item.edgeType && (
                <Text color="secondary" size="xsm">
                  관계: {item.edgeType}
                  {item.source ? ` · ${item.source}` : ''}
                </Text>
              )}
              {item.excerpt && (
                <Text color="secondary" size="xsm">{item.excerpt}</Text>
              )}
              {/* 이동 → 클릭 시 그 노드 상세로 */}
              <Stack hAlign="end">
                <Button
                  label="이동 →"
                  clickAction={() => router.push(nodePath(item.gid))}
                />
              </Stack>
            </Stack>
          ))}
        </Stack>
      ))}

      {nodeDetail && groups.some(([k]) => k !== nodeDetail.bucketId) && (
        <Text style={{ fontSize: '11px', color: '#9ca3af' }}>크로스 버킷 링크는 gid 참조로 해석 — 버킷 재배치·모드 전환에도 생존 (R-ID-1)</Text>
      )}

      {/* 0건 빈 상태 (지시 35 테스트 요건) — 빈 상태 글은 지시 294 규칙 6대로 그대로. */}
      {filtered.length === 0 && items.length > 0 && (
        <Text color="secondary" size="xsm">
          이 노드를 참조하는 역링크가 없습니다.
        </Text>
      )}

      {/* 지시 294 (다): 실제 목록이 화면에 없을 때(위 빈 상태와 같은 조건)만
          목업 SCREEN-27-BACKLINKS.svg 의 예시 행을 목 자료로 그린다 — 목업의
          모양(색·크기·둥근 모서리) 그대로, 조작부 «이동 →»는 눌러도 아무 일도
          하지 않는다. 실제 자료가 있는 목록 옆에는 섞지 않는다 (규칙 6). */}
      {filtered.length === 0 && (
        <div data-mock="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--spacing-2)' }}>
          {SCREEN27_MOCK_GROUPS.map((group) => (
            <div key={group.heading} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--spacing-2)' }}>
              <span style={{ fontSize: '12px', fontWeight: 700, color: '#6b7280' }}>{group.heading}</span>
              {group.cards.map((card) => (
                <div
                  key={card.title}
                  data-mock="true"
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 'var(--spacing-3)',
                    background: '#ffffff',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    padding: 'var(--spacing-3)',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--spacing-1)', flex: 1, minWidth: 0 }}>
                    <span style={{ fontSize: '14px', fontWeight: 600, color: '#111827' }}>{card.title}</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--spacing-2)' }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          minWidth: '86px',
                          height: '20px',
                          borderRadius: '10px',
                          background: card.badge.fill,
                          color: card.badge.color,
                          fontSize: '10px',
                        }}
                      >
                        {card.badge.label}
                      </span>
                      <span style={{ fontSize: '11px', color: '#6b7280' }}>{card.note}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-mock="true"
                    style={{
                      width: '76px',
                      height: '28px',
                      borderRadius: '6px',
                      background: '#eff6ff',
                      border: '1px solid #bfdbfe',
                      color: '#1d4ed8',
                      fontSize: '12px',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    {SCREEN27_MOCK_MOVE_LABEL}
                  </button>
                </div>
              ))}
            </div>
          ))}
          <div
            data-mock="true"
            style={{
              background: '#ffffff',
              border: '1px dashed #e5e7eb',
              borderRadius: '8px',
              padding: 'var(--spacing-3)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--spacing-1)',
            }}
          >
            <span style={{ fontSize: '13px', color: '#9ca3af' }}>{SCREEN27_MOCK_DASHED.line1}</span>
            <span style={{ fontSize: '11px', color: '#9ca3af' }}>{SCREEN27_MOCK_DASHED.line2}</span>
          </div>
        </div>
      )}

      {/* 하단 상태바 (목업 형식) — 지시 37: 스토어 조회 완료 표시 */}
      <Text color="secondary" size="xsm">
        역링크 뷰 (N6) · 역링크 {items.length}건 · 링크 스토어(F3) 기반
        {meta ? ` · 스토어 ${meta.storesQueried}개 조회 완료` : ''}
        {meta && meta.failedStores > 0 ? ` (실패 ${meta.failedStores}개)` : ''}
      </Text>
    </Stack>
  );
}