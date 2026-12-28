'use client';

/**
 * 검수 큐 화면 (화면 06) — 미처리 검수 항목 목록 + 승인/거부.
 * 규격: 목업 SCREEN-06-REVIEW-QUEUE, API 명세 §4.6.
 * 임계 초과 시 배지 (R-NAV-5, R-NTF-1).
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Heading, Link, Stack, Text } from '@astryxdesign/core';
import { review, ReviewItem, ReviewStats, ApiError } from '@/src/lib/api';
import { nodePath } from '@/src/lib/gid';

export default function ReviewQueuePage() {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [stats, setStats] = useState<ReviewStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    async function load() {
      try {
        const [listRes, statsRes] = await Promise.all([
          review.list(),
          review.stats(),
        ]);
        setItems(listRes.items);
        setStats(statsRes);
      } catch (err) {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError('검수 큐를 불러오지 못했습니다.');
        }
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [router]);

  async function handleApprove(gid: string) {
    try {
      await review.approve(gid);
      setItems((prev) => prev.filter((item) => item.targetGid !== gid));
      setStats((prev) =>
        prev ? { ...prev, pending: Math.max(0, prev.pending - 1), overThreshold: Math.max(0, prev.pending - 1) > prev.threshold } : prev,
      );
    } catch {
      setError('승인에 실패했습니다.');
    }
  }

  async function handleReject(gid: string) {
    try {
      await review.reject(gid);
      setItems((prev) => prev.filter((item) => item.targetGid !== gid));
      setStats((prev) =>
        prev ? { ...prev, pending: Math.max(0, prev.pending - 1), overThreshold: Math.max(0, prev.pending - 1) > prev.threshold } : prev,
      );
    } catch {
      setError('거부에 실패했습니다.');
    }
  }

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Stack direction="horizontal" gap={3} hAlign="end">
        <Heading level={1}>검수 큐</Heading>
        {stats && stats.overThreshold && (
          <Badge label={`임계 초과 (${stats.pending}/${stats.threshold})`} />
        )}
      </Stack>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {stats && !stats.overThreshold && (
        <Text color="secondary">
          대기 {stats.pending}건 (임계 {stats.threshold}건)
        </Text>
      )}

      {items.length === 0 ? (
        <Text color="secondary">대기 중인 검수 항목이 없습니다.</Text>
      ) : (
        <Stack gap={3}>
          {items.map((item) => (
            <Stack key={item.id} gap={2}>
              <Link onClick={() => router.push(nodePath(item.targetGid, 'context'))}>
                {item.targetGid}
              </Link>
              <Stack direction="horizontal" gap={2}>
                <Badge label={item.targetKind} />
                <Badge
                  label={
                    item.confidenceAtSubmit != null
                      ? `신뢰도 ${item.confidenceAtSubmit.toFixed(2)}`
                      : '신뢰도 없음'
                  }
                />
                <Badge label={`승격 대상: ${item.promotedTag}`} />
              </Stack>
              <Text color="secondary" size="xsm">
                제출: {new Date(item.createdAt).toLocaleString('ko-KR')}
              </Text>
              <Stack direction="horizontal" gap={2}>
                <Button
                  label="승인"
                  clickAction={() => handleApprove(item.targetGid)}
                />
                <Button
                  label="거부"
                  clickAction={() => handleReject(item.targetGid)}
                />
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}
    </Stack>
  );
}