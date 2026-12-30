'use client';

/**
 * 통합 검색 화면 (화면 07) — 전역 파사드 검색 (Q4).
 * 규격: 목업 SCREEN-07-UNIFIED-SEARCH, API 명세 §4.3 GET /search.
 * 결과: 점수순 (서버 재정렬), 신뢰도 태그·버킷·출처 표시.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Button,
  Link,
  Selector,
  Stack,
  Text,
  TextInput,
} from '@astryxdesign/core';
import type { SelectorRenderTriggerProps } from '@astryxdesign/core';
import { search, buckets, ApiError, SearchFilters } from '@/src/lib/api';
import { ScreenHeader } from '@/src/components/bucket-screen';
import { Card } from '@astryxdesign/core/Card';
import { confidencePillStyle } from '@/src/lib/confidence-pill';
import { formatNodeLabel } from '@/src/lib/node-label';
import { userMessage } from '@/src/lib/user-message';
import { nodePath } from '@/src/lib/gid';
import { TransitionBanner } from '@/src/components/TransitionBanner';

// Table 제네릭 제약(Record<string, unknown>)에 맞추어 타입 별칭으로 정의.
type SearchRow = {
  gid: string;
  label: string;
  type: string;
  bucketId: string;
  bucketName: string;
  confidenceTag: string;
  confidence: number;
  score: number;
  source: string;
  excerpt: string;
  scoreText: string;
};


export default function SearchPage() {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<SearchRow[]>([]);
  const [meta, setMeta] = useState<{ storesQueried: number; tookMs: number; transitioning: boolean; excludedAmbiguous: number; transitionMigrationId?: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [bucketList, setBucketList] = useState<Array<{ id: string; name: string }>>([]);
  const [bucketFilter, setBucketFilter] = useState('');
  const [confidenceFilter, setConfidenceFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const router = useRouter();

  useEffect(() => {
    buckets.list().then((res) => setBucketList(res.items.map((b) => ({ id: b.id, name: b.name })))).catch((err) => {
      if (err instanceof ApiError && err.problem.status === 401) router.replace('/login');
    });
  }, [router]);

  function buildFilters(b: string, c: string, ty: string): SearchFilters | undefined {
    if (!b && !c && !ty) return undefined;
    const f: SearchFilters = {};
    if (b) f.buckets = [b];
    if (c) f.confidence = c;
    if (ty) f.types = [ty];
    return f;
  }

  async function doSearch(q: string, b: string, c: string, ty: string) {
    if (q.trim().length === 0) return;
    setSearching(true);
    setError(null);
    setHasSearched(true);

    try {
      const res = await search.query(q.trim(), 50, buildFilters(b, c, ty));
      setItems(
        res.items.map((item) => ({
          gid: item.gid,
          label: item.label,
          type: item.type,
          bucketId: item.bucketId,
          bucketName: item.bucketName,
          confidenceTag: item.confidenceTag,
          confidence: item.confidence,
          score: item.score,
          source: item.source ?? '',
          excerpt: item.excerpt ?? '',
          scoreText: item.score.toFixed(3),
        })),
      );
      setMeta({
        storesQueried: res.meta.storesQueried,
        tookMs: res.meta.tookMs,
        transitioning: res.meta.transitioning,
        excludedAmbiguous: res.meta.excludedAmbiguous,
        transitionMigrationId: res.meta.transitionMigrationId,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        // 지시 65 D-51: 호스트 거부·스토어 잠김은 조치 문구를, 그 외는 detail 그대로.
        setError(`검색 실패: ${userMessage(err, err.problem.detail ?? err.problem.title)}`);
      } else {
        setError(userMessage(err, '검색 중 오류가 발생했습니다.'));
      }
      setItems([]);
    } finally {
      setSearching(false);
    }
  }

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    void doSearch(query, bucketFilter, confidenceFilter, typeFilter);
  }

  function onFilterChange(kind: 'bucket' | 'confidence' | 'type', value: string) {
    const b = kind === 'bucket' ? value : bucketFilter;
    const c = kind === 'confidence' ? value : confidenceFilter;
    const ty = kind === 'type' ? value : typeFilter;
    if (kind === 'bucket') setBucketFilter(value);
    if (kind === 'confidence') setConfidenceFilter(value);
    if (kind === 'type') setTypeFilter(value);
    if (query.trim().length > 0) void doSearch(query, b, c, ty);
  }

  const NODE_TYPES = ['Concept', 'Decision', 'Symbol', 'Document', 'Person', 'System', 'Note', 'Task', 'Topic', 'Resource'];
  function pillTrigger(label: string) {
    return function PillTrigger(props: SelectorRenderTriggerProps) {
      return <button type="button" {...props} style={{ height: '28px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '14px', color: '#1d4ed8', fontSize: '12px', padding: '0 12px', whiteSpace: 'nowrap' }}>{label} ▾</button>;
    };
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <ScreenHeader title="통합 검색" subtitle="워크스페이스 파사드 — 버킷 스토어 fan-out → 결과 병합 + 재정렬 (R-SEA-1/2)" />
      {meta?.transitioning && <TransitionBanner migrationId={meta.transitionMigrationId} />}
      <Stack as="form" onSubmit={handleSearch} direction="horizontal" gap={3}>
        <TextInput label="검색어" isLabelHidden value={query} onChange={(value) => setQuery(value)} placeholder="노드 이름으로 검색" containerStyle={{ width: '860px' }} controlStyle={{ height: '48px', borderRadius: '10px', border: '1px solid #2563eb', fontSize: '15px', color: '#111827', paddingLeft: '24px' }} />
        <Button type="submit" label={searching ? '검색 중…' : '검색'} isDisabled={searching || query.trim().length === 0} style={{ width: '116px', height: '48px', borderRadius: '10px', background: '#2563eb', color: '#ffffff', fontSize: '14px' }} />
      </Stack>
      <Stack direction="horizontal" hAlign="between" style={{ width: '988px' }}>
        <Stack direction="horizontal" gap={2}>
          <Selector isLabelHidden label="버킷" options={[{ value: '', label: '전체' }, ...bucketList.map((b) => ({ value: b.id, label: b.name }))]} value={bucketFilter} onChange={(v) => onFilterChange('bucket', v)} renderTrigger={pillTrigger(`버킷: ${bucketFilter ? (bucketList.find((b) => b.id === bucketFilter)?.name ?? bucketFilter) : '전체'}`)} />
          <Selector isLabelHidden label="신뢰도" options={[{ value: '', label: '전체' }, { value: 'extracted', label: 'EXTRACTED' }, { value: 'inferred', label: 'INFERRED' }, { value: 'all', label: 'AMBIGUOUS 포함' }]} value={confidenceFilter} onChange={(v) => onFilterChange('confidence', v)} renderTrigger={pillTrigger(`신뢰도: ${confidenceFilter === 'extracted' ? 'EXTRACTED' : confidenceFilter === 'inferred' ? 'INFERRED' : confidenceFilter === 'all' ? 'AMBIGUOUS 포함' : '전체'}`)} />
          <Selector isLabelHidden label="유형" options={[{ value: '', label: '전체' }, ...NODE_TYPES.map((ty) => ({ value: ty, label: ty }))]} value={typeFilter} onChange={(v) => onFilterChange('type', v)} renderTrigger={pillTrigger(`유형: ${typeFilter || '전체'}`)} />
        </Stack>
        {hasSearched && meta && (<Text style={{ color: '#9ca3af', fontSize: '11px' }}>스토어 {meta.storesQueried}개 쿼리 · {meta.tookMs}ms</Text>)}
      </Stack>
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      {hasSearched && !error && (
        <Stack gap={3}>
          {items.length === 0 && !searching ? (<Text color="secondary">결과가 없습니다.</Text>) : (
            <Stack gap={3}>
              {items.map((row) => (
                <Card key={row.gid} width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px', minHeight: '96px' }}>
                  <Stack gap={2}>
                    <Stack direction="horizontal" hAlign="between">
                      <Link onClick={() => router.push(nodePath(row.gid))}><Text aria-label={row.label} style={{ color: '#111827', fontSize: '15px', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{formatNodeLabel(row.label)}</Text></Link>
                      <Text style={{ color: '#2563eb', fontSize: '14px', fontWeight: 700 }}>{row.scoreText}</Text>
                    </Stack>
                    <Stack direction="horizontal" gap={2}>
                      <Text style={{ background: '#f3f4f6', color: '#4b5563', fontSize: '10px', height: '20px', borderRadius: '10px', padding: '0 12px', lineHeight: '20px' }}>{row.type}</Text>
                      <Text style={confidencePillStyle(row.confidenceTag)}>{row.confidenceTag}</Text>
                      {/* 지시 310 (나): 목업 결과 행 «버킷명 · 소스 경로» (SCREEN-07 :70·80·90 —
                          행 3은 «버킷명 · 소스 · confidence») — 소스 경로는 응답에 있어 실제 값으로 붙인다. */}
                      <Text style={{ color: '#6b7280', fontSize: '11px' }}>{row.bucketName}{row.source ? ` · ${row.source}` : ''} · confidence {row.confidence.toFixed(2)}</Text>
                    </Stack>
                    {row.excerpt && (<Text style={{ color: '#6b7280', fontSize: '12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{String.fromCharCode(34)}{row.excerpt}{String.fromCharCode(34)}</Text>)}
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
          <Text style={{ color: '#9ca3af', fontSize: '11px' }}>결과 {items.length}건 · AMBIGUOUS {meta?.excludedAmbiguous ?? 0}건 제외</Text>
        </Stack>
      )}
    </Stack>
  );
}
