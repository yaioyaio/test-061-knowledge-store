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
import { notifyShellRefresh } from '@/src/lib/shell-state';
import {
  SCREEN20_MOCK_BACKEND_LABEL,
  SCREEN20_MOCK_BACKEND_OPTIONS,
  SCREEN20_MOCK_DETAIL_LABEL,
  SCREEN20_MOCK_EMPTY_ROWS,
} from '@/src/lib/mock/screen-20';
import { MockNote } from '@/src/components/mock-note';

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
      // 지시 438: 성공 뒤 셸 갱신.
      notifyShellRefresh();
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
      // 지시 438: 성공 뒤 셸 갱신.
      notifyShellRefresh();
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

          {/* 저장소 연결 폼 (목업 그대로) — 지시 42 D-34: 제출 활성화.
              지시 336 항목 3: 입력 620 폭 + «백엔드 선택» 라벨 + 라디오 2개가 한 줄,
              다음 줄에 단추 + 각주 (목업 SCREEN-20 :52-63). 실제 제약 안내 글은
              카드 밖 아래로 내린다 — 지시 369: 화면 맨 아래(품질 게이트 뒤)로
              (문서 «지휘자 판단» — 카드 높이를 목업 150 에 가깝게). */}
          {/* 지시 374 화면 20: 카드 아래 여백 14px — 카드 아랫변을 목업(150 높이)에
              가깝게 (단추 아래 여백 24px → 14px). minHeight 150 은 그대로. */}
          <Card width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px 24px 14px', minHeight: '150px' }}>
            <Stack gap={2}>
              <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 600 }}>저장소 연결</Text>
              <Stack direction="horizontal" style={{ alignItems: 'center', gap: '20px' }}>
                <TextInput
                  label="저장소 경로"
                  isLabelHidden
                  aria-label="저장소 경로"
                  value={repoPath}
                  onChange={setRepoPath}
                  placeholder="저장로 경로 또는 Git URL 입력…"
                  containerStyle={{ width: '620px', flex: '0 0 620px' }}
                  controlStyle={{ height: '40px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px' }}
                />
                {/* 지시 319 (다): 목업 «백엔드 선택» 라디오 2개 (SCREEN-20 :55-60) —
                    백엔드 선택을 주는 API 가 없어 지시 421 기준 유지: 자리·크기·색
                    그대로 비활성(disabled + aria-disabled) + title «준비 중인 기능입니다».
                    지시 336 항목 3: 입력줄 같은 줄 (목업은 입력·라벨·라디오가 같은 y 줄). */}
                <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px', flexShrink: 0 }}>{SCREEN20_MOCK_BACKEND_LABEL}</Text>
                {/* 지시 348 화면 20 항목 2: 라디오 2개 사이 35px — 목업 «Gortex 실시간» 위치. */}
                <Stack direction="horizontal" style={{ alignItems: 'center', flexShrink: 0, gap: '35px' }}>
                  {SCREEN20_MOCK_BACKEND_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      disabled
                      aria-disabled="true"
                      title="준비 중인 기능입니다"
                      data-mock="true"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: 'none', border: 'none', padding: 0, cursor: 'default' }}
                    >
                      <span style={{ width: '16px', height: '16px', borderRadius: '50%', border: opt.selected ? '2px solid #2563eb' : '2px solid #9ca3af', background: '#ffffff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 16px' }}>
                        {opt.selected && <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#2563eb' }} />}
                      </span>
                      <Text data-mock="true" style={{ color: opt.selected ? '#111827' : '#374151', fontSize: '12px' }}>{opt.label}</Text>
                    </button>
                  ))}
                </Stack>
              </Stack>
              {/* 지시 369 화면 20 항목 1: 단추 줄 위 여백 8px — 목업 입력·단추 사이
                  16px에 가깝게 (단추 248~277 예상). */}
              <Stack direction="horizontal" gap={2} style={{ alignItems: 'center', marginTop: '8px' }}>
                <Button label={submitting ? '연결 중…' : '저장소 연결'} isDisabled={submitting || repoPath.trim() === ''} style={{ width: '100px', height: '30px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '12px' }} clickAction={() => handleConnect()} />
                <Text style={{ color: '#9ca3af', fontSize: '11px' }}>연결 시 자동 인제스트 + 변경 감시 시작</Text>
              </Stack>
              {connectError && (
                <Text color="accent" size="xsm" role="alert">
                  {connectError}
                </Text>
              )}
            </Stack>
          </Card>
          {/* 지시 369 화면 20 항목 2: 카드 아래 안내 글은 목업 영역(목록 구역)을
              33px 밀어서 «인제스트 품질 게이트» 상자 뒤(화면 맨 아래)로 옮긴다. */}

          {/* 연결된 저장소 목록 (목업) — 저장소 목록 전용 API가 없어 저장소 인제스트 잡으로 표시.
              진행률 바·상세 세부는 API가 없어 비활성+보고. 지시 336 항목 8: 제목과 폼 카드 사이
              간격 12px 보강. */}
          <Stack gap={2} style={{ marginTop: '12px' }}>
            <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>연결된 저장소 ({repoJobs.length})</Text>
            {disconnectMessage && (<Text role="status">{disconnectMessage}</Text>)}
            {repoJobs.length === 0 ? (
              /* 지시 336 항목 1·2: 저장소 0건 — 목업 예시 행 2장(knowledge-studio 인제스트 중
                 62% / relate 완료)을 목 자료로 그린다. «연결된 저장소가 없습니다.» 빈 상태 글은
                 쓰지 않는다. 실제 행이 있으면 목업 예시 행을 섞지 않는다 (규칙 6). */
              <Stack gap={2} data-testid="repo-mock-list" data-mock="true">
                {SCREEN20_MOCK_EMPTY_ROWS.map((row, i) => (
                  <Card key={row.name} width={988} height={104} padding={6} data-testid="repo-mock-row" data-mock="true" style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '18px 24px', boxSizing: 'border-box' }}>
                    {/* 지시 348 화면 20 항목 3: 실제 행과 같은 가로 2칸 — 오른쪽에 «상세»·«해제»
                        무동작 목 단추 2개 (목업은 두 행 모두 단추 2개가 있다). */}
                    <Stack direction="horizontal" gap={2}>
                      <Stack style={{ flex: 1, minWidth: 0, gap: '10px' }}>
                        <Stack direction="horizontal" gap={2}>
                          <span style={{ minWidth: '170px' }}><Text style={{ color: '#111827', fontSize: '14px', fontWeight: 600 }}>{row.name}</Text></span>
                          <Text style={{ background: row.pillBg, color: row.pillColor, fontSize: '11px', height: '22px', borderRadius: '11px', padding: '0 12px', lineHeight: '22px', whiteSpace: 'nowrap', minWidth: '72px', textAlign: 'center', flexShrink: 0, boxSizing: 'border-box' }}>{row.pillLabel}</Text>
                          {i === 0 && <MockNote />}
                        </Stack>
                        <Text style={{ color: '#6b7280', fontSize: '12px' }}>{row.desc}</Text>
                        <ProgressBar pct={row.pct} color={row.bar} />
                      </Stack>
                      {/* 지시 422 (다): 예시 행 안 단추 2개 — «예시» 묶음이므로
                          비활성 + title «예시 화면의 단추입니다». */}
                      <Stack style={{ width: '72px', gap: '6px', marginRight: '64px', flex: '0 0 72px' }}>
                        {['상세', '해제'].map((label) => (
                          <button
                            key={label}
                            type="button"
                            disabled
                            aria-disabled="true"
                            title="예시 화면의 단추입니다"
                            data-mock="true"
                            style={{ width: '72px', height: '28px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', cursor: 'default' }}
                          >
                            {label}
                          </button>
                        ))}
                      </Stack>
                    </Stack>
                  </Card>
                ))}
              </Stack>
            ) : (
              <Stack gap={2}>
                {repoJobs.map((job) => {
                  const pill = job.state === 'running' ? { label: '인제스트 중', bg: '#eff6ff', color: '#1d4ed8', pct: 50, bar: '#2563eb' } : job.state === 'committed' ? { label: '완료', bg: '#ecfdf5', color: '#047857', pct: 100, bar: '#10b981' } : job.state === 'failed' ? { label: '실패', bg: '#fef2f2', color: '#b91c1c', pct: 100, bar: '#f59e0b' } : job.state === 'preview_ready' ? { label: '미리보기 준비', bg: '#eff6ff', color: '#1d4ed8', pct: 50, bar: '#2563eb' } : job.state === 'cancelled' ? { label: '취소됨', bg: '#f3f4f6', color: '#4b5563', pct: 0, bar: '#2563eb' } : { label: '대기', bg: '#f3f4f6', color: '#4b5563', pct: 0, bar: '#2563eb' };
                  const finished = job.state === 'committed' || job.state === 'failed' || job.state === 'cancelled';
                  return (
                    /* 지시 336 항목 1: 카드 안을 3줄(이름 줄·설명 1줄·막대)로 — 목업 104px 안에
                       들어가게 padding 18px 24px, 줄 간격 10px. 항목 2: 실제 행에는 실제 값만 —
                       설명 줄은 목업 문장 꼴(«Graphify 스냅샷 · 마지막 인제스트 날짜»), 목업 각주
                       문구(«노드 8,412…»·«인제스트 중 62%»)는 그리지 않는다. 항목 4: 오른쪽 칸에
                       «상세»·«해제» 세로 2개 — «해제»는 끝난 작업에서 비활성. */
                    <Card key={job.id} width={988} height={104} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '18px 24px', boxSizing: 'border-box' }}>
                      <Stack direction="horizontal" gap={2}>
                        <Stack style={{ flex: 1, minWidth: 0, gap: '10px' }}>
                          <Stack direction="horizontal" gap={2}>
                            <span title={job.sourceRef ?? job.id} style={{ minWidth: '170px' }}><Text style={{ color: '#111827', fontSize: '14px', fontWeight: 600 }}>{job.sourceRef ? lastPathSegment(job.sourceRef) : job.id}</Text></span>
                            <Text style={{ background: pill.bg, color: pill.color, fontSize: '11px', height: '22px', borderRadius: '11px', padding: '0 12px', lineHeight: '22px', whiteSpace: 'nowrap', minWidth: '72px', textAlign: 'center', flexShrink: 0, boxSizing: 'border-box' }}>{pill.label}</Text>
                          </Stack>
                          <Text style={{ color: '#6b7280', fontSize: '12px' }}>Graphify 스냅샷 · 마지막 인제스트 {formatDateTime(job.createdAt)}</Text>
                          <ProgressBar pct={pill.pct} color={pill.bar} />
                        </Stack>
                        {/* 지시 348 화면 20 항목 1: marginRight 64px — 목업대로 25px 오른쪽. */}
                        <Stack style={{ width: '72px', gap: '6px', marginRight: '64px', flex: '0 0 72px' }}>
                          {/* 지시 319 (다): 목업 행 «상세» 단추 (SCREEN-20 :74-75·:85-86 —
                              모든 행) — 저장소 상세 API 가 없어 지시 421 기준 유지:
                              자리·크기·색 그대로 비활성 + title «준비 중인 기능입니다». */}
                          <button
                            type="button"
                            disabled
                            aria-disabled="true"
                            title="준비 중인 기능입니다"
                            data-mock="true"
                            style={{ width: '72px', height: '28px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', cursor: 'default' }}
                          >
                            {SCREEN20_MOCK_DETAIL_LABEL}
                          </button>
                          <Button label={disconnectingId === job.id ? '해제 중…' : '해제'} isDisabled={finished || disconnectingId === job.id || !job.sourceRef} style={{ width: '72px', height: '28px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => handleDisconnect(job)} />
                        </Stack>
                      </Stack>
                    </Card>
                  );
                })}
              </Stack>
            )}
          </Stack>

          <NoticeBox title="인제스트 품질 게이트 (R-ING-1)" body="빌드 출력·반복 문서는 배제됩니다(.graphifyignore) · 시크릿 파일(.env, .pem 등)은 자동 스킵 · 미지원 언어는 .graphifyrc 매핑 또는 수동 노트화" />

          {/* 지시 369 화면 20 항목 2: 카드 아래이던 안내 글 — 목업 목록 구역을
              밀지 않도록 화면 맨 아래(품질 게이트 상자 뒤)로 옮긴 글. */}
          <Text color="secondary" size="xsm" role="status">
            로컬 저장소 폴더 안의 graphify-out/graph.json (Graphify 산출물)을 읽어
            적재합니다. 원격 주소는 지원하지 않고, 실시간 감시·Graphify 자동
            실행은 하지 않습니다 — 먼저 Graphify로 산출물을 만들어 두세요.
          </Text>
        </>
      )}
    </Stack>
  );
}
