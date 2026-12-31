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
// 지시 410: 화면 02 목 자료(«연결 소스 (3)» 예시 제목·예시 행 2개)를 더 이상
// 그리지 않는다. 지시 413: 각주 «전체 성공 · 0건 경고»도 제거 — 경고 건수를 주는
// API 가 없어 계산 가능한 실제 값이 없다. 목 상수 파일은 삭제하지 않는다.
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
          setSelectedBucket((res.items.find((b) => b.kind === 'code') ?? res.items[0]).id); // 지시 473: 제 종류의 버킷 먼저 (R-BKT-5)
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
      {/* 지시 413: 부제에서 «스토어: ws-local/code.rl · »만 제거 — 스토어 이름을 주는
          필드가 BucketStats 에 없어(지시 413 확인) 대체 없이 뺀다. 설명 글은 유지. */}
      <ScreenHeader title="코드 / 프로젝트 버킷" subtitle="자동 인제스트 · 코드 데이터 외부 전송 없음" right={<BucketSelector items={bucketList} selected={selectedBucket} onChange={setSelectedBucket} />} />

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
                {/* 지시 413: «최종 인제스트» 카드 각주 «전체 성공 · 0건 경고» 제거 —
                    경고 건수를 주는 API 가 없어 계산 가능한 실제 값이 없는 가짜 고정
                    글이다. 통계 카드 아래 작은 글 «심볼 · 계약 · 리포지토리»는 설명
                    글이라 유지한다. */}
                <Card width={316} height={120} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px' }}>
                  <Stack gap={1}>
                    <Text style={{ color: '#6b7280', fontSize: '12px' }}>최종 인제스트</Text>
                    <Text style={{ color: '#111827', fontSize: '26px', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{formatIngestTime(jobs)}</Text>
                  </Stack>
                </Card>
              </Stack>

              {/* 지시 413: «저장소 연결로»·«인제스트로» 아래 안쪽 여백 20px (패딩 하단). */}
              <Card width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '18px 0 20px' }}>
                <Stack style={{ gap: '6px' }}>
                  {/* 지시 410: 저장소 인제스트 잡 0건에 «연결 소스 (3)» 예시 제목을
                      그리지 않는다 — 제목은 실제 건수 «연결 소스 (0)». */}
                  <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700, paddingLeft: '24px' }}>{`연결 소스 (${repoJobs.length})`}</Text>
                  {repoJobs.length === 0 ? (
                    /* 지시 410: 저장소 인제스트 0건에 목업 예시 행 2개를 그리지
                       않고 «없음» 안내 + «저장소 연결로» 링크만 보여 준다. */
                    <>
                      <Text style={{ color: '#6b7280', fontSize: '13px', paddingLeft: '24px', paddingRight: '24px' }}>연결된 저장소가 없습니다. 저장소 연결 화면에서 저장소를 연결하세요.</Text>
                      <a
                        href="/repo-ingest"
                        style={{ alignSelf: 'flex-start', marginLeft: '24px', marginTop: '6px', display: 'inline-flex', alignItems: 'center', height: '30px', padding: '0 16px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', textDecoration: 'none' }}
                      >
                        저장소 연결로
                      </a>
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
