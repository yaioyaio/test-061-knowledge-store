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
import { SCREEN07_MOCK_CARDS, SCREEN07_MOCK_CONFIDENCE_PILL, SCREEN07_MOCK_META } from '@/src/lib/mock/screen-07';
import { SCREEN25_MOCK_PARTIAL_LINE, SCREEN25_MOCK_MERGING_CARD_TITLE, SCREEN25_MOCK_MERGING_CARD_DESC, SCREEN25_MOCK_AFTER_TITLE, SCREEN25_MOCK_AFTER_BODY } from '@/src/lib/mock/screen-25';
import { setShellTransitioning, clearShellTransitioning } from '@/src/lib/shell-state';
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
    // 지시 365 화면 25 항목 2·3: 이 화면을 떠나면 공통 틀의 «전환 중» 표시를 끈다.
    return () => { clearShellTransitioning(); };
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
      // 지시 365 화면 25 항목 2·3: 전환 중 응답이면 공통 틀(GlobalShell)에 알린다 —
      // 상단 바 알약·상태 줄 글자만 전환 중 모양으로 바뀐다. 새 요청은 아니다.
      if (res.meta.transitioning) setShellTransitioning(); else clearShellTransitioning();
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
  // 지시 334 5: 칩 폭은 목업대로 (버킷 96 · 신뢰도 110 · 유형 96).
  function pillTrigger(label: string, minWidth: number) {
    return function PillTrigger(props: SelectorRenderTriggerProps) {
      return <button type="button" {...props} style={{ height: '28px', minWidth: `${minWidth}px`, background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '14px', color: '#1d4ed8', fontSize: '12px', padding: '0 12px', whiteSpace: 'nowrap' }}>{label} ▾</button>;
    };
  }

  /* 지시 334 1·9: 목업 결과 카드 4장 (SCREEN-07 :64-102)을 목 자료로 그린다 —
     검색 전 상태와 검색 결과 0건 상태 양쪽에서 쓴다 (실제 자료가 0건인 빈
     상태에는 목업 예시 행을 그리고 «…없습니다» 류 빈 상태 글은 그리지 않는다).
     실제 검색 결과가 있으면 실제 카드만 그린다 (규칙 6). */
  const mockResultCards = (
    <Stack gap={3} style={{ marginTop: '4px' }}>
      {SCREEN07_MOCK_CARDS.map((card) => (
        <div key={card.title} data-mock="true" style={{ width: '988px', height: '96px', background: '#ffffff', border: card.ambiguous ? '1px dashed #e5e7eb' : '1px solid #d1d5db', borderRadius: '10px', padding: '13px 24px 11px', boxSizing: 'border-box' }}>
          <Stack style={{ gap: '6px' }}>
            <Stack direction="horizontal" hAlign="between">
              <Text data-mock="true" style={{ color: card.ambiguous ? '#9ca3af' : '#111827', fontSize: '15px', fontWeight: 600, lineHeight: '22px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{card.title}</Text>
              <Text data-mock="true" style={{ color: card.ambiguous ? '#9ca3af' : '#2563eb', fontSize: '14px', fontWeight: 700 }}>{card.score}</Text>
            </Stack>
            <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
              <Text data-mock="true" style={{ background: '#f3f4f6', color: '#4b5563', fontSize: '10px', width: '64px', height: '20px', borderRadius: '10px', lineHeight: '20px', textAlign: 'center', display: 'inline-block' }}>{card.type}</Text>
              <Text data-mock="true" style={{ background: SCREEN07_MOCK_CONFIDENCE_PILL[card.confidenceTag].background, color: SCREEN07_MOCK_CONFIDENCE_PILL[card.confidenceTag].color, fontSize: '10px', width: `${SCREEN07_MOCK_CONFIDENCE_PILL[card.confidenceTag].width}px`, height: '20px', borderRadius: '10px', lineHeight: '20px', textAlign: 'center', display: 'inline-block' }}>{card.confidenceTag}</Text>
              <Text data-mock="true" style={{ color: card.ambiguous ? '#9ca3af' : '#6b7280', fontSize: '11px', lineHeight: '20px' }}>{card.meta}</Text>
            </Stack>
            <Text data-mock="true" style={{ color: card.ambiguous ? '#9ca3af' : '#6b7280', fontSize: '12px', lineHeight: '18px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{card.excerpt}</Text>
          </Stack>
        </div>
      ))}
    </Stack>
  );

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      {/* 지시 334 6: 부제의 «3개»는 목업 글자 (SCREEN-07 :49) — 검색 뒤에는 실제
          스토어 수로 바뀐다. */}
      <ScreenHeader title="통합 검색" subtitle={`워크스페이스 파사드 — 버킷 스토어 ${meta ? meta.storesQueried : 3}개 fan-out → 결과 병합 + 재정렬 (R-SEA-1/2)`} />
      {meta?.transitioning && <TransitionBanner migrationId={meta.transitionMigrationId} />}
      <Stack as="form" onSubmit={handleSearch} direction="horizontal" gap={3}>
        {/* 지시 334 4: 테두리 2px (목업 :51), 자리 글자는 목업 예시 검색어. */}
        <TextInput label="검색어" isLabelHidden value={query} onChange={(value) => setQuery(value)} placeholder="스토어 분할 설계 결정" containerStyle={{ width: '860px' }} controlStyle={{ height: '48px', borderRadius: '10px', border: '2px solid #2563eb', fontSize: '15px', color: '#111827', paddingLeft: '24px' }} />
        {/* 지시 334 3: 검색 단추는 목업대로 진한 파랑 (#2563eb) — 비활성 조건은
            검색 진행 중만으로 둔다 (검색어 비면 doSearch 가 이미 막는다). */}
        <Button type="submit" label={searching ? '검색 중…' : '검색'} isDisabled={searching} style={{ width: '116px', height: '48px', borderRadius: '10px', background: '#2563eb', color: '#ffffff', fontSize: '14px' }} />
      </Stack>
      {meta?.transitioning && (<Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px' }}>{SCREEN25_MOCK_PARTIAL_LINE}</Text>)}
      {/* 지시 334 5: 칩 간격 10px (목업 :56-61). */}
      <Stack direction="horizontal" hAlign="between" style={{ width: '988px' }}>
        <Stack direction="horizontal" style={{ gap: '10px' }}>
          <Selector isLabelHidden label="버킷" options={[{ value: '', label: '전체' }, ...bucketList.map((b) => ({ value: b.id, label: b.name }))]} value={bucketFilter} onChange={(v) => onFilterChange('bucket', v)} renderTrigger={pillTrigger(`버킷: ${bucketFilter ? (bucketList.find((b) => b.id === bucketFilter)?.name ?? bucketFilter) : '전체'}`, 96)} />
          <Selector isLabelHidden label="신뢰도" options={[{ value: '', label: '전체' }, { value: 'extracted', label: 'EXTRACTED' }, { value: 'inferred', label: 'INFERRED' }, { value: 'all', label: 'AMBIGUOUS 포함' }]} value={confidenceFilter} onChange={(v) => onFilterChange('confidence', v)} renderTrigger={pillTrigger(`신뢰도: ${confidenceFilter === 'extracted' ? 'EXTRACTED' : confidenceFilter === 'inferred' ? 'INFERRED' : confidenceFilter === 'all' ? 'AMBIGUOUS 포함' : '전체'}`, 110)} />
          <Selector isLabelHidden label="유형" options={[{ value: '', label: '전체' }, ...NODE_TYPES.map((ty) => ({ value: ty, label: ty }))]} value={typeFilter} onChange={(v) => onFilterChange('type', v)} renderTrigger={pillTrigger(`유형: ${typeFilter || '전체'}`, 96)} />
        </Stack>
        {hasSearched && meta ? (
          <Text style={{ color: '#9ca3af', fontSize: '11px' }}>스토어 {meta.storesQueried}개 쿼리 · {meta.tookMs}ms</Text>
        ) : (
          /* 지시 334 2: 검색 전에는 목업 문구 (SCREEN-07 :62)를 목 자료로 그린다. */
          <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN07_MOCK_META}</Text>
        )}
      </Stack>
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      {!hasSearched && mockResultCards}
      {hasSearched && !error && (
        <Stack gap={3} style={{ marginTop: '4px' }}>
          {items.length === 0 && !searching ? (
            /* 지시 334 9: 결과 0건에도 목업 예시 카드를 그린다 — «결과가
               없습니다.» 류 빈 상태 글은 목업에 없어 그리지 않는다. */
            mockResultCards
          ) : (
            <Stack gap={3}>
              {items.map((row) => (
                <Card key={row.gid} width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '13px 24px 11px', minHeight: '96px' }}>
                  <Stack style={{ gap: '6px' }}>
                    <Stack direction="horizontal" hAlign="between">
                      <Link onClick={() => router.push(nodePath(row.gid))}><Text aria-label={row.label} style={{ color: '#111827', fontSize: '15px', fontWeight: 600, lineHeight: '22px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{formatNodeLabel(row.label)}</Text></Link>
                      <Text style={{ color: '#2563eb', fontSize: '14px', fontWeight: 700 }}>{row.scoreText}</Text>
                    </Stack>
                    <Stack direction="horizontal" gap={2}>
                      <Text style={{ background: '#f3f4f6', color: '#4b5563', fontSize: '10px', height: '20px', borderRadius: '10px', padding: '0 12px', lineHeight: '20px', minWidth: '64px', textAlign: 'center' }}>{row.type}</Text>
                      <Text style={confidencePillStyle(row.confidenceTag)}>{row.confidenceTag}</Text>
                      {/* 지시 310 (나): 목업 결과 행 «버킷명 · 소스 경로» (SCREEN-07 :70·80·90 —
                          행 3은 «버킷명 · 소스 · confidence») — 소스 경로는 응답에 있어 실제 값으로 붙인다.
                          지시 334 7: confidence 는 목업대로 INFERRED 행에만 붙인다 (:90). */}
                      <Text style={{ color: '#6b7280', fontSize: '11px', lineHeight: '20px' }}>{row.bucketName}{row.source ? ` · ${row.source}` : ''}{row.confidenceTag === 'INFERRED' ? ` · confidence ${row.confidence.toFixed(2)}` : ''}</Text>
                    </Stack>
                    {row.excerpt && (<Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '18px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{String.fromCharCode(34)}{row.excerpt}{String.fromCharCode(34)}</Text>)}
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        {meta?.transitioning && (
          <Stack gap={3}>
            <div data-mock="true"><Card width={988} padding={6} style={{ background: '#ffffff', border: '1px dashed #e5e7eb', borderRadius: '10px', padding: '13px 24px 11px', minHeight: '88px' }}>
              <Stack style={{ gap: '6px' }}>
                <Stack direction="horizontal" hAlign="between">
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '15px', fontWeight: 600 }}>{SCREEN25_MOCK_MERGING_CARD_TITLE}</Text>
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '14px', fontWeight: 700 }}>?</Text>
                </Stack>
                <Stack direction="horizontal" gap={2}>
                  <Text data-mock="true" style={{ background: '#f3f4f6', color: '#4b5563', fontSize: '10px', width: '64px', height: '20px', borderRadius: '10px', lineHeight: '20px', textAlign: 'center' }}>Document</Text>
                  <Text data-mock="true" style={{ background: '#fef3c7', color: '#92400e', fontSize: '10px', width: '110px', height: '20px', borderRadius: '10px', lineHeight: '20px', textAlign: 'center' }}>병합 중 — 부분</Text>
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px', lineHeight: '20px' }}>{SCREEN25_MOCK_MERGING_CARD_DESC}</Text>
                </Stack>
              </Stack>
            </Card></div>
            {/* 지시 365 화면 25 항목 1: 제목 한 줄·본문 한 줄 세로 배치 — 줄 사이
                약 6px, 안쪽 여백 위아래 약 14px·좌우 24px (목업 상자 높이 64). */}
            <div data-mock="true" style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '14px 24px', display: 'flex', flexDirection: 'column', gap: '6px', width: '988px', boxSizing: 'border-box' }}>
              <Text data-mock="true" style={{ color: '#1d4ed8', fontSize: '12px', fontWeight: 600 }}>{SCREEN25_MOCK_AFTER_TITLE}</Text>
              <Text data-mock="true" style={{ color: '#1e40af', fontSize: '11px' }}>{SCREEN25_MOCK_AFTER_BODY}</Text>
            </div>
          </Stack>
        )}
          {/* 지시 334 8: «결과 N건 · AMBIGUOUS N건 제외» 글은 목업에 없다 — 제외된
              AMBIGUOUS 는 목업처럼 점선 카드로 보여 주는 것이 원칙이지만 실제
              검색 응답은 AMBIGUOUS 행을 보내지 않아 그릴 자료가 없다 (API 명세
              §4.3 — 제외 건수는 meta.excludedAmbiguous 로만 옴). 글은 내린다. */}
        </Stack>
      )}
    </Stack>
  );
}
