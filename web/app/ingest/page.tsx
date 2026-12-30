'use client';

/**
 * 인제스트 화면 (화면 05) — 버킷별 인제스트 잡 상태 목록.
 * 규격: 목업 SCREEN-05-INGEST-STATUS, API 명세 §4.5.
 * 잡 실행은 Python 워커 담당 — 화면은 상태 조회와 취소만 (확정 T-6).
 * 지시 15-C: 문서 업로드 섹션 추가 (화면 21, API 명세 §4.5).
 * 지시 39 H2: 미리보기 → 커밋 흐름 연결. 업로드된 잡이 미리보기 준비 상태이면
 * 미리보기를 열고 확인 단계 뒤 커밋한다 (R-ING-1 — 적재 전 검수).
 * 지시 40 B: 백엔드(모델) 표시(GET /settings/llm-backend)와 잡 자동 새로 고침 추가.
 * 잡 조회 응답에 진행 값(단계·처리 수)이 없으므로 퍼센트를 지어내지 않고
 * 상태 배지 + 일정 간격 새로 고침만 쓴다 (진행률은 서버가 줄 때만).
 * 지시 41 D-33: 선택 적재 — 미리보기 목록에 체크박스(기본 전부 선택)와
 * '선택 항목 적재 (N)'·'전체 적재' 버튼. 제외한 노드는 커밋 본문
 * {"excludedGids": [...]}로 보내고, 서버는 그래프·검수 큐에서 뺀다.
 */

import { Card } from '@astryxdesign/core/Card';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Button,
  Stack,
  Text,
} from '@astryxdesign/core';
import {
  buckets,
  BucketItem,
  ingest,
  IngestJob,
  IngestPreviewResponse,
  LlmBackendStatus,
  UploadResponse,
  settings,
  ApiError,
} from '@/src/lib/api';
import { ScreenHeader, ProgressBar, BucketSelector } from '@/src/components/bucket-screen';
import { ingestPillStyle } from '@/src/lib/ingest-pill';
import { knownUserMessage, userMessage } from '@/src/lib/user-message';
import { splitUploadFiles } from '@/src/lib/upload-filter';
import { loadBucketReviewCounts } from '@/src/lib/bucket-graph-counts';
import { lastPathSegment } from '@/src/lib/path-leaf';
import {
  SCREEN21_MOCK_COMMIT_NOTE,
  SCREEN21_MOCK_EXCLUDE_LABEL,
  SCREEN21_MOCK_SEMANTIC_RUN_LABEL,
  SCREEN21_MOCK_FILE_ROWS,
  SCREEN21_MOCK_PREVIEW_EDGES,
  SCREEN21_MOCK_PREVIEW_MORE,
  SCREEN21_MOCK_PREVIEW_NODES,
  SCREEN21_MOCK_PREVIEW_NOTE,
  SCREEN21_MOCK_PREVIEW_TARGET,
  SCREEN21_MOCK_PREVIEW_TITLE,
} from '@/src/lib/mock/screen-21';
import {
  SCREEN05_MOCK_LOG_LINES,
  SCREEN05_MOCK_LOG_TITLE,
  SCREEN05_MOCK_REINDEX_LABEL,
} from '@/src/lib/mock/screen-05';

const STATE_LABEL: Record<string, string> = {
  queued: '대기',
  running: '실행 중',
  preview_ready: '미리보기 준비',
  committed: '적재 완료',
  failed: '실패',
  cancelled: '취소됨',
};

