'use client';

/**
 * 인제스트 화면 (화면 05) — 버킷별 인제스트 잡 상태 목록.
 * 규격: 목업 SCREEN-05-INGEST-STATUS, API 명세 §4.5.
 * 잡 실행은 Python 워커 담당 — 화면은 상태 조회와 취소만 (확정 T-6).
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Badge,
  Button,
  Heading,
  Stack,
  Text,
  TextInput,
} from '@astryxdesign/core';
import {
  buckets,
  BucketItem,
  ingest,
  IngestJob,
  ApiError,
} from '@/src/lib/api';

const STATE_LABEL: Record<string, string> = {
  queued: '대기',
  running: '실행 중',
  preview_ready: '미리보기 준비',
  committed: '적재 완료',
  failed: '실패',
  cancelled: '취소됨',
};

export default function IngestPage() {
  const [bucketList, setBucketList] = useState<BucketItem[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<string>('');
  const [jobs, setJobs] = useState<IngestJob[]>([]);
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
      .catch(() => setError('버킷 목록을 불러오지 못했습니다.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!selectedBucket) return;
    ingest
      .bucketStatus(selectedBucket)
      .then((res) => setJobs(res.items))
      .catch(() => setError('인제스트 상태를 불러오지 못했습니다.'));
  }, [selectedBucket]);

  async function handleCancel(jobId: string) {
    try {
      await ingest.cancelJob(jobId);
      setJobs((prev) =>
        prev.map((job) =>
          job.id === jobId ? { ...job, state: 'cancelled' } : job,
        ),
      );
    } catch {
      setError('잡 취소에 실패했습니다.');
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
      <Heading level={1}>인제스트</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 버킷 선택 */}
      {bucketList.length > 0 && (
        <Stack gap={2} style={{ maxWidth: '24rem' }}>
          <Text weight="semibold">버킷</Text>
          <Stack direction="horizontal" gap={2}>
            {bucketList.map((bucket) => (
              <Button
                key={bucket.id}
                label={bucket.name}
                clickAction={() => setSelectedBucket(bucket.id)}
              />
            ))}
          </Stack>
        </Stack>
      )}

      {/* 잡 목록 */}
      {selectedBucket && jobs.length === 0 ? (
        <Text color="secondary">이 버킷에 잡이 없습니다.</Text>
      ) : (
        <Stack gap={3}>
          {jobs.map((job) => (
            <Stack key={job.id} gap={2}>
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Badge label={STATE_LABEL[job.state] ?? job.state} />
                <Badge label={job.kind} />
              </Stack>
              {job.sourceRef && (
                <Text color="secondary" size="xsm">
                  {job.sourceRef}
                </Text>
              )}
              {job.errorDetail && (
                <Text color="accent" size="xsm">
                  {job.errorDetail}
                </Text>
              )}
              <Text color="secondary" size="xsm">
                생성: {new Date(job.createdAt).toLocaleString('ko-KR')}
              </Text>
              {job.state === 'queued' && (
                <Button
                  label="취소"
                  clickAction={() => handleCancel(job.id)}
                />
              )}
            </Stack>
          ))}
        </Stack>
      )}

      {bucketList.length === 0 && (
        <Text color="secondary">
          버킷이 없습니다. 버킷 관리에서 먼저 생성하세요.
        </Text>
      )}
    </Stack>
  );
}