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
  Heading,
  Link,
  Stack,
  Text,
  TextInput,
} from '@astryxdesign/core';
import { review, ReviewItem, ReviewStats, ApiError } from '@/src/lib/api';
import { formatDateTime } from '@/src/lib/datetime';
import { userMessage } from '@/src/lib/user-message';
import { nodePath } from '@/src/lib/gid';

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
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const router = useRouter();

  useEffect(() => {
    async function load() {
      try {
        const [listRes, statsRes] = await Promise.all([
          review.list(),
          review.stats(),
        ]);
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
    try {
      await review.approve(gid);
      setItems((prev) => prev.filter((item) => item.targetGid !== gid));
      setStats((prev) =>
        prev ? { ...prev, pending: Math.max(0, prev.pending - 1), overThreshold: Math.max(0, prev.pending - 1) > prev.threshold } : prev,
      );
    } catch (err) {
      setError(userMessage(err, '승인에 실패했습니다.'));
    }
  }

  async function handleReject(gid: string) {
    try {
      await review.reject(gid);
      setItems((prev) => prev.filter((item) => item.targetGid !== gid));
      setStats((prev) =>
        prev ? { ...prev, pending: Math.max(0, prev.pending - 1), overThreshold: Math.max(0, prev.pending - 1) > prev.threshold } : prev,
      );
    } catch (err) {
      setError(userMessage(err, '거부에 실패했습니다.'));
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
        setError(err.problem.detail ?? err.problem.title ?? '수정 승인에 실패했습니다.');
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
      <Stack direction="horizontal" gap={3} hAlign="end">
        <Heading level={1}>검수 큐</Heading>
        {stats && stats.overThreshold && (
          <Badge label={`임계 초과 (${stats.pending}/${stats.threshold})`} />
        )}
      </Stack>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {stats && !stats.overThreshold && (
        <Text color="secondary">
          대기 {stats.pending}건 (임계 {stats.threshold}건)
        </Text>
      )}

      {items.length === 0 ? (
        <Text color="secondary">대기 중인 검수 항목이 없습니다.</Text>
      ) : (
        <Stack gap={3}>
          {items.map((item) => (
            <Stack key={item.id} gap={2}>
              <Link onClick={() => router.push(nodePath(item.targetGid, 'context'))}>
                {item.targetGid}
              </Link>
              <Stack direction="horizontal" gap={2}>
                <Badge label={item.targetKind} />
                <Badge
                  label={
                    item.confidenceAtSubmit != null
                      ? `신뢰도 ${item.confidenceAtSubmit.toFixed(2)}`
                      : '신뢰도 없음'
                  }
                />
                <Badge label={`승격 대상: ${item.promotedTag}`} />
              </Stack>
              <Text color="secondary" size="xsm">
                제출: {formatDateTime(item.createdAt)}
              </Text>
              <Stack direction="horizontal" gap={2}>
                <Button
                  label="승인"
                  clickAction={() => handleApprove(item.targetGid)}
                />
                <Button
                  label="거부"
                  clickAction={() => handleReject(item.targetGid)}
                />
                {/* 고쳐서 승인 (지시 39 H1) — 편집 양식은 아래에 하나만 연다. */}
                <Button
                  label="고쳐서 승인"
                  clickAction={() => openEdit(item)}
                />
              </Stack>

              {draft?.gid === item.targetGid && (
                <Stack gap={2} style={{ padding: 'var(--spacing-2)' }}>
                  <Text weight="semibold">신뢰도·유형 수정 후 승인</Text>
                  <TextInput
                    label="신뢰도 표기"
                    value={draft.confidenceTag}
                    onChange={(value) =>
                      setDraft({ ...draft, confidenceTag: value })
                    }
                  />
                  <TextInput
                    label="신뢰도 (0~1)"
                    value={draft.confidence}
                    onChange={(value) =>
                      setDraft({ ...draft, confidence: value })
                    }
                  />
                  <TextInput
                    label="메모 (선택)"
                    value={draft.note}
                    onChange={(value) => setDraft({ ...draft, note: value })}
                  />
                  <Text color="secondary" size="xsm">
                    표기 후보: {TAG_CHOICES.join(' · ')}
                  </Text>
                  <Stack direction="horizontal" gap={2}>
                    <Button
                      label={saving ? '저장 중…' : '수정 승인'}
                      isDisabled={saving}
                      clickAction={submitEdit}
                    />
                    <Button label="취소" clickAction={() => setDraft(null)} />
                  </Stack>
                </Stack>
              )}
            </Stack>
          ))}
        </Stack>
      )}
    </Stack>
  );
}