export default function IngestPage() {
  const router = useRouter();
  const [reviewByBucket, setReviewByBucket] = useState<Record<string, number>>({});
  const [bucketList, setBucketList] = useState<BucketItem[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<string>('');
  const [jobs, setJobs] = useState<IngestJob[]>([]);
  const [allJobs, setAllJobs] = useState<Record<string, IngestJob[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 문서 업로드 상태
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<UploadResponse | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // 미리보기 → 커밋 상태 (지시 39 H2)
  const [preview, setPreview] = useState<IngestPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [committing, setCommitting] = useState<string | null>(null);

  // 지시 41 D-33: 선택 적재 — 체크 해제한 노드의 gid 목록. 기본은 전부 선택.
  const [excludedGids, setExcludedGids] = useState<string[]>([]);

  // 백엔드(모델) 표시 (지시 40 B) — 서버가 주는 값만 보여 준다.
  const [llmStatus, setLlmStatus] = useState<LlmBackendStatus | null>(null);

  useEffect(() => {
    buckets
      .list()
      .then((res) => {
        setBucketList(res.items);
        loadBucketReviewCounts(res.items.map((b) => b.id), buckets.stats).then(setReviewByBucket).catch(() => setReviewByBucket({}));
        if (res.items.length > 0) {
          setSelectedBucket(res.items[0].id);
        }
      })
      .catch((err) => setError(userMessage(err, '버킷 목록을 불러오지 못했습니다.')))
      .finally(() => setLoading(false));

    // 백엔드 상태는 설정 로드와 별개로 읽는다 — 실패해도 화면은 쓸 수 있다.
    settings
      .llmBackend()
      .then(setLlmStatus)
      .catch(() => {
        // 상태 조회 실패는 조용히 둔다.
      });
  }, []);

  // 잡 목록 새로 고침 — 자동 새로 고침과 업로드 뒤 갱신이 공유한다 (지시 40 B).
  const refreshJobs = useCallback(
    (bucketId: string) =>
      ingest
        .bucketStatus(bucketId)
        .then((res) => setJobs(res.items))
        .catch((err) => setError(userMessage(err, '인제스트 상태를 불러오지 못했습니다.'))),
    [],
  );

  useEffect(() => {
    if (!selectedBucket) return;
    refreshJobs(selectedBucket);
  }, [selectedBucket, refreshJobs]);

  const allJobsLoaded = useRef(false);
  useEffect(() => {
    if (bucketList.length === 0 || allJobsLoaded.current) return;
    allJobsLoaded.current = true;
    let cancelled = false;
    Promise.all(bucketList.filter((b) => b.id !== selectedBucket).map(async (b) => [b.id, await ingest.bucketStatus(b.id).then((r) => r.items)] as const)).then((pairs) => {
      if (!cancelled) setAllJobs(Object.fromEntries(pairs));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [bucketList, selectedBucket]);

  // 잡 자동 새로 고침 (지시 40 B) — 진행 중인 잡(queued·running)이 있을 때만
  // 일정 간격으로 다시 읽고, 화면 떠날 때 타이머를 정리한다. 끝난 잡은 조회하지 않는다.
  // 진행 값(퍼센트)은 서버가 주지 않으므로 지어내지 않는다 — 상태 배지가 대신한다.
  useEffect(() => {
    if (!selectedBucket) return;
    const hasActive = jobs.some((j) => j.state === 'queued' || j.state === 'running');
    if (!hasActive) return;
    const timer = setInterval(() => {
      refreshJobs(selectedBucket);
    }, 5000);
    return () => clearInterval(timer);
  }, [selectedBucket, jobs, refreshJobs]);

  async function handleCancel(jobId: string) {
    try {
      await ingest.cancelJob(jobId);
      setJobs((prev) =>
        prev.map((job) =>
          job.id === jobId ? { ...job, state: 'cancelled' } : job,
        ),
      );
    } catch (err) {
      setError(userMessage(err, '잡 취소에 실패했습니다.'));
    }
  }

  /** 미리보기 열기 (지시 39 H2) — 추출 결과를 적재 전에 본다 (R-ING-1). */
  async function handlePreview(jobId: string) {
    setPreviewLoading(jobId);
    setPreviewError(null);
    setPreview(null);
    setExcludedGids([]); // 지시 41 D-33: 미리보기 열 때 체크 초기화 (전부 선택).
    try {
      const res = await ingest.previewJob(jobId);
      setPreview(res);
    } catch (err) {
      if (err instanceof ApiError) {
        // 지시 65 D-51: 호스트 거부·스토어 잠김은 조치 문구를, 그 외는 detail 그대로.
        setPreviewError(userMessage(err, err.problem.detail ?? err.problem.title ?? '미리보기를 불러오지 못했습니다.'));
      } else {
        setPreviewError(userMessage(err, '미리보기를 불러오지 못했습니다.'));
      }
    } finally {
      setPreviewLoading(null);
    }
  }

  /** 지시 41 D-33: 체크 토글 — 제외할 gid를 더하거나 뺀다. */
  function toggleExclude(gid: string) {
    setExcludedGids((prev) =>
      prev.includes(gid) ? prev.filter((g) => g !== gid) : [...prev, gid],
    );
  }

  /**
   * 커밋 (지시 39 H2) — 미리보기를 검수한 뒤 적재한다. 되돌리기 어려운 작업이라
   * 확인 대화를 거친다. 서버는 미리보기 준비 상태가 아니면 409로 막는다.
   * 지시 41 D-33: 선택 적재 — 체크 해제(제외)한 노드는 excludedGids로 보낸다.
   */
  async function handleCommit(jobId: string, excluded?: string[]) {
    const excludedList = excluded ?? [];
    const totalCount = preview?.preview.nodes.length ?? 0;
    const includedCount = totalCount - excludedList.length;
    const confirmMsg =
      excludedList.length > 0
        ? `${includedCount}개 적재, ${excludedList.length}개 제외할까요? 노드가 그래프에 들어가고 AMBIGUOUS 항목은 검수 큐로 갑니다.`
        : '미리보기 결과를 적재할까요? 노드가 그래프에 들어가고 AMBIGUOUS 항목은 검수 큐로 갑니다.';
    const ok = window.confirm(confirmMsg);
    if (!ok) return;
    setCommitting(jobId);
    setPreviewError(null);
    try {
      await ingest.commitJob(jobId, excludedList);
      setPreview(null);
      setExcludedGids([]);
      // 커밋 뒤 잡 목록을 다시 읽는다 (상태가 committed로 바뀐다).
      if (selectedBucket) {
        const jobsRes = await ingest.bucketStatus(selectedBucket);
        setJobs(jobsRes.items);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        // 지시 178: 서버가 사유(detail)를 싣지 않은 store-busy · host-not-allowed 는
        // 한국어 안내로, 그 밖은 서버 detail 을 그대로 보여 준다.
        setPreviewError(
          knownUserMessage(err) ??
            (err.problem.detail ?? err.problem.title ?? '적재에 실패했습니다.'),
        );
      } else {
        setPreviewError(userMessage(err, '적재에 실패했습니다.'));
      }
    } finally {
      setCommitting(null);
    }
  }

  // 지시 15-C: 문서 업로드
  async function handleUpload() {
    if (!selectedBucket || uploadFiles.length === 0) return;
    setUploading(true);
    setUploadError(null);
    setUploadResult(null);
    try {
      const result = await ingest.uploadDocuments(selectedBucket, uploadFiles);
      setUploadResult(result);
      setUploadFiles([]);
      // 업로드 성공 후 잡 목록 새로고침
      const jobsRes = await ingest.bucketStatus(selectedBucket);
      setJobs(jobsRes.items);
    } catch (err) {
      if (err instanceof Error && err.message.includes('413')) {
        setUploadError('업로드 용량이 초과되었습니다.');
      } else if (err instanceof Error && err.message.includes('400')) {
        setUploadError('허용되지 않는 파일 형식입니다. (.md, .markdown, .txt만 허용)');
      } else if (err instanceof Error && err.message.includes('404')) {
        setUploadError('버킷을 찾을 수 없습니다.');
      } else {
        setUploadError(userMessage(err, '업로드에 실패했습니다.'));
      }
    } finally {
      setUploading(false);
    }
  }

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    setDropNotice(null);
    const files = Array.from(e.target.files || []);
    setUploadFiles(files);
    setUploadResult(null);
    setUploadError(null);
  }

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  return (
    <Stack style={{ padding: '8px 16px 16px', gap: '24px' }}>
      <ScreenHeader title="인제스트 / 인덱싱 상태" subtitle="그래프는 파생물 — 언제든 재구축 가능 (P1) · 진행 상태는 워크스페이스 단위" right={<Stack style={{ gap: '4px', alignItems: 'flex-end', marginTop: '8px', /* 지시 361 화면 05 항목 1: 아래 -16px — 단추 위치(106~132)는 그대로 두고 제목 줄 높이만 4차 값으로 되돌린다 (카드 윗변 y=140, 목업 단추와 8px 간격). */ marginBottom: '-16px' }}><BucketSelector items={bucketList} selected={selectedBucket} onChange={setSelectedBucket} /><Stack direction="horizontal" gap={2}><Button label="문서 업로드" style={{ width: '91px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => document.getElementById('doc-upload-section')?.scrollIntoView({ behavior: 'smooth' })} /><Button label="저장소 연결" style={{ width: '91px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => router.push('/repo-ingest')} /></Stack></Stack>} />


      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}



      {(() => {
        const cards = bucketList.map((b) => {
          const list = b.id === selectedBucket ? jobs : (allJobs[b.id] ?? []);
          if (list.length === 0) return null;
          const latest = list.reduce((acc, j) => (j.createdAt > acc.createdAt ? j : acc), list[0]);
          const map: Record<string, { pct: number; color: string; label: string; labelColor: string }> = {
            running: { pct: 50, color: '#2563eb', label: '진행 중', labelColor: '#374151' },
            queued: { pct: 0, color: '#2563eb', label: '대기', labelColor: '#374151' },
            committed: { pct: 100, color: '#10b981', label: '완료', labelColor: '#047857' },
            preview_ready: { pct: 50, color: '#2563eb', label: '미리보기 준비', labelColor: '#374151' },
            failed: { pct: 100, color: '#f59e0b', label: '실패', labelColor: '#b45309' },
          };
          const m = map[latest.state] ?? { pct: 0, color: '#e5e7eb', label: STATE_LABEL[latest.state] ?? latest.state, labelColor: '#374151' };
          return { bucket: b, latest, m };
        }).filter(Boolean) as Array<{ bucket: BucketItem; latest: IngestJob; m: { pct: number; color: string; label: string; labelColor: string } }>;
        if (cards.length === 0) return (<Card width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}><Text style={{ color: '#6b7280', fontSize: '13px' }}>진행 중이거나 끝난 인제스트가 없습니다.</Text></Card>);
        return (
          <Stack style={{ gap: '16px' }}>
            {cards.map(({ bucket, latest, m }) => (
              <Card key={bucket.id} width={988} height={88} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '14px 24px' }}>
                {/* 지시 316: 카드 내부를 가로로 — 왼쪽은 기존 세로 내용, 오른쪽은
                    목업 버킷 행 «재색인» 단추 자리 (SCREEN-05 :61-62 등 세 행 전부). */}
                <Stack direction="horizontal" gap={2} hAlign="between" style={{ alignItems: 'center' }}>
                <Stack gap={1} style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 600 }}>{bucket.name}</Text>
                  <Text style={{ color: '#6b7280', fontSize: '12px' }}>{STATE_LABEL[latest.state] ?? latest.state} · {latest.kind}{latest.sourceRef ? ` · ${latest.sourceRef}` : ''}{reviewByBucket[bucket.id] ? ` · 검수 대기 ${reviewByBucket[bucket.id]}건` : ''}</Text>
                  <Stack direction="horizontal" style={{ gap: '20px', alignItems: 'center' }}>
                    <ProgressBar pct={m.pct} color={m.color} />
                    <Text style={{ color: m.labelColor, fontSize: '12px', fontWeight: 600 }}>{m.label}</Text>
                  </Stack>
                </Stack>
                {/* 지시 316 (다): 목업 버킷 행 «재색인» 단추 (SCREEN-05 :61-62·:72-73·
                    :83-84 — 세 행 전부) — 버킷 단위 재색인 API 가 없어 목업 모양
                    그대로 무동작 단추로 그린다. «일시정지» 단추(:63-64)는 목업 코드
                    버킷 행 전용이라 실제 버킷 행에 붙이지 않음 (보고 ⑤). */}
                <Stack style={{ gap: '6px', marginRight: '52px' }}>
                  <button
                    type="button"
                    data-mock="true"
                    style={{ width: '84px', height: '28px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', cursor: 'pointer', flexShrink: 0 }}
                  >
                    {SCREEN05_MOCK_REINDEX_LABEL}
                  </button>
                  {reviewByBucket[bucket.id] && (<a href="/review" data-testid="ingest-review-pending" style={{ width: '84px', height: '28px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '6px', color: '#1d4ed8', fontSize: '12px', textAlign: 'center', lineHeight: '28px', display: 'block', flexShrink: 0 }}>검수 →</a>)}
                </Stack>
                </Stack>
              </Card>
            ))}
          </Stack>
        );
      })()}

      {/* 지시 316 (다): 목업 «인제스트 로그 (콘솔)» 카드 (SCREEN-05 :86-92) — 로그를
          주는 API 가 없어 검정 카드·제목·로그 줄 5개를 목업 글자·색 그대로 그린다.
          목록 행이 아닌 «본문 아래 추가 구조»라 평시 항상 그린다 (버킷 행 아래,
          문서 업로드 섹션 위 — 목업 순서). */}
      <Card width={988} padding={6} style={{ background: '#111827', border: 'none', borderRadius: '10px', padding: '24px', minHeight: '280px' }}>
        <Stack gap={0}>
          <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '12px', fontWeight: 600, lineHeight: '22px', marginBottom: '8px' }}>{SCREEN05_MOCK_LOG_TITLE}</Text>
          {SCREEN05_MOCK_LOG_LINES.map((line) => (
            <Text key={line.text} data-mock="true" style={{ color: line.color, fontSize: '12px', fontFamily: 'monospace', lineHeight: '22px' }}>{line.text}</Text>
          ))}
        </Stack>
      </Card>

      {/* 지시 145 F: 문서 업로드 + 미리보기 (화면 21) */}
      {selectedBucket && (
        <Stack id="doc-upload-section" gap={3}>
          <Stack direction="horizontal" hAlign="between" gap={3} style={{ width: '988px' }}>
            <Stack gap={1}>
              <Text style={{ color: '#111827', fontSize: '20px', fontWeight: 700 }}>문서 업로드 + 시맨틱 추출 미리보기</Text>
              <Text style={{ color: '#6b7280', fontSize: '13px' }}>문서 버킷 반자동 인제스트 (R-ING) · 추출 결과는 적재 전 미리보기로 검수 가능</Text>
            </Stack>
            {llmStatus && (
              <Text style={{ height: '30px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '6px', color: '#1d4ed8', fontSize: '12px', padding: '0 16px', lineHeight: '30px', minWidth: '240px', textAlign: 'center', boxSizing: 'border-box' }}>
                백엔드: {llmStatus.provider === 'none' ? '사용 안 함' : llmStatus.provider}{llmStatus.model ? ` · 모델 ${llmStatus.model}` : ''} · {llmStatus.configured ? '설정됨' : '미설정'}{llmStatus.reachable ? ' · 연결됨' : ''}
              </Text>
            )}
          </Stack>
          <Stack direction="horizontal" gap={5}>
            <Stack gap={2} style={{ width: '440px' }}>
              <div data-testid="upload-dropzone" data-drag-over={dragOver ? 'true' : 'false'} style={{ width: '440px', height: '120px', background: dragOver ? '#eff6ff' : '#f9fafb', border: dragOver ? '1px dashed #2563eb' : '1px dashed #9ca3af', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }} onClick={() => document.getElementById('doc-upload-files')?.click()} onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={(e) => { e.preventDefault(); setDragOver(false); const { accepted, rejected } = splitUploadFiles(Array.from(e.dataTransfer.files)); if (accepted.length > 0) setUploadFiles(accepted); setDropNotice(rejected.length > 0 ? `허용되지 않는 형식 ${rejected.length}개를 뺐습니다 (.md · .markdown · .txt 만)` : null); }}>
                <Stack gap={1} style={{ textAlign: 'center' }}>
                  <Text style={{ color: '#6b7280', fontSize: '14px' }}>파일을 드래그&드롭 또는 클릭하여 업로드</Text>
                  <Text style={{ color: '#9ca3af', fontSize: '11px' }}>.md · .markdown · .txt — 파일당 10MB, 요청당 20개</Text>
                </Stack>
              </div>
              <input id="doc-upload-files" type="file" multiple accept=".md,.markdown,.txt" aria-label="파일 선택" onChange={handleFileSelect} style={{ position: 'absolute', width: '0', height: '0', opacity: 0 }} />
              {uploadFiles.length > 0 && (<Text color="secondary" size="sm">선택된 파일: {uploadFiles.length}개</Text>)}
              {dropNotice && (<Text role="status" style={{ color: '#b45309', fontSize: '11px' }}>{dropNotice}</Text>)}
              {/* 지시 335 항목 6: «업로드» 단추는 목업에 없는 추가 요소지만 실제 업로드
                  동작의 유일한 진입로라 유지하되, 파일 선택(또는 끌어 놓기) 후에만 보여 준다
                  — 목업은 파일 선택 전 화면에 «업로드 파일 (3)» 제목이 바로 온다. */}
              {uploadFiles.length > 0 && (
                <Button label={uploading ? '업로드 중…' : '업로드'} isDisabled={uploading} style={{ width: '440px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px' }} clickAction={handleUpload} />
              )}
              {uploadError && (<Text color="accent" role="alert">{uploadError}</Text>)}
              {uploadResult && (
                <Stack gap={1}>
                  <Text weight="semibold">업로드 결과</Text>
                  <Text color="secondary" size="sm">잡 {uploadResult.jobs.length}개 생성</Text>
                  {uploadResult.jobs.map((job) => (<Stack key={job.jobId} gap={1}><Text size="sm">{job.name}</Text><Text color="secondary" size="xsm">jobId: {job.jobId}</Text></Stack>))}
                  {uploadResult.skipped.length > 0 && (
                    <Stack gap={1}>
                      <Text weight="semibold" size="sm">건너뛴 파일 ({uploadResult.skipped.length}개)</Text>
                      {uploadResult.skipped.map((item, idx) => (<Text key={idx} color="secondary" size="xsm">{item.name}: {item.reason}</Text>))}
                    </Stack>
                  )}
                </Stack>
              )}
              <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700, marginTop: '16px', marginBottom: '4px' }}>업로드 파일 ({jobs.length})</Text>
              {jobs.length === 0 ? (
                /* 지시 335 항목 7: 파일 목록 0건 — 목업 예시 행 3장(아키텍처-결정서.pdf
                    «추출 완료»·릴리즈-가이드.docx «추출 중 62%»·조직도.png «대기»)을 목 자료로
                    그린다. «이 버킷에 잡이 없습니다.» 빈 상태 글은 쓰지 않는다. */
                <Stack style={{ gap: '10px' }} data-testid="file-mock-list" data-mock="true">
                  {SCREEN21_MOCK_FILE_ROWS.map((row) => (
                    <Card key={row.name} width={440} height={76} padding={6} data-testid="file-mock-row" data-mock="true" style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '8px', padding: '14px 20px', boxSizing: 'border-box' }}>
                      <Stack gap={1}>
                        <Stack direction="horizontal" gap={2} hAlign="between">
                          <Text style={{ color: '#111827', fontSize: '13px', fontWeight: 600 }}>{row.name}</Text>
                          {row.selected && (<Text data-mock="true" style={{ background: '#2563eb', color: '#ffffff', fontSize: '11px', width: '60px', height: '24px', borderRadius: '6px', textAlign: 'center', lineHeight: '24px', flexShrink: 0 }}>선택됨</Text>)}
                        </Stack>
                        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                          <Text style={{ background: row.stateBg, color: row.stateColor, fontSize: '10px', width: row.stateWidth, height: '20px', borderRadius: '10px', textAlign: 'center', lineHeight: '20px', whiteSpace: 'nowrap', flexShrink: 0 }}>{row.state}</Text>
                          {row.desc && (<Text style={{ color: row.name === '조직도.png' ? '#9ca3af' : '#6b7280', fontSize: '11px' }}>{row.desc}</Text>)}
                        </Stack>
                        {row.progress !== undefined && (
                          <Stack style={{ width: '300px', height: '6px', borderRadius: '3px', background: '#e5e7eb' }}>
                            <Stack style={{ width: `${Math.round(row.progress * 100)}%`, height: '6px', borderRadius: '3px', background: '#2563eb' }} />
                          </Stack>
                        )}
                      </Stack>
                    </Card>
                  ))}
                </Stack>
              ) : (
                <Stack style={{ gap: '10px' }}>
                  {jobs.map((job) => (
                    <Card key={job.id} width={440} height={76} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '8px', padding: '14px 20px', boxSizing: 'border-box' }}>
                      <Stack gap={1}>
                        {/* 지시 335 항목 5: 첫 줄 파일 이름 + 오른쪽 «선택됨», 둘째 줄 상태 알약 + 설명. */}
                        <Stack direction="horizontal" gap={2} hAlign="between">
                          <span title={job.sourceRef ?? job.id} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: '1 1 0' }}><Text style={{ color: '#111827', fontSize: '13px', fontWeight: 600 }}>{job.sourceRef ? lastPathSegment(job.sourceRef) : job.id}</Text></span>
                          {preview?.jobId === job.id && (<Text style={{ background: '#2563eb', color: '#ffffff', fontSize: '11px', width: '60px', height: '24px', borderRadius: '6px', textAlign: 'center', lineHeight: '24px', flexShrink: 0 }}>선택됨</Text>)}
                        </Stack>
                        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                          <Text style={{ ...ingestPillStyle(job.state === 'preview_ready' || job.state === 'committed' ? 'auto' : job.state === 'queued' || job.state === 'running' ? 'semi_auto' : 'manual'), height: '20px', fontSize: '10px', borderRadius: '10px', lineHeight: '20px', whiteSpace: 'nowrap', flexShrink: 0 }}>{STATE_LABEL[job.state] ?? job.state}</Text>
                          {preview?.jobId === job.id && (<Text style={{ color: '#6b7280', fontSize: '11px' }}>노드 {preview.preview.nodes.length}</Text>)}
                          {job.state === 'queued' && (<Button label="취소" clickAction={() => handleCancel(job.id)} />)}
                          {job.state === 'preview_ready' && (
                            <Stack direction="horizontal" gap={2}>
                              <Button label={previewLoading === job.id ? '여는 중…' : '미리보기'} isDisabled={previewLoading === job.id} clickAction={() => handlePreview(job.id)} />
                              <Button label={committing === job.id ? '적재 중…' : '적재'} isDisabled={committing === job.id} clickAction={() => handleCommit(job.id)} />
                            </Stack>
                          )}
                        </Stack>
                        {job.errorDetail && (<Text color="accent" size="xsm">{job.errorDetail}</Text>)}
                      </Stack>
                    </Card>
                  ))}
                </Stack>
              )}
              {/* 지시 308 (다): 목업 «시맨틱 추출 실행 (선택 파일)» 단추 (SCREEN-21 :80) —
                  파일 목록 아래 자리, 별도 추출 실행 API 가 없어 목업 모양 그대로 무동작. */}
              <button type="button" data-mock="true" style={{ width: '440px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px', cursor: 'default', marginTop: '16px' }}>{SCREEN21_MOCK_SEMANTIC_RUN_LABEL}</button>
            </Stack>
            <Card width={528} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '15px 24px 24px', minHeight: '478px' }}>
              {preview ? (
                <Stack gap={2}>
                  <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>추출 결과 미리보기 — {jobs.find((j) => j.id === preview.jobId)?.sourceRef ?? preview.jobId}</Text>
                  {/* 지시 308: 목업 문구 «적재 전 검수 — 체크 해제 시 제외됨 · AMBIGUOUS는
                      검수 큐로 (R-SEA-4)» — 뒤 부분은 커밋 시 실제 동작(확인 문구에도 있음)
                      이라 실제 자료 문구로 확장한다. */}
                  <Text style={{ color: '#9ca3af', fontSize: '11px' }}>적재 전 검수 — 체크 해제 시 제외됨 · AMBIGUOUS는 검수 큐로 (R-SEA-4)</Text>
                  <Stack style={{ height: '1px', background: '#e5e7eb' }} />
                  <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>노드 ({preview.preview.nodes.length})</Text>
                  {preview.preview.nodes.map((node, idx) => {
                    const gid = String(node.gid ?? '');
                    const tag = typeof node.confidenceTag === 'string' ? node.confidenceTag : '';
                    const conf = typeof node.confidence === 'number' ? node.confidence : typeof node.confidence === 'string' ? node.confidence : null;
                    const pill = tag === 'EXTRACTED' ? { bg: '#ecfdf5', color: '#047857' } : tag === 'INFERRED' ? { bg: '#fffbeb', color: '#b45309' } : tag === 'AMBIGUOUS' ? { bg: '#fef2f2', color: '#b91c1c' } : null;
                    return (
                      <Stack key={idx} gap={1}>
                        {/* 지시 335 항목 4: 알약·점수는 카드 안쪽 왼쪽 264px·364px 고정 칸 —
                            이름 칸 264px(넘치면 말줄임), 알약 칸 100px. */}
                        <Stack direction="horizontal" gap={1}>
                          <input type="checkbox" checked={!excludedGids.includes(gid)} onChange={() => toggleExclude(gid)} aria-label={String(node.label ?? gid ?? `(노드 ${idx + 1})`)} style={{ width: '14px', height: '14px', flex: '0 0 14px' }} />
                          <Text style={{ color: '#111827', fontSize: '13px', flex: '0 0 238px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{String(node.label ?? node.gid ?? '(이름 없음)')}</Text>
                          <Stack direction="horizontal" gap={1} style={{ flex: '0 0 100px' }}>
                            {pill && (<Text style={{ background: pill.bg, color: pill.color, fontSize: '9px', width: tag === 'AMBIGUOUS' ? '96px' : '84px', height: '20px', borderRadius: '10px', lineHeight: '20px', textAlign: 'center', padding: 0, whiteSpace: 'nowrap' }}>{tag}</Text>)}
                          </Stack>
                          {conf !== null && (<Text style={{ color: '#6b7280', fontSize: '11px' }}>{conf}</Text>)}
                        </Stack>
                        {tag === 'AMBIGUOUS' && (
                          <Text style={{ color: '#9ca3af', fontSize: '10px', paddingLeft: '26px' }}>→ 검수 큐로 이동 (기본 적재 제외)</Text>
                        )}
                      </Stack>
                    );
                  })}
                  {(preview.preview.skippedNodes ?? 0) > 0 && (<Text style={{ color: '#6b7280', fontSize: '11px' }}>제외된 노드 {preview.preview.skippedNodes}개</Text>)}
                  <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>엣지 ({(preview.preview.edges ?? []).length})</Text>
                  <Stack gap={4}>
                    {(preview.preview.edges ?? []).map((edge, idx) => {
                      const labelFor = (gid: string) => String(preview.preview.nodes.find((n) => String(n.gid ?? '') === gid)?.label ?? gid);
                      const tag = typeof edge.confidenceTag === 'string' ? edge.confidenceTag : '';
                      const pill = tag === 'EXTRACTED' ? { bg: '#ecfdf5', color: '#047857' } : tag === 'INFERRED' ? { bg: '#fffbeb', color: '#b45309' } : tag === 'AMBIGUOUS' ? { bg: '#fef2f2', color: '#b91c1c' } : null;
                      // 지시 335 항목 3: 목업은 엣지 행에도 14×14 체크 상자가 있다 — 체크 상태는
                      // 노드 제외(excludedGids)와 같은 축인 엣지 gid 미지원이라 무동작 체크로 그린다.
                      return (
                        <Stack key={idx} direction="horizontal" gap={1}>
                          <input type="checkbox" checked data-mock="true" aria-label={`엣지 ${idx + 1}`} style={{ width: '14px', height: '14px', flex: '0 0 14px' }} />
                          <Text style={{ color: '#111827', fontSize: '13px', flex: '0 0 238px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{labelFor(String(edge.srcGid ?? ''))} —{String(edge.edgeType ?? '')}→ {labelFor(String(edge.dstGid ?? ''))}</Text>
                          <Stack direction="horizontal" gap={1} style={{ flex: '0 0 100px' }}>
                            {pill && (<Text style={{ background: pill.bg, color: pill.color, fontSize: '9px', width: tag === 'AMBIGUOUS' ? '96px' : '84px', height: '20px', borderRadius: '10px', lineHeight: '20px', textAlign: 'center', padding: 0, whiteSpace: 'nowrap' }}>{tag}</Text>)}
                          </Stack>
                          {tag !== 'EXTRACTED' && typeof edge.confidence === 'number' && (<Text style={{ color: '#6b7280', fontSize: '11px' }}>{edge.confidence.toFixed(2)}</Text>)}
                        </Stack>
                      );
                    })}
                  </Stack>
                  {preview.meta?.note && (<Text style={{ color: '#6b7280', fontSize: '11px' }}>{preview.meta.note}</Text>)}
                  <Stack style={{ height: '1px', background: '#e5e7eb' }} />
                  {/* 지시 308 (나): 목업 «적재 대상: 노드 N · 엣지 M · 검수 큐 2» (:119) —
                      엣지 수는 미리보기 응답에 있어 실제 계산으로 붙인다. 검수 큐 수는
                      계산 근거가 없어 붙이지 않음 (보고 ⑤). */}
                  <Text style={{ color: '#6b7280', fontSize: '11px' }}>적재 대상: 노드 {preview.preview.nodes.length - excludedGids.length} · 엣지 {(preview.preview.edges ?? []).length} · 검수 큐 {preview.preview.nodes.filter((n) => n.confidenceTag === 'AMBIGUOUS').length}</Text>
                  {/* 지시 335 항목 2: 단추 순서·크기 — «제외» 150×34 → «전체 적재» 150×34(흰)
                      → «선택 항목 적재» 156×34(파랑), 사이 12px. */}
                  <Stack direction="horizontal" gap={1} style={{ gap: '12px' }}>
                    {/* 지시 308 (다): 목업 «제외» 단추 (SCREEN-21 :121 — 적재 단추 줄 첫
                        자리). 체크 상자로 제외를 이미 하고 있어 별도 «제외» 동작은 없어
                        목업 모양 그대로 무동작 단추로 그린다. */}
                    <button type="button" data-mock="true" style={{ width: '150px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px', cursor: 'default', flex: '0 0 150px' }}>{SCREEN21_MOCK_EXCLUDE_LABEL}</button>
                    <Button label={committing === preview.jobId ? '적재 중…' : '전체 적재'} isDisabled={committing === preview.jobId} style={{ width: '150px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px', flex: '0 0 150px' }} clickAction={() => handleCommit(preview.jobId, [])} />
                    <Button label={committing === preview.jobId ? '적재 중…' : `선택 항목 적재 (${preview.preview.nodes.length - excludedGids.length})`} isDisabled={committing === preview.jobId} style={{ width: '156px', height: '34px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '13px', flex: '0 0 156px' }} clickAction={() => handleCommit(preview.jobId, excludedGids)} />
                  </Stack>
                  {/* 지시 308 (다): 목업 미리보기 하단 각주 (SCREEN-21 :126) — 정적 안내
                      문구라 API 가 없어 목업 글자 그대로 목 자료로 그린다. */}
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '10px', marginTop: '12px' }}>{SCREEN21_MOCK_COMMIT_NOTE}</Text>
                </Stack>
              ) : (
                /* 지시 335 항목 1: 미리보기가 없으면 목업 카드 내용을 목 자료로 그린다 —
                    제목·각주·가로선·노드 예시 행 3개·엣지 예시 행 2개·«… 외 10건»·
                    «적재 대상» 줄·단추 3개(무동작)·하단 각주 (SCREEN-21 :172-580). */
                <Stack gap={2} data-testid="preview-mock" data-mock="true">
                  <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>{SCREEN21_MOCK_PREVIEW_TITLE}</Text>
                  <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN21_MOCK_PREVIEW_NOTE}</Text>
                  <Stack style={{ height: '1px', background: '#e5e7eb' }} />
                  <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>노드 (9)</Text>
                  {SCREEN21_MOCK_PREVIEW_NODES.map((n) => {
                    const pill = n.tag === 'EXTRACTED' ? { bg: '#ecfdf5', color: '#047857' } : n.tag === 'INFERRED' ? { bg: '#fffbeb', color: '#b45309' } : { bg: '#fef2f2', color: '#b91c1c' };
                    return (
                      <Stack key={n.label} gap={1}>
                        <Stack direction="horizontal" gap={1}>
                          <span data-mock="true" style={{ width: '14px', height: '14px', borderRadius: '3px', flex: '0 0 14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#ffffff', fontSize: '11px', lineHeight: 1, marginRight: '8px', background: n.checked ? '#2563eb' : '#ffffff', border: n.checked ? 'none' : '1px solid #9ca3af' }}>{n.checked ? '✓' : ''}</span>
                          <Text style={{ color: n.checked ? '#111827' : '#9ca3af', fontSize: '13px', flex: '0 0 238px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.label}</Text>
                          <Stack direction="horizontal" gap={1} style={{ flex: '0 0 100px' }}>
                            <Text style={{ background: pill.bg, color: pill.color, fontSize: '9px', width: n.tag === 'AMBIGUOUS' ? '96px' : '84px', height: '20px', borderRadius: '10px', lineHeight: '20px', textAlign: 'center', padding: 0, whiteSpace: 'nowrap' }}>{n.tag}</Text>
                          </Stack>
                          <Text style={{ color: n.checked ? '#6b7280' : '#9ca3af', fontSize: '11px' }}>{n.score}</Text>
                        </Stack>
                        {n.tag === 'AMBIGUOUS' && (
                          <Text style={{ color: '#9ca3af', fontSize: '10px', paddingLeft: '26px' }}>→ 검수 큐로 이동 (기본 적재 제외)</Text>
                        )}
                      </Stack>
                    );
                  })}
                  <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, marginTop: '12px' }}>엣지 (14)</Text>
                  {SCREEN21_MOCK_PREVIEW_EDGES.map((e) => {
                    const pill = e.tag === 'EXTRACTED' ? { bg: '#ecfdf5', color: '#047857' } : { bg: '#fffbeb', color: '#b45309' };
                    return (
                      <Stack key={e.label} direction="horizontal" gap={1}>
                        <span data-mock="true" style={{ width: '14px', height: '14px', borderRadius: '3px', flex: '0 0 14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#ffffff', fontSize: '11px', lineHeight: 1, marginRight: '8px', background: '#2563eb' }}>✓</span>
                        <Text style={{ color: '#111827', fontSize: '13px', flex: '0 0 238px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.label}</Text>
                        <Stack direction="horizontal" gap={1} style={{ flex: '0 0 100px' }}>
                          <Text style={{ background: pill.bg, color: pill.color, fontSize: '9px', width: '84px', height: '20px', borderRadius: '10px', lineHeight: '20px', textAlign: 'center', padding: 0, whiteSpace: 'nowrap' }}>{e.tag}</Text>
                        </Stack>
                        {e.score !== null && (<Text style={{ color: '#6b7280', fontSize: '11px' }}>{e.score}</Text>)}
                      </Stack>
                    );
                  })}
                  <Text style={{ color: '#9ca3af', fontSize: '11px', marginTop: '0px' }}>{SCREEN21_MOCK_PREVIEW_MORE}</Text>
                  <Stack style={{ height: '1px', background: '#e5e7eb', marginTop: '8px' }} />
                  <Text style={{ color: '#6b7280', fontSize: '11px', marginTop: '8px' }}>{SCREEN21_MOCK_PREVIEW_TARGET}</Text>
                  <Stack direction="horizontal" gap={1} style={{ gap: '12px', marginTop: '8px' }}>
                    <button type="button" data-mock="true" style={{ width: '150px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px', cursor: 'default', flex: '0 0 150px' }}>{SCREEN21_MOCK_EXCLUDE_LABEL}</button>
                    <button type="button" data-mock="true" style={{ width: '150px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px', cursor: 'default', flex: '0 0 150px' }}>전체 적재</button>
                    <button type="button" data-mock="true" style={{ width: '156px', height: '34px', background: '#2563eb', border: 'none', borderRadius: '6px', color: '#ffffff', fontSize: '13px', cursor: 'default', flex: '0 0 156px' }}>선택 항목 적재</button>
                  </Stack>
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '10px', marginTop: '12px' }}>{SCREEN21_MOCK_COMMIT_NOTE}</Text>
                </Stack>
              )}
              {previewError && (<Text color="accent" size="xsm" role="alert">{previewError}</Text>)}
            </Card>
          </Stack>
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