'use client';

/**
 * 버킷 대시보드 화면 (화면 02·03) — 버킷 선택 + 통계 표시.
 * 규격: 목업 SCREEN-02-CODE-BUCKET·SCREEN-03-KNOWLEDGE-BUCKET, API 명세 §4.2·§7.3.
 * 이미 있는 GET /buckets, GET /buckets/{bucketId}/stats 에 연결돼 있다 —
 * 인제스트 잡 수·검수 큐 대기 수는 그 응답의 ingest·review 절을 쓴다.
 * 노드·엣지 그래프 통계는 이 응답에 없어 표시하지 않는다 (API 명세 §7.3 대상 아님).
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Badge,
  Button,
  Heading,
  Stack,
  Text,
} from '@astryxdesign/core';
import {
  buckets,
  BucketItem,
  BucketStats,
  ApiError,
} from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';

export default function BucketDashboardPage() {
  const [bucketList, setBucketList] = useState<BucketItem[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<string>('');
  const [stats, setStats] = useState<BucketStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    buckets
      .list()
      .then((res) => {
        setBucketList(res.items);
        if (res.items.length > 0) {
          setSelectedBucket(res.items[0].id);
        }
      })
      .catch((err) => {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '버킷 목록을 불러오지 못했습니다.'));
        }
      })
      .finally(() => setLoading(false));
  }, [router]);

  // 선택 버킷이 바뀌면 통계를 다시 불러온다. 응답은 콜백에서만 setState한다
  // (이펙트 본체 동기 setState 금지 — 렌더 연쇄 방지, react-hooks 규칙).
  useEffect(() => {
    if (!selectedBucket) return;
    let cancelled = false;
    buckets
      .stats(selectedBucket)
      .then((res) => {
        if (cancelled) return;
        // 지시 52 — 응답 객체 자체가 없으면 0 을 찍지 않고 알린다.
        if (!res) {
          setError('버킷 통계를 불러오지 못했습니다.');
          return;
        }
        setStats(res);
      })
      .catch((err) => {
        if (!cancelled) setError(userMessage(err, '버킷 통계를 불러오지 못했습니다.'));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedBucket]);

  // 로딩은 파생 상태 — 선택 버킷과 통계 버킷이 다르면 불러오는 중 (버킷 전환 시 포함).
  const statsLoading = selectedBucket !== '' && stats?.bucketId !== selectedBucket;

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Heading level={1}>버킷 대시보드</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {bucketList.length === 0 ? (
        <Text color="secondary">
          활성 버킷이 없습니다. 버킷 관리에서 먼저 생성하세요.
        </Text>
      ) : (
        <>
          {/* 버킷 선택 */}
          <Stack gap={2} style={{ maxWidth: '32rem' }}>
            <Text weight="semibold">버킷</Text>
            <Stack direction="horizontal" gap={2}>
              {bucketList.map((bucket) => (
                <Button
                  key={bucket.id}
                  label={bucket.name}
                  isDisabled={selectedBucket === bucket.id}
                  clickAction={() => setSelectedBucket(bucket.id)}
                />
              ))}
            </Stack>
          </Stack>

          {/* 통계 */}
          {statsLoading ? (
            <Text color="secondary">통계 불러오는 중…</Text>
          ) : stats ? (
            <>
              <Stack gap={2}>
                <Heading level={2}>{stats.name}</Heading>
                <Stack direction="horizontal" gap={2} hAlign="end">
                  <Badge label={stats.state} />
                  <Badge label={`버킷 ID ${stats.bucketId.slice(0, 20)}…`} />
                </Stack>
              </Stack>

              <Stack gap={2}>
                <Heading level={3}>인제스트</Heading>
                <Text>
                  전체 {stats.ingest.jobCount}건 · 대기 {stats.ingest.queuedCount}건 ·
                  실행 중 {stats.ingest.runningCount}건
                </Text>
              </Stack>

              <Stack gap={2}>
                <Heading level={3}>검수 큐</Heading>
                <Text>대기 {stats.review.pendingCount}건</Text>
              </Stack>

              <Text color="secondary" size="xsm">
                {stats.meta.note}
              </Text>
            </>
          ) : null}
        </>
      )}
    </Stack>
  );
}