'use client';

/**
 * 검수 큐 화면 (화면 06) — 미처리 검수 항목 목록 + 승인/거부.
 * 규격: 목업 SCREEN-06-REVIEW-QUEUE, API 명세 §4.6.
 * 임계 초과 시 배지 (R-NAV-5, R-NTF-1).
 * 지시 39 H1: '고쳐서 승인' 편집 양식 추가 — 목업에 편집 칸이 없어 항목 행의
 * 승인·거부 옆에 최소한으로 단다. 요청 필드는 명세에 있는 세 개뿐이다
 * (confidenceTag·confidence·note — 서버 reviewhandler.editRequest 실측).
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Badge,
  Button,
  Link,
  Stack,
  Text,
  TextInput,
} from '@astryxdesign/core';
import { review, buckets, ReviewItem, ReviewStats, ApiError } from '@/src/lib/api';
import { notifyShellRefresh } from '@/src/lib/shell-state';
import { ScreenHeader, NoticeBox, TableHeaderBand, colStyle } from '@/src/components/bucket-screen';
import { Card } from '@astryxdesign/core/Card';
import { confidencePillStyle } from '@/src/lib/confidence-pill';
import { formatDateTime } from '@/src/lib/datetime';
import { knownUserMessage, userMessage } from '@/src/lib/user-message';
import { nodePath } from '@/src/lib/gid';
import { MockNote } from '@/src/components/mock-note';
import { SCREEN06_MOCK_APPROVAL_RATE, SCREEN06_MOCK_STORE_NAME, SCREEN06_MOCK_BULK_APPROVE } from '@/src/lib/mock/screen-06';

/** 편집 대상 항목 — 한 번에 하나만 연다. */
interface EditDraft {
  gid: string;
  confidenceTag: string;
  confidence: string;
  note: string;
}

/** 신뢰도 표기 후보 — 서버가 받는 세 값 (검증 규칙 실측). */
const TAG_CHOICES = ['EXTRACTED', 'INFERRED', 'AMBIGUOUS'] as const;

