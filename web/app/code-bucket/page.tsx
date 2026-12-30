'use client';

/**
 * 코드 / 프로젝트 버킷 대시보드 화면 (화면 02) — 내비 모델 등재 버킷 항목.
 * 규격: 목업 SCREEN-02-CODE-BUCKET, API 명세 §4.2·§4.5.
 * 지시 36 (B): 목업 요소를 그대로 구현 — 통계 카드 3종(노드·엣지·최종 인제스트),
 * 인제스트 소스 목록, 품질 게이트 안내, 빠른 이동 버튼 3개.
 * 주의: 기존 대시보드 화면(/dashboard)과 목업 겹침 — 지시대로 기존 화면은 유지하고
 * 본 화면을 신규로 추가했음을 보고에 명시. 내비 항목 진입 버튼은 개요 화면에 추가.
 * 내비 항목(코드/프로젝트)은 특정 버킷을 가리킬 수 없어(버킷 스키마에 유형 구분 없음)
 * 버킷 선택 버튼으로 버킷을 고른다 (기존 대시보드 화면 관행).
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Card,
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
import { userMessage } from '@/src/lib/user-message';
import {
  SCREEN02_MOCK_INGEST_CAPTION,
  SCREEN02_MOCK_SOURCE_ROWS,
} from '@/src/lib/mock/screen-02';
import { StatCard, SourceRow, NoticeBox, QuickLink, BucketSelector, ScreenHeader } from '@/src/components/bucket-screen';

/** 최종 인제스트 표시 — 커밋된 인제스트 잡의 끝난 시각 중 최신. */
function formatIngestTime(jobs: IngestJob[]): string {
  const committed = jobs
    .filter((j) => j.state === 'committed' && j.finishedAt)
    .sort((a, b) => (a.finishedAt ?? '').localeCompare(b.finishedAt ?? ''));
  if (committed.length === 0) return '기록 없음';
  const raw = committed[committed.length - 1].finishedAt ?? '';
  return raw.slice(0, 16).replace('T', ' ');
}

export default function CodeBucketPage() {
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

  // 목업 연결 소스 목록 — 저장소 인제스트 잡(kind=repository)을 연결 소스로 표시.
  const repoJobs = jobs.filter((j) => j.kind === 'repository');

  return (
    <Stack style={{ padding: '8px 16px 16px', gap: '24px' }}>
      <ScreenHeader title="코드 / 프로젝트 버킷" subtitle="스토어: ws-local/code.rl · 자동 인제스트 · 코드 데이터 외부 전송 없음" right={<BucketSelector items={bucketList} selected={selectedBucket} onChange={setSelectedBucket} />} />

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

          {statsLoading ? (
            <Text color="secondary">통계 불러오는 중…</Text>
          ) : stats ? (
            <>
              <Stack direction="horizontal" gap={3} style={{ gap: '20px' }}>
                <StatCard label="노드" value={stats.graph?.available ? String(stats.graph.nodeCount ?? 0) : '—'} caption="심볼 · 계약 · 리포지토리" captionColor="#047857" />
                <StatCard label="엣지" value={stats.graph?.available ? String(stats.graph.relCount ?? 0) : '—'} caption="호출 · 참조 · 계약 매칭" captionColor="#047857" />
                {/* 지시 322 (다): 목업 «최종 인제스트» 카드 각주 «전체 성공 · 0건 경고»
                    (SCREEN-02 :62) — 경고 건수를 주는 API 가 없어 목업 글자 그대로.
                    StatCard 는 공용 컴포넌트(고치지 않음)라 목업과 같은 모양으로 인라인. */}
                <Card width={316} height={120} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px' }}>
                  <Stack gap={1}>
                    <Text style={{ color: '#6b7280', fontSize: '12px' }}>최종 인제스트</Text>
                    <Text style={{ color: '#111827', fontSize: '26px', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{formatIngestTime(jobs)}</Text>
                    <Text data-mock="true" style={{ color: '#6b7280', fontSize: '11px' }}>{SCREEN02_MOCK_INGEST_CAPTION}</Text>
                  </Stack>
                </Card>
              </Stack>

              <Card width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '18px 0 0' }}>
                <Stack style={{ gap: '6px' }}>
                  <Text data-mock={repoJobs.length === 0 ? 'true' : undefined} style={{ color: '#111827', fontSize: '15px', fontWeight: 700, paddingLeft: '24px' }}>{repoJobs.length === 0 ? '연결 소스 (3)' : `연결 소스 (${repoJobs.length})`}</Text>
                  {repoJobs.length === 0 ? (
                    <>
                      {/* 지시 322 (다): 빈 상태에서만 목업 «연결 소스» 예시 행 2개를
                          목 자료로 그린다 (SCREEN-02 :66-77, 지시 6 — 실제 목록 행이
                          있는 자리에는 섞지 않는다). 행 모양은 SourceRow 와 같다. */}
                      {SCREEN02_MOCK_SOURCE_ROWS.map((row) => (
                        <Stack key={row.name} direction="horizontal" gap={0} style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', height: '52px', padding: '0 24px', alignItems: 'center' }}>
                          <Text data-mock="true" style={{ color: '#6b7280', fontSize: '11px', flex: '0 0 54px' }}>{row.prefix}</Text>
                          <Stack gap={0} style={{ flex: '1 1 auto', minWidth: 0 }}>
                            <Text data-mock="true" style={{ color: '#111827', fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.name}</Text>
                            <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{row.caption}</Text>
                          </Stack>
                          <Text data-mock="true" style={{ background: row.stateBg, color: '#ffffff', fontSize: '11px', width: '100px', height: '24px', borderRadius: '12px', textAlign: 'center', lineHeight: '24px', flex: '0 0 100px', marginLeft: '12px' }}>{row.stateLabel}</Text>
                        </Stack>
                      ))}
                    </>
                  ) : repoJobs.map((job, i) => (
                    <SourceRow key={job.id} prefix={'저장소 ' + (i + 1)} name={job.sourceRef ?? job.id} caption={'1:1:1 격리 · 스토어 재구축 없음 (R-BKT-1)'} stateLabel={job.state === 'committed' ? '동기화됨' : job.state === 'failed' ? '실패' : '대기'} stateBg={job.state === 'committed' ? '#059669' : job.state === 'failed' ? '#b91c1c' : '#6b7280'} />
                  ))}
                </Stack>
              </Card>

              <NoticeBox title="인제스트 품질 게이트 (R-ING-1)" body="빌드 출력·반복 문서는 배제됩니다(.graphifyignore) · 시크릿 파일은 자동 스킵 · 코드 구조 그래프화는 자동·무료" />

              <Stack style={{ gap: '8px' }}>
                <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>이 버킷에서 자주 가는 곳</Text>
                <Stack direction="horizontal" gap={2} style={{ gap: '16px' }}>
                  <QuickLink href="/code-graph" label="그래프 탐색기 (코드 그래프 뷰)" />
                  <QuickLink href="/review" label="검수 큐 — 이 버킷 필터" />
                  <QuickLink href="/ingest" label="인제스트 상태 (03에서 소스 관리)" />
                </Stack>
              </Stack>
            </>
          ) : null}
        </>
      )}
    </Stack>
  );
}
