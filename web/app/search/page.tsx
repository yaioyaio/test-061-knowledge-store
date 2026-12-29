'use client';

/**
 * 통합 검색 화면 (화면 07) — 전역 파사드 검색 (Q4).
 * 규격: 목업 SCREEN-07-UNIFIED-SEARCH, API 명세 §4.3 GET /search.
 * 결과: 점수순 (서버 재정렬), 신뢰도 태그·버킷·출처 표시.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Badge,
  Button,
  Heading,
  Link,
  Stack,
  Table,
  Text,
  TextInput,
} from '@astryxdesign/core';
import { search, ApiError } from '@/src/lib/api';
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
  const [meta, setMeta] = useState<{ storesQueried: number; tookMs: number; transitioning: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const router = useRouter();

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (query.trim().length === 0) return;

    setSearching(true);
    setError(null);
    setHasSearched(true);

    try {
      const res = await search.query(query.trim());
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

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Heading level={1}>통합 검색</Heading>

      {/* 전환 중 배너 (화면 25) — meta.transitioning이 true일 때만 표시 */}
      {meta?.transitioning && <TransitionBanner />}

      <Stack
        as="form"
        onSubmit={handleSearch}
        gap={3}
        style={{ maxWidth: '36rem' }}
      >
        <TextInput
          type="search"
          label="검색어"
          value={query}
          onChange={(value) => setQuery(value)}
          placeholder="노드 이름으로 검색"
          hasAutoFocus
        />
        <Button
          type="submit"
          label={searching ? '검색 중…' : '검색'}
          isDisabled={searching || query.trim().length === 0}
        />
      </Stack>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {hasSearched && !error && (
        <Stack gap={3}>
          <Text color="secondary">
            결과 {items.length}건
            {meta && ` · 스토어 ${meta.storesQueried}개 조회 · ${meta.tookMs}ms`}
          </Text>

          {items.length > 0 && (
            <Table<SearchRow>
              data={items}
              idKey="gid"
              hasHover
              columns={[
                {
                  key: 'label',
                  header: '이름',
                  renderCell: (row) => (
                    <Link onClick={() => router.push(nodePath(row.gid))}>{formatNodeLabel(row.label)}</Link>
                  ),
                },
                { key: 'type', header: '유형' },
                { key: 'bucketName', header: '버킷' },
                {
                  key: 'confidenceTag',
                  header: '신뢰도',
                  renderCell: (row) => <Badge label={row.confidenceTag} />,
                },
                { key: 'scoreText', header: '점수' },
                { key: 'source', header: '출처' },
              ]}
            />
          )}

          {items.length === 0 && !searching && (
            <Text color="secondary">결과가 없습니다.</Text>
          )}
        </Stack>
      )}
    </Stack>
  );
}