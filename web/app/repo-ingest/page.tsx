'use client';

/**
 * 저장소 연결 + 인제스트 화면 (화면 20) — 인제스트 상태(05) 상단 진입.
 * 규격: 목업 SCREEN-20-REPO-INGEST, API 명세 §4.5.
 * 지시 42 (D-34): 저장소 인제스트 ETL 지원 — 제출 활성.
 * - 서버(POST /buckets/{bucketId}/ingest/repos)는 경로를 검증하고 잡을 만들고
 *   202를 돌려준다. 원격 주소는 계속 거부(422).
 * - 워커는 '{저장소}/graphify-out/graph.json'(Graphify 산출물)을 읽어 변환한다.
 *   Graphify 자동 실행·실시간 감시·Gortex는 미지원 — 화면 안내로 알린다.
 * - 연결된 저장소 목록은 저장소 목록 전용 API가 없어 인제스트 소스(저장소 인제스트 잡)로
 *   표시한다. 진행률·상세 세부는 API가 없어 비활성+보고.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Button,
  Card,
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
import { formatDateTime } from '@/src/lib/datetime';
import { ScreenHeader, BucketSelector, NoticeBox, ProgressBar } from '@/src/components/bucket-screen';
import { userMessage } from '@/src/lib/user-message';
import { lastPathSegment } from '@/src/lib/path-leaf';
import {
  SCREEN20_MOCK_BACKEND_LABEL,
  SCREEN20_MOCK_BACKEND_OPTIONS,
  SCREEN20_MOCK_DETAIL_LABEL,
  SCREEN20_MOCK_PROGRESS_NOTE,
  SCREEN20_MOCK_REPO2_NOTE,
} from '@/src/lib/mock/screen-20';

export default function RepoIngestPage() {
  const [bucketList, setBucketList] = useState<BucketItem[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<string>('');
  const [repoPath, setRepoPath] = useState('');
  const [jobs, setJobs] = useState<IngestJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 지시 42 D-34: 연결 제출 상태.
  const [submitting, setSubmitting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);
  const [disconnectMessage, setDisconnectMessage] = useState<string | null>(null);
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

  // 선택 버킷이 바뀌면 인제스트 소스를 다시 불러온다 (콜백에서만 setState).
  useEffect(() => {
    if (!selectedBucket) return;
    let cancelled = false;
    ingest
      .bucketStatus(selectedBucket)
      .then((res) => {
        if (!cancelled) setJobs(res.items);
      })
      .catch((err) => {
        if (!cancelled) setError(userMessage(err, '인제스트 소스를 불러오지 못했습니다.'));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedBucket]);

  /** 지시 42 D-34: 저장소 연결 제출 — 잡 생성(202) 뒤 목록을 다시 불러온다. */
  async function handleConnect() {
    if (!selectedBucket || submitting) return;
    setSubmitting(true);
    setConnectError(null);
    try {
      await ingest.connectRepo(selectedBucket, repoPath.trim());
      setRepoPath('');
      const jobsRes = await ingest.bucketStatus(selectedBucket);
      setJobs(jobsRes.items);
    } catch (err) {
      if (err instanceof ApiError) {
        setConnectError(err.problem.detail ?? err.problem.title ?? '저장소 연결에 실패했습니다.');
      } else {
        setConnectError('저장소 연결에 실패했습니다.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDisconnect(job: IngestJob) {
    if (!job.sourceRef || disconnectingId) return;
    if (!window.confirm('이 저장소의 대기·실행 중인 인제스트를 취소할까요? 이력은 남습니다.')) return;
    setDisconnectingId(job.id);
    setDisconnectMessage(null);
    setError(null);
    try {
      const res = await ingest.disconnectRepo(selectedBucket, job.sourceRef);
      setDisconnectMessage(`대기·실행 중인 인제스트 ${res.cancelledJobs}건을 취소했습니다.`);
      const jobsRes = await ingest.bucketStatus(selectedBucket);
      setJobs(jobsRes.items);
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) {
        router.replace('/login');
      } else if (err instanceof ApiError) {
        setError(err.problem.detail ?? err.problem.title ?? '저장소 해제에 실패했습니다.');
      } else {
        setError('저장소 해제에 실패했습니다.');
      }
    } finally {
      setDisconnectingId(null);
    }
  }

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  // 목업 연결된 저장소 목록 — 저장소 인제스트 잡(kind=repository)으로 표시.
  const repoJobs = jobs.filter((j) => j.kind === 'repository');

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <ScreenHeader title="저장소 연결 + 인제스트" subtitle="코드 버킷 자동 인제스트 (R-ING-1) · 코드 전체 구조 그래프화 — 무료, 로컬 처리" right={<BucketSelector items={bucketList} selected={selectedBucket} onChange={setSelectedBucket} />} />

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

          {/* 저장소 연결 폼 (목업 그대로) — 지시 42 D-34: 제출 활성화. */}
          <Card width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px', minHeight: '150px' }}>
            <Stack gap={2}>
              <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 600 }}>저장소 연결</Text>
              <TextInput
                label="저장소 경로"
                isLabelHidden
                aria-label="저장소 경로"
                value={repoPath}
                onChange={setRepoPath}
                placeholder="저장로 경로 또는 Git URL 입력…"
              />
              <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                <Button label="저장소 연결" isDisabled={submitting || repoPath.trim() === ''} style={{ width: '100px', height: '30px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '12px' }} clickAction={() => handleConnect()} />
                <Text style={{ color: '#9ca3af', fontSize: '11px' }}>연결 시 자동 인제스트 + 변경 감시 시작</Text>
                {/* 지시 319 (다): 목업 «백엔드 선택» 라디오 2개 (SCREEN-20 :55-60) —
                    백엔드 선택을 주는 API 가 없어 목업 모양 그대로 무동작. 입력줄과
                    단추 줄 사이가 아니라 단추 줄 오른쪽 (목업은 같은 y 줄). */}
                <Stack direction="horizontal" gap={3} style={{ marginLeft: 'auto', alignItems: 'center' }}>
                  <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px' }}>{SCREEN20_MOCK_BACKEND_LABEL}</Text>
                  {SCREEN20_MOCK_BACKEND_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      data-mock="true"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                    >
                      <span style={{ width: '16px', height: '16px', borderRadius: '50%', border: opt.selected ? '2px solid #2563eb' : '2px solid #9ca3af', background: '#ffffff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 16px' }}>
                        {opt.selected && <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#2563eb' }} />}
                      </span>
                      <Text data-mock="true" style={{ color: opt.selected ? '#111827' : '#374151', fontSize: '12px' }}>{opt.label}</Text>
                    </button>
                  ))}
                </Stack>
              </Stack>
              <Text color="secondary" size="xsm" role="status">
                로컬 저장소 폴더 안의 graphify-out/graph.json (Graphify 산출물)을 읽어
                적재합니다. 원격 주소는 지원하지 않고, 실시간 감시·Graphify 자동
                실행은 하지 않습니다 — 먼저 Graphify로 산출물을 만들어 두세요.
              </Text>
              {connectError && (
                <Text color="accent" size="xsm" role="alert">
                  {connectError}
                </Text>
              )}
            </Stack>
          </Card>

          {/* 연결된 저장소 목록 (목업) — 저장소 목록 전용 API가 없어 저장소 인제스트 잡으로 표시.
              진행률 바·상세 세부는 API가 없어 비활성+보고. */}
          <Stack gap={2}>
            <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>연결된 저장소 ({repoJobs.length})</Text>
            {disconnectMessage && (<Text role="status">{disconnectMessage}</Text>)}
            {repoJobs.length === 0 ? (
              <Text color="secondary">연결된 저장소가 없습니다.</Text>
            ) : (
              <Stack gap={2}>
                {repoJobs.map((job) => {
                  const pill = job.state === 'running' ? { label: '인제스트 중', bg: '#eff6ff', color: '#1d4ed8', pct: 50, bar: '#2563eb' } : job.state === 'committed' ? { label: '완료', bg: '#ecfdf5', color: '#047857', pct: 100, bar: '#10b981' } : job.state === 'failed' ? { label: '실패', bg: '#fef2f2', color: '#b91c1c', pct: 100, bar: '#f59e0b' } : job.state === 'preview_ready' ? { label: '미리보기 준비', bg: '#eff6ff', color: '#1d4ed8', pct: 50, bar: '#2563eb' } : job.state === 'cancelled' ? { label: '취소됨', bg: '#f3f4f6', color: '#4b5563', pct: 0, bar: '#2563eb' } : { label: '대기', bg: '#f3f4f6', color: '#4b5563', pct: 0, bar: '#2563eb' };
                  // 지시 319 (다): 진행 중 행은 목업 «인제스트 중 62%» 각주, 그 외 행은
                  // 목업 저장소 2 «Graphify 스냅샷 · 노드 …» 각주 (줄 끝자리 — 목업 순서).
                  const note = pill.label === '인제스트 중' ? SCREEN20_MOCK_PROGRESS_NOTE : SCREEN20_MOCK_REPO2_NOTE;
                  return (
                    <Card key={job.id} width={988} height={104} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px' }}>
                      <Stack gap={1}>
                        <Stack direction="horizontal" gap={2}>
                          <span title={job.sourceRef ?? job.id}><Text style={{ color: '#111827', fontSize: '14px', fontWeight: 600 }}>{job.sourceRef ? lastPathSegment(job.sourceRef) : job.id}</Text></span>
                          <Text style={{ background: pill.bg, color: pill.color, fontSize: '11px', height: '22px', borderRadius: '11px', padding: '0 12px', lineHeight: '22px', whiteSpace: 'nowrap', flexShrink: 0 }}>{pill.label}</Text>
                          {/* 지시 319 (다): 목업 행 «상세» 단추 (SCREEN-20 :74-75·:85-86 —
                              모든 행) — 저장소 상세 API 가 없어 목업 모양 그대로 무동작. */}
                          <button
                            type="button"
                            data-mock="true"
                            style={{ marginLeft: 'auto', width: '72px', height: '28px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', cursor: 'pointer', flex: '0 0 72px' }}
                          >
                            {SCREEN20_MOCK_DETAIL_LABEL}
                          </button>
                          {(job.state === 'queued' || job.state === 'running') && job.sourceRef && (
                            <Stack direction="horizontal" gap={2}>
                              <Button label="해제" isDisabled={disconnectingId === job.id} style={{ width: '72px', height: '28px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => handleDisconnect(job)} />
                            </Stack>
                          )}
                        </Stack>
                        <Text style={{ color: '#6b7280', fontSize: '12px' }}>저장소 인제스트 · {formatDateTime(job.createdAt)}</Text>
                        {/* 지시 319 (다): 목업 행 설명 각주 (진행 중 «인제스트 중 62%»
                            SCREEN-20 :70, 그 외 «Graphify 스냅샷 · 노드 …» :83) — 진행
                           률 숫자·노드 수를 주는 API 가 없어 목업 글자 그대로. */}
                        <Text data-mock="true" style={{ color: '#6b7280', fontSize: '11px' }}>{note}</Text>
                        <ProgressBar pct={pill.pct} color={pill.bar} />
                      </Stack>
                    </Card>
                  );
                })}
              </Stack>
            )}
          </Stack>

          <NoticeBox title="인제스트 품질 게이트 (R-ING-1)" body="빌드 출력·반복 문서는 배제됩니다(.graphifyignore) · 시크릿 파일(.env, .pem 등)은 자동 스킵 · 미지원 언어는 .graphifyrc 매핑 또는 수동 노트화" />
        </>
      )}
    </Stack>
  );
}
