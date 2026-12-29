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
import { ScreenHeader, NoticeBox } from '@/src/components/bucket-screen';
import { Card } from '@astryxdesign/core/Card';
import { confidencePillStyle } from '@/src/lib/confidence-pill';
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
  const [bucketMap, setBucketMap] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [saving, setSaving] = useState(false);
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
      <ScreenHeader title="검수 큐" subtitle="신뢰도 게이트 (R-SEA-4) · AMBIGUOUS/INFERRED 노드는 승인 후 기본 그래프에 포함" right={stats && stats.overThreshold ? <Badge label={`임계 초과 (${stats.pending}/${stats.threshold})`} /> : undefined} />
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      <Stack direction="horizontal" hAlign="between">
        <Text style={{ background: '#111827', color: '#ffffff', fontSize: '12px', height: '28px', borderRadius: '14px', padding: '0 16px', lineHeight: '28px' }}>전체 {items.length}</Text>
        <Text style={{ color: '#9ca3af', fontSize: '11px' }}>검수 대기 {items.length}건</Text>
      </Stack>
      {items.length === 0 ? (
        <Card width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
          <Text style={{ color: '#6b7280', fontSize: '13px' }}>대기 중인 검수 항목이 없습니다.</Text>
        </Card>
      ) : (
        <Stack gap={2}>
          <Stack direction="horizontal" style={{ width: '988px', height: '36px', background: '#f3f4f6', borderRadius: '6px', padding: '0 24px' }}>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, width: '364px', lineHeight: '36px' }}>노드 / 관계</Text>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, width: '120px', lineHeight: '36px' }}>신뢰도</Text>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, width: '320px', lineHeight: '36px' }}>출처</Text>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, lineHeight: '36px' }}>작업</Text>
          </Stack>
          {items.map((item) => (
            <Card key={item.id} width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '72px', padding: '0 24px' }}>
              <Stack direction="horizontal" gap={2} style={{ minHeight: '72px', alignItems: 'flex-start' }}>
                <Stack gap={1} style={{ width: '340px' }}>
                  <Link aria-label={item.targetGid} onClick={() => router.push(nodePath(item.targetGid, 'context'))}>
                    <Text aria-label={item.targetGid} style={{ color: '#111827', fontSize: '13px', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.targetGid}</Text>
                  </Link>
                  <Text style={{ color: '#6b7280', fontSize: '11px' }}>종류: {item.targetKind} · 제출 {formatDateTime(item.createdAt)}</Text>
                </Stack>
                <Stack gap={1} style={{ width: '120px' }}>
                  <Text style={confidencePillStyle(item.promotedTag)}>{item.promotedTag}</Text>
                  <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{item.confidenceAtSubmit != null ? `score ${item.confidenceAtSubmit.toFixed(2)}` : 'score —'}</Text>
                </Stack>
                <Stack gap={1} style={{ width: '320px' }}>
                  <Text style={{ color: '#374151', fontSize: '12px' }}>{bucketMap[item.bucketId] ?? item.bucketId}</Text>
                </Stack>
                <Stack direction="horizontal" gap={2}>
                  <Button label="승인" style={{ width: '64px', height: '26px', background: '#10b981', borderRadius: '6px', color: '#ffffff', fontSize: '12px' }} clickAction={() => handleApprove(item.targetGid)} />
                  <Button label="거부" style={{ width: '64px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => handleReject(item.targetGid)} />
                  <Button label="고쳐서 승인" style={{ height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => openEdit(item)} />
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
        </Stack>
      )}
      <NoticeBox tone="yellow" title="검수 정책" body="AMBIGUOUS는 기본 검색·기본 그래프에서 제외됩니다. 승인 시 EXTRACTED로 승격되고, 거부 시 검수 큐에서 제거됩니다(원본 데이터는 보존)." />
    </Stack>
  );
}
