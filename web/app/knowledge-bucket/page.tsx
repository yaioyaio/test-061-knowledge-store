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
// 지시 410: 화면 03 목 자료 («최종 업로드» 목 값 «어제»·각주 «문서 2건 · 이미지
// 1건 대기»·«최근 문서 (3)» 예시 행 2개)를 더 이상 그리지 않는다 — 목 상수 파일은
// 삭제하지 않고 임포트만 제거.
import { StatCard, SourceRow, NoticeBox, QuickLink, BucketSelector, ScreenHeader } from '@/src/components/bucket-screen';

/** 최종 업로드 표시 — 커밋된 문서 업로드 잡의 끝난 시각 중 최신. */
function formatLastUpload(jobs: IngestJob[]): string {
  const committed = jobs
    .filter((j) => j.kind === 'document' && j.state === 'committed' && j.finishedAt)
    .sort((a, b) => (a.finishedAt ?? '').localeCompare(b.finishedAt ?? ''));
  if (committed.length === 0) return '기록 없음';
  // 정렬은 UTC 원문 그대로 두고 표기만 공용 함수로 바꾼다 (지시 104 D-90).
  const raw = committed[committed.length - 1].finishedAt ?? '';
  return raw.slice(0, 16).replace('T', ' ');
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
          setSelectedBucket((res.items.find((b) => b.kind === 'knowledge') ?? res.items[0]).id); // 지시 473: 제 종류의 버킷 먼저 (R-BKT-5)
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
    <Stack style={{ padding: '8px 16px 16px', gap: '24px' }}>
      {/* 지시 413: 부제에서 «스토어: ws-local/knowledge.rl · »만 제거 — 스토어 이름을
          주는 필드가 BucketStats 에 없어(지시 413 확인) 대체 없이 뺀다. 설명 글은 유지. */}
      <ScreenHeader title="지식 / 문서 버킷" subtitle="반자동 인제스트 · 시맨틱 추출 (로컬 Ollama)" right={<BucketSelector items={bucketList} selected={selectedBucket} onChange={setSelectedBucket} />} />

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
                <StatCard label="노드" value={stats.graph?.available ? String(stats.graph.nodeCount ?? 0) : '—'} caption="개념 · 결정 · 문서" captionColor="#047857" />
                <StatCard label="엣지" value={stats.graph?.available ? String(stats.graph.relCount ?? 0) : '—'} caption="REFERENCES · DECIDES 등" captionColor="#047857" />
                {/* 지시 410: «최종 업로드» 목 값 «어제»·각주 «문서 2건 · 이미지 1건
                    대기»(지시 323 (다)의 목업 글자)를 그리지 않는다 — 문서 업로드
                    잡 0건이면 값도 «—», 각주 자리는 실제 값이 없어 비운다. */}
                <Card width={316} height={120} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px' }}>
                  <Stack gap={1}>
                    <Text style={{ color: '#6b7280', fontSize: '12px' }}>최종 업로드</Text>
                    <Text style={{ color: '#111827', fontSize: '26px', fontWeight: 700, whiteSpace: 'nowrap' }}>{formatLastUpload(jobs) === '기록 없음' ? '—' : formatLastUpload(jobs)}</Text>
                  </Stack>
                </Card>
              </Stack>

              {/* 지시 413: «저장소 연결로» 아래 안쪽 여백 20px (패딩 하단). */}
              <Card width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '18px 0 20px' }}>
                <Stack style={{ gap: '6px' }}>
                  {/* 지시 410: 문서 업로드 잡 0건에 «최근 문서 (3)» 예시 제목을
                      그리지 않는다 — 제목은 실제 건수 «최근 문서 (0)». */}
                  <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700, paddingLeft: '24px' }}>{`최근 문서 (${docJobs.length})`}</Text>
                  {docJobs.length === 0 ? (
                    /* 지시 410: 문서 업로드 0건에 목업 예시 행 2개를 그리지
                       않고 «없음» 안내 + «인제스트로» 링크만 보여 준다. */
                    <>
                      <Text style={{ color: '#6b7280', fontSize: '13px', paddingLeft: '24px', paddingRight: '24px' }}>업로드한 문서가 없습니다. 인제스트 화면에서 문서를 올리세요.</Text>
                      <a
                        href="/ingest"
                        style={{ alignSelf: 'flex-start', marginLeft: '24px', marginTop: '6px', display: 'inline-flex', alignItems: 'center', height: '30px', padding: '0 16px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', textDecoration: 'none' }}
                      >
                        인제스트로
                      </a>
                    </>
                  ) : docJobs.map((job, i) => (
                    <SourceRow key={job.id} prefix={'문서 ' + (i + 1)} name={job.sourceRef ?? job.id} caption={'1:1:1 격리 · 스토어 재구축 없음 (R-BKT-1)'} stateLabel={job.state === 'committed' ? '추출 완료' : job.state === 'failed' ? '실패' : '추출 중'} stateBg={job.state === 'committed' ? '#059669' : job.state === 'failed' ? '#b91c1c' : '#2563eb'} />
                  ))}
                </Stack>
              </Card>

              <NoticeBox title="선별적 시맨틱 추출 (R-ING-1)" body="문서는 선별 업로드 · 추출 결과는 적재 전 미리보기로 검수 · AMBIGUOUS는 검수 큐로 (R-SEA-4)" />

              <Stack style={{ gap: '8px' }}>
                <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>이 버킷에서 자주 가는 곳</Text>
                <Stack direction="horizontal" gap={2} style={{ gap: '16px' }}>
                  <QuickLink href="/notes" label="노트 편집기 (개인 노트와 동일 규격)" />
                  <QuickLink href="/wiki" label="위키 뷰 (문서 개념 페이지)" />
                  <QuickLink href="/ingest" label="문서 업로드 (12에서 업로드)" />
                </Stack>
              </Stack>
            </>
          ) : null}
        </>
      )}
    </Stack>
  );
}
