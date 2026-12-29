'use client';

/**
 * 지식 / 문서 버킷 대시보드 화면 (화면 03) — 내비 모델 등재 버킷 항목.
 * 규격: 목업 SCREEN-03-KNOWLEDGE-BUCKET, API 명세 §4.2·§4.5.
 * 지시 36 (B): 목업 요소를 그대로 구현 — 통계 카드 3종(노드·엣지·최종 업로드),
 * 최근 문서 목록, 선별 인제스트 안내, 빠른 이동 버튼 3개.
 * 주의: 기존 대시보드 화면(/dashboard)과 목업 겹침 — 지시대로 기존 화면은 유지하고
 * 본 화면을 신규로 추가했음을 보고에 명시. 내비 항목 진입 버튼은 개요 화면에 추가.
 * 내비 항목(지식/문서)은 특정 버킷을 가리킬 수 없어(버킷 스키마에 유형 구분 없음)
 * 버킷 선택 버튼으로 버킷을 고른다 (기존 대시보드 화면 관행).
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Badge,
  Button,
  Card,
  Heading,
  Stack,
  Text,
} from '@astryxdesign/core';
import {
  buckets,
  BucketItem,
  BucketStats,
  ingest,
  IngestJob,
  ApiError,
} from '@/src/lib/api';
import { formatDateTime } from '@/src/lib/datetime';
import { userMessage } from '@/src/lib/user-message';

/** 최종 업로드 표시 — 커밋된 문서 업로드 잡의 끝난 시각 중 최신. */
function formatLastUpload(jobs: IngestJob[]): string {
  const committed = jobs
    .filter((j) => j.kind === 'document' && j.state === 'committed' && j.finishedAt)
    .sort((a, b) => (a.finishedAt ?? '').localeCompare(b.finishedAt ?? ''));
  if (committed.length === 0) return '기록 없음';
  // 정렬은 UTC 원문 그대로 두고 표기만 공용 함수로 바꾼다 (지시 104 D-90).
  return formatDateTime(committed[committed.length - 1].finishedAt);
}

export default function KnowledgeBucketPage() {
  const [bucketList, setBucketList] = useState<BucketItem[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<string>('');
  const [stats, setStats] = useState<BucketStats | null>(null);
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
      .catch((err) => {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '버킷 목록을 불러오지 못했습니다.'));
        }
      })
      .finally(() => setLoading(false));
  }, [router]);

  // 선택 버킷이 바뀌면 통계·인제스트 소스를 다시 불러온다 (콜백에서만 setState).
  useEffect(() => {
    if (!selectedBucket) return;
    let cancelled = false;
    Promise.all([buckets.stats(selectedBucket), ingest.bucketStatus(selectedBucket)])
      .then(([statsRes, jobRes]) => {
        if (cancelled) return;
        // 지시 52 — 응답 객체 자체가 없으면 0 을 찍지 않고 알린다.
        if (!statsRes) {
          setError('버킷 통계를 불러오지 못했습니다.');
          return;
        }
        setStats(statsRes);
        setJobs(jobRes.items);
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

  // 목업 최근 문서 목록 — 문서 업로드 인제스트 잡(kind=document)을 최근 문서로 표시.
  const docJobs = jobs.filter((j) => j.kind === 'document');

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Heading level={1} style={{ color: '#111827', fontSize: '20px', fontWeight: 700 }}>지식 / 문서 버킷</Heading>
      <Text style={{ color: '#6b7280', fontSize: '13px' }}>
        반자동 인제스트 · 시맨틱 추출 (로컬 Ollama)
      </Text>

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
          {/* 버킷 선택 — 내비 항목은 특정 버킷을 가리킬 수 없어 목록에서 고른다. */}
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

          {statsLoading ? (
            <Text color="secondary">통계 불러오는 중…</Text>
          ) : stats ? (
            <>
              {/* 통계 카드 3종 (목업 그대로) */}
              <Stack direction="horizontal" gap={3}>
                <Card width={316} height={120} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px' }}>
                  <Stack gap={1}>
                    <Text color="secondary" size="xsm">
                      노드
                    </Text>
                    <Text style={{ color: '#111827', fontSize: '26px', fontWeight: 700 }}>
                      {stats.graph?.available ? (stats.graph.nodeCount ?? 0) : '—'}
                    </Text>
                    <Text color="secondary" size="xsm">
                      개념 · 결정 · 문서
                    </Text>
                  </Stack>
                </Card>
                <Card width={316} height={120} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px' }}>
                  <Stack gap={1}>
                    <Text color="secondary" size="xsm">
                      엣지
                    </Text>
                    <Text style={{ color: '#111827', fontSize: '26px', fontWeight: 700 }}>
                      {stats.graph?.available ? (stats.graph.relCount ?? 0) : '—'}
                    </Text>
                    <Text color="secondary" size="xsm">
                      REFERENCES · DECIDES 등
                    </Text>
                  </Stack>
                </Card>
                <Card width={316} height={120} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px' }}>
                  <Stack gap={1}>
                    <Text color="secondary" size="xsm">
                      최종 업로드
                    </Text>
                    <Text style={{ color: '#111827', fontSize: '26px', fontWeight: 700 }}>{formatLastUpload(jobs)}</Text>
                  </Stack>
                </Card>
              </Stack>

              {/* 최근 문서 목록 (목업 "최근 문서") — 문서 업로드 인제스트 잡.
                  문서 목록 전용 API가 없어 최근 문서는 문서 업로드 잡으로 표시한다 (보고). */}
              <Stack gap={2}>
                <Heading level={2}>최근 문서 ({docJobs.length})</Heading>
                {docJobs.length === 0 ? (
                  <Text color="secondary">업로드된 문서가 없습니다.</Text>
                ) : (
                  <Stack gap={2}>
                    {docJobs.map((job) => (
                      <Stack key={job.id} gap={1}>
                        <Stack direction="horizontal" gap={2} hAlign="end">
                          <Text weight="medium">
                            {job.sourceRef ?? job.id}
                          </Text>
                          <Badge label={job.state} />
                        </Stack>
                        <Text color="secondary" size="xsm">
                          문서 업로드 · {formatDateTime(job.createdAt)}
                        </Text>
                      </Stack>
                    ))}
                  </Stack>
                )}
              </Stack>

              {/* 선별 인제스트 안내 (목업 문구 그대로) */}
              <Card variant="blue">
                <Stack gap={1}>
                  <Text weight="semibold">선별적 시맨틱 추출 (R-ING-1)</Text>
                  <Text size="xsm">
                    문서는 선별 업로드 · 추출 결과는 적재 전 미리보기로 검수 · AMBIGUOUS는 검수 큐로 (R-SEA-4)
                  </Text>
                </Stack>
              </Card>

              {/* 빠른 이동 (목업 문구 그대로) */}
              <Stack gap={2}>
                <Heading level={2}>이 버킷에서 자주 가는 곳</Heading>
                <Stack direction="horizontal" gap={2}>
                  <Link href="/notes">
                    <Button label="노트 편집기 (개인 노트와 동일 규격)" />
                  </Link>
                  <Link href="/wiki">
                    <Button label="위키 뷰 (문서 개념 페이지)" />
                  </Link>
                  <Link href="/ingest">
                    <Button label="문서 업로드 (12에서 업로드)" />
                  </Link>
                </Stack>
              </Stack>
            </>
          ) : null}
        </>
      )}
    </Stack>
  );
}