export default function ReviewQueuePage() {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [stats, setStats] = useState<ReviewStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bucketMap, setBucketMap] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [saving, setSaving] = useState(false);
  // 지시 437: 판정 중 상태 — 응답이 올 때까지 그 행의 승인·거부 단추를 비활성
  // 으로 둔다 (중복 요청 방지). gid 하나만 판정 중일 수 있다.
  const [judgingGid, setJudgingGid] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    async function load() {
      try {
        const [listRes, statsRes, bucketRes] = await Promise.all([
          review.list(),
          review.stats(),
          buckets.list().catch(() => ({ items: [] as Array<{ id: string; name: string }> })),
        ]);
        setBucketMap(Object.fromEntries((bucketRes.items ?? []).map((b) => [b.id, b.name])));
        setItems(listRes.items);
        setStats(statsRes);
      } catch (err) {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '검수 큐를 불러오지 못했습니다.'));
        }
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [router]);

  async function handleApprove(gid: string) {
    if (judgingGid) return;
    setJudgingGid(gid);
    try {
      await review.approve(gid);
      setItems((prev) => prev.filter((item) => item.targetGid !== gid));
      setStats((prev) =>
        prev ? { ...prev, pending: Math.max(0, prev.pending - 1), overThreshold: Math.max(0, prev.pending - 1) > prev.threshold } : prev,
      );
      // 지시 437: 성공 뒤 셸 갱신 — 사이드바 «검수 큐» 배지가 다시 조회된다.
      notifyShellRefresh();
    } catch (err) {
      setError(userMessage(err, '승인에 실패했습니다.'));
    } finally {
      setJudgingGid(null);
    }
  }

  async function handleReject(gid: string) {
    const ok = window.confirm('이 항목을 거부할까요? 거부하면 그래프에 포함되지 않습니다.');
    if (!ok) return;
    if (judgingGid) return;
    setJudgingGid(gid);
    try {
      await review.reject(gid);
      setItems((prev) => prev.filter((item) => item.targetGid !== gid));
      setStats((prev) =>
        prev ? { ...prev, pending: Math.max(0, prev.pending - 1), overThreshold: Math.max(0, prev.pending - 1) > prev.threshold } : prev,
      );
      // 지시 437: 성공 뒤 셸 갱신 — 사이드바 «검수 큐» 배지가 다시 조회된다.
      notifyShellRefresh();
    } catch (err) {
      setError(userMessage(err, '거부에 실패했습니다.'));
    } finally {
      setJudgingGid(null);
    }
  }

  /** 편집 양식 열기 — 제출 시 신뢰도를 초기값으로 채운다 (지어내지 않음). */
  function openEdit(item: ReviewItem) {
    setError(null);
    setDraft({
      gid: item.targetGid,
      confidenceTag: item.promotedTag || 'EXTRACTED',
      confidence:
        item.confidenceAtSubmit != null ? String(item.confidenceAtSubmit) : '',
      note: '',
    });
  }

  /** 고쳐서 승인 (지시 39 H1). 서버 에러를 problemDetail 로 그대로 알린다. */
  async function submitEdit() {
    if (!draft) return;
    const confidence = Number(draft.confidence);
    if (draft.confidence === '' || Number.isNaN(confidence) || confidence < 0 || confidence > 1) {
      setError('신뢰도는 0~1 사이 숫자여야 합니다.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = {
        confidenceTag: draft.confidenceTag,
        confidence,
        ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
      };
      await review.edit(draft.gid, body);
      setItems((prev) => prev.filter((item) => item.targetGid !== draft.gid));
      setStats((prev) =>
        prev ? { ...prev, pending: Math.max(0, prev.pending - 1), overThreshold: Math.max(0, prev.pending - 1) > prev.threshold } : prev,
      );
      setDraft(null);
    } catch (err) {
      // 서버가 알려준 사유를 그대로 쓴다 — 502는 그래프 반영 실패, 409는 이미 판정됨.
      if (err instanceof ApiError) {
        // 지시 178: 서버가 사유(detail)를 싣지 않은 store-busy · host-not-allowed 는
        // 한국어 안내로, 그 밖은 서버 detail 을 그대로 보여 준다.
        setError(
          knownUserMessage(err) ??
            (err.problem.detail ?? err.problem.title ?? '수정 승인에 실패했습니다.'),
        );
      } else {
        setError(userMessage(err, '수정 승인에 실패했습니다.'));
      }
    } finally {
      setSaving(false);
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
      <ScreenHeader title="검수 큐" subtitle="신뢰도 게이트 (R-SEA-4) · AMBIGUOUS/INFERRED 노드는 승인 후 기본 그래프에 포함" right={stats && stats.overThreshold ? <Badge label={`임계 초과 (${stats.pending}/${stats.threshold})`} /> : undefined} />
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      {/* 지시 309: 목업 필터 칩 줄 (SCREEN-06 :51-57) — «전체» 칩은 기존 그대로,
          «AMBIGUOUS»·«INFERRED» 칩은 실제 카운트(promotedTag)로 붙인다 (지시 309 (나)).
          오른쪽 «승인률 91%»는 주는 API 가 없어 목업 글자 그대로 목 자료다 (지시 309 (다)).
          지시 334 5: 칩 폭은 목업대로 고정(80·120·110)·가운데 글자·간격 10px. */}
      <Stack direction="horizontal" hAlign="between" style={{ alignItems: 'center' }}>
        <Stack direction="horizontal" style={{ gap: '10px', alignItems: 'center' }}>
          <Text style={{ background: '#111827', color: '#ffffff', fontSize: '12px', minWidth: '80px', height: '28px', borderRadius: '14px', padding: '0 16px', lineHeight: '28px', textAlign: 'center' }}>전체 {items.length}</Text>
          <Text data-testid="chip-ambiguous" style={{ background: '#ffffff', border: '1px solid #d1d5db', color: '#b91c1c', fontSize: '12px', minWidth: '120px', height: '28px', borderRadius: '14px', padding: '0 16px', lineHeight: '26px', textAlign: 'center' }}>AMBIGUOUS {items.filter((item) => item.promotedTag === 'AMBIGUOUS').length}</Text>
          <Text data-testid="chip-inferred" style={{ background: '#ffffff', border: '1px solid #d1d5db', color: '#b45309', fontSize: '12px', minWidth: '110px', height: '28px', borderRadius: '14px', padding: '0 16px', lineHeight: '26px', textAlign: 'center' }}>INFERRED {items.filter((item) => item.promotedTag === 'INFERRED').length}</Text>
        </Stack>
        <Stack direction="horizontal" gap={1} style={{ alignItems: 'baseline' }}>
          <Text style={{ color: '#9ca3af', fontSize: '11px' }}>검수 대기 {items.length}건</Text>
          <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>· {SCREEN06_MOCK_APPROVAL_RATE}</Text>
        </Stack>
      </Stack>
      {items.length === 0 ? (
        <Card width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
          <Text style={{ color: '#6b7280', fontSize: '13px' }}>대기 중인 검수 항목이 없습니다.</Text>
        </Card>
      ) : (
        <Stack gap={2}>
          {/* 지시 334 1: 칸 시작은 목업대로 (노드 276 · 신뢰도 640 · 출처 760 · 작업
              1080). 목업은 작업 칸 136 이지만 «고쳐서 승인» 단추(지시 39 H1 — 실제
              기능, 그대로 둠)가 들어가므로 COMPARE 2번의 대안대로 출처 230 · 작업
              226 으로 둔다 (64+8+64+8+약 81 = 225 ≤ 226). 지시 334 1: 행 칸 간격은
              0 — 칸 폭에 여백을 포함시킨다. */}
          <TableHeaderBand cols={[{ label: '노드 / 관계', width: 364 }, { label: '신뢰도', width: 120 }, { label: '출처', width: 230 }, { label: '작업', width: 226 }]} />
          {items.map((item) => (
            <Card key={item.id} width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '72px', padding: '16px 24px' }}>
              <Stack direction="horizontal" gap={0} style={{ alignItems: 'flex-start' }}>
                <Stack data-testid="review-col-target" gap={1} style={{ ...colStyle(364), paddingRight: '16px' }}>
                  <Link aria-label={item.targetGid} onClick={() => router.push(nodePath(item.targetGid, 'context'))}>
                    <Text data-ellipsis aria-label={item.targetGid} style={{ color: '#111827', fontSize: '13px', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.targetGid}</Text>
                  </Link>
                  <Text style={{ color: '#6b7280', fontSize: '11px' }}>종류: {item.targetKind} · 제출 {formatDateTime(item.createdAt)}</Text>
                </Stack>
                <Stack data-testid="review-col-confidence" gap={1} style={colStyle(120)}>
                  <Text style={{ ...confidencePillStyle(item.promotedTag), alignSelf: 'flex-start', minWidth: '86px', textAlign: 'center' }}>{item.promotedTag}</Text>
                  <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{item.confidenceAtSubmit != null ? `score ${item.confidenceAtSubmit.toFixed(2)}` : 'score —'}</Text>
                </Stack>
                <Stack data-testid="review-col-source" gap={1} style={colStyle(230)}>
                  <Text style={{ color: '#374151', fontSize: '12px' }}>{bucketMap[item.bucketId] ?? item.bucketId}</Text>
                  {/* 지시 334 3: 목업 둘째 줄 «스토어 이름» (SCREEN-06 :74 «knowledge.rl»)
                      — 검수 큐 응답에 스토어 이름 칸이 없어 목 자료로 그린다. */}
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN06_MOCK_STORE_NAME}</Text>
                </Stack>
                <Stack data-testid="review-col-actions" direction="horizontal" gap={2} style={{ flex: '0 0 auto', overflow: 'visible', minWidth: 0 }}>
                  {/* 지시 437: 판정 중에는 이 행의 승인·거부 단추를 비활성으로 둔다. */}
                  <Button label="승인" style={{ minWidth: '64px', padding: '0 12px',  height: '26px', background: '#10b981', borderRadius: '6px', color: '#ffffff', fontSize: '12px' }} isDisabled={judgingGid === item.targetGid} clickAction={() => handleApprove(item.targetGid)} />
                  <Button label="거부" style={{ minWidth: '64px', padding: '0 12px',  height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} isDisabled={judgingGid === item.targetGid} clickAction={() => handleReject(item.targetGid)} />
                  <Button label="고쳐서 승인" style={{ minWidth: '64px', padding: '0 12px',  height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => openEdit(item)} />
                </Stack>
              </Stack>
              {draft?.gid === item.targetGid && (
                <Stack gap={2} style={{ padding: 'var(--spacing-2)' }}>
                  <Text weight="semibold">신뢰도·유형 수정 후 승인</Text>
                  <TextInput label="신뢰도 표기" value={draft.confidenceTag} onChange={(value) => setDraft({ ...draft, confidenceTag: value })} />
                  <TextInput label="신뢰도 (0~1)" value={draft.confidence} onChange={(value) => setDraft({ ...draft, confidence: value })} />
                  <TextInput label="메모 (선택)" value={draft.note} onChange={(value) => setDraft({ ...draft, note: value })} />
                  <Text color="secondary" size="xsm">표기 후보: {TAG_CHOICES.join(' · ')}</Text>
                  <Stack direction="horizontal" gap={2}>
                    <Button label={saving ? '저장 중…' : '수정 승인'} isDisabled={saving} clickAction={submitEdit} />
                    <Button label="취소" clickAction={() => setDraft(null)} />
                  </Stack>
                </Stack>
              )}
            </Card>
          ))}
          {/* 지시 334 4 → 지시 382 화면 06: 목업 마지막 행(SCREEN-06 :104-113)대로
              카드 행(폭 988 · 높이 72)으로 — 왼쪽에 «… 외 N건»(N 은 실제 남은
              건수, 0 이어도 목업 글 형식 그대로 실제 값)과 «검수 큐는 신뢰도 순
              정렬 · 일괄 승인 지원» 두 줄, 작업 칸에 «일괄 승인» 단추(목업 x=1080
              · 폭 112 · 파랑 #2563eb). 일괄 승인 API 가 없어(명세 §4.6 에 없음)
              눌러도 아무 일도 하지 않는 무동작 목 단추로 그대로 둔다. */}
          <Card width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '72px', padding: '16px 24px' }}>
            <Stack direction="horizontal" gap={0} style={{ alignItems: 'flex-start' }}>
              <Stack data-testid="review-bulk-target" gap={1} style={{ ...colStyle(364), paddingRight: '16px' }}>
                {/* 지시 382 화면 06: «외 N건»의 N 은 표시 행 밖 남은 건수다. 실제
                    화면은 검수 큐의 모든 항목을 행으로 그리므로 남은 건수는 0 —
                    지시문대로 0이어도 줄을 숨기지 않고 실제 값(0)으로, 목업 글
                    형식 «… 외 N건 (스크롤)»을 유지한다.
                    지시 424: «검수 큐는 신뢰도 순 정렬…» 줄부터가 목 상수 묶음이라
                    머리글 줄에 «예시» 표시를 붙인다. */}
                <Stack direction="horizontal" gap={1} style={{ alignItems: 'center' }}>
                  <Text style={{ color: '#111827', fontSize: '13px', fontWeight: 600 }}>… 외 0건 (스크롤)</Text>
                  <MockNote />
                </Stack>
                <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>검수 큐는 신뢰도 순 정렬 · 일괄 승인 지원</Text>
              </Stack>
              <Stack data-testid="review-bulk-confidence" gap={1} style={colStyle(120)}>
                <Text style={{ ...confidencePillStyle('INFERRED'), alignSelf: 'flex-start', minWidth: '86px', textAlign: 'center' }}>INFERRED</Text>
                <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>score 0.65~0.95</Text>
              </Stack>
              <Stack data-testid="review-bulk-source" gap={1} style={colStyle(230)}>
                <Text data-mock="true" style={{ color: '#374151', fontSize: '12px' }}>혼합</Text>
                <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>전 버킷</Text>
              </Stack>
              <Stack data-testid="review-bulk-actions" direction="horizontal" gap={2} style={{ flex: '0 0 auto', overflow: 'visible', minWidth: 0 }}>
                {/* 지시 425 (다): 목 카드 묶음 안 단추 — 비활성 + title «예시 화면의
                    단추입니다». 자리·크기·색 유지. */}
                <button type="button" disabled aria-disabled="true" title="예시 화면의 단추입니다" data-mock="true" style={{ width: '112px', height: '26px', background: '#2563eb', color: '#ffffff', fontSize: '12px', borderRadius: '6px', border: 'none', cursor: 'default' }}>{SCREEN06_MOCK_BULK_APPROVE}</button>
              </Stack>
            </Stack>
          </Card>
        </Stack>
      )}
      <NoticeBox tone="yellow" title="검수 정책" body="AMBIGUOUS는 기본 검색·기본 그래프에서 제외됩니다. 승인 시 EXTRACTED로 승격되고, 거부 시 검수 큐에서 제거됩니다(원본 데이터는 보존)." />
    </Stack>
  );
}
