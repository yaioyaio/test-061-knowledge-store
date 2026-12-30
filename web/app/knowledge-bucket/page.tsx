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
import {
  SCREEN03_MOCK_LAST_UPLOAD,
  SCREEN03_MOCK_DOC_ROWS,
  SCREEN03_MOCK_UPLOAD_CAPTION,
} from '@/src/lib/mock/screen-03';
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
    <Stack style={{ padding: '8px 16px 16px', gap: '24px' }}>
      <ScreenHeader title="지식 / 문서 버킷" subtitle="스토어: ws-local/knowledge.rl · 반자동 인제스트 · 시맨틱 추출 (로컬 Ollama)" right={<BucketSelector items={bucketList} selected={selectedBucket} onChange={setSelectedBucket} />} />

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
                {/* 지시 323 (다): 목업 «최종 업로드» 카드 각주 «문서 2건 · 이미지 1건
                    대기» (SCREEN-03 :62) — 대기 건수를 세는 칸이 없어 목업 글자 그대로.
                    StatCard 는 공용 컴포넌트(고치지 않음)라 목업과 같은 모양으로 인라인. */}
                <Card width={316} height={120} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px' }}>
                  <Stack gap={1}>
                    <Text style={{ color: '#6b7280', fontSize: '12px' }}>최종 업로드</Text>
                    <Text data-mock={formatLastUpload(jobs) === '기록 없음' ? 'true' : undefined} style={{ color: '#111827', fontSize: '26px', fontWeight: 700, whiteSpace: 'nowrap' }}>{formatLastUpload(jobs) === '기록 없음' ? SCREEN03_MOCK_LAST_UPLOAD : formatLastUpload(jobs)}</Text>
                    <Text data-mock="true" style={{ color: '#6b7280', fontSize: '11px' }}>{SCREEN03_MOCK_UPLOAD_CAPTION}</Text>
                  </Stack>
                </Card>
              </Stack>

              <Card width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '18px 0 0' }}>
                <Stack style={{ gap: '6px' }}>
                  <Text data-mock={docJobs.length === 0 ? 'true' : undefined} style={{ color: '#111827', fontSize: '15px', fontWeight: 700, paddingLeft: '24px' }}>{docJobs.length === 0 ? '최근 문서 (3)' : `최근 문서 (${docJobs.length})`}</Text>
                  {docJobs.length === 0 ? (
                    <>
                      {/* 지시 323 (다): 빈 상태에서만 목업 «최근 문서» 예시 행 2개를
                          목 자료로 그린다 (SCREEN-03 :66-77, 지시 6 — 실제 목록 행이
                          있는 자리에는 섞지 않는다). 행 모양은 SourceRow 와 같다. */}
                      {SCREEN03_MOCK_DOC_ROWS.map((row) => (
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
