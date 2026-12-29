'use client';

/**
 * 알림 화면 (화면 16) — 알림 목록 + 읽음 처리.
 * 규격: 목업 SCREEN-16-NOTIFICATIONS, API 명세 §4.9 GET /notifications.
 * 내비 배지: 미읽음 수 표시 (R-NAV-5).
 * 지시 39 H5: 재구축(R-NTF-3)·보관 기간 경과분 정리(R-NTF-4) 추가.
 * 목업 16에 두 칸이 없어 알림 화면 상단 작업 영역에 최소한으로 단다.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text } from '@astryxdesign/core';
import {
  notifications,
  NotificationItem,
  NotificationRebuildResult,
  ApiError,
} from '@/src/lib/api';
import Link from 'next/link';
import { formatDateTime } from '@/src/lib/datetime';
import { userMessage } from '@/src/lib/user-message';

/**
 * 알림의 targetScreen 값 → 웹 경로 표 (지시 154 다).
 *
 * 근거는 서버와 명세에 적힌 값 목록이다 — 표에 없는 값은 링크를 그리지 않는다
 * (추측한 경로로 보내지 않는다). 명세 예문의 'review-queue' 같은 표기처럼
 * 서버가 쓰지 않는 값이 들어와도 그대로 두어 링크 없이 보여 준다.
 *
 * 값 근거:
 * - 명세 §4.9 발행 이벤트 표 (API-SPEC 909~915행) — /review·/ingest·/backups
 * - 서버 ntfevent.go — 같은 세 값에 더해 /settings(78·91·103행)·/buckets(116행)
 */
const TARGET_SCREENS: Record<string, string> = {
  '/ingest': '인제스트',
  '/review': '검수 큐',
  '/backups': '백업',
  '/settings': '설정',
  '/buckets': '버킷',
};

export default function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 재구축·정리 결과 (지시 39 H5) — 서버가 준 수만 표시한다.
  const [rebuildResult, setRebuildResult] = useState<NotificationRebuildResult | null>(null);
  const [purgedCount, setPurgedCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  useEffect(() => {
    // 목록 + 미읽음 수 동시 로드 (R-NAV-5)
    Promise.all([notifications.list(), notifications.unreadCount()])
      .then(([listRes, countRes]) => {
        setItems(listRes.items);
        setUnreadCount(countRes.count);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '알림을 불러오지 못했습니다.'));
        }
      })
      .finally(() => setLoading(false));
  }, [router]);

  async function handleMarkRead(id: string) {
    try {
      await notifications.markRead(id);
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, read: true } : item)),
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch {
      // 읽음 처리 실패는 조용히 무시 (재시도 가능)
    }
  }

  async function handleMarkAllRead() {
    try {
      await notifications.markAllRead();
      setItems((prev) => prev.map((item) => ({ ...item, read: true })));
      setUnreadCount(0);
    } catch {
      // 전체 읽음 실패는 조용히 무시
    }
  }

  /**
   * 알림 재구축 (지시 39 H5 — R-NTF-3, 지시 31 D-20).
   * 멱등 작업(이미 있는 이벤트 키는 건너뜀)이고 파생물이라 확인 없이 실행해도
   * 되돌릴 수 있다. 그래도 원천을 훑는 작업이라 확인 후 실행하고 결과를 표시한다.
   */
  async function handleRebuild() {
    if (!window.confirm('알림을 재구축할까요? 이미 있는 알림은 건너뜁니다.')) return;
    setBusy(true);
    setError(null);
    setPurgedCount(null);
    try {
      const res = await notifications.rebuild();
      setRebuildResult(res);
      // 재구축 뒤 목록을 다시 읽는다 (새로 생긴 알림이 있을 수 있다).
      const [listRes, countRes] = await Promise.all([
        notifications.list(),
        notifications.unreadCount(),
      ]);
      setItems(listRes.items);
      setUnreadCount(countRes.count);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.problem.detail ?? err.problem.title ?? '재구축에 실패했습니다.');
      } else {
        setError(userMessage(err, '재구축에 실패했습니다.'));
      }
    } finally {
      setBusy(false);
    }
  }

  /**
   * 보관 기간 경과분 정리 (지시 39 H5 — R-NTF-4).
   * 서버는 expires_at이 지나간 행만 지운다(ntfstore.PurgeExpired 실측) —
   * 전체 삭제가 아니므로 그 사실을 확인 문구에 적는다. 그래도 지우는 작업이라
   * 확인 대화를 거친다.
   */
  async function handlePurge() {
    if (
      !window.confirm(
        '보관 기간이 지난 알림만 정리합니다. 진행할까요? (기간 내 알림은 남습니다)',
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setRebuildResult(null);
    try {
      const res = await notifications.purge();
      setPurgedCount(res.purged);
      const [listRes, countRes] = await Promise.all([
        notifications.list(),
        notifications.unreadCount(),
      ]);
      setItems(listRes.items);
      setUnreadCount(countRes.count);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.problem.detail ?? err.problem.title ?? '정리에 실패했습니다.');
      } else {
        setError(userMessage(err, '정리에 실패했습니다.'));
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  if (error) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="accent" role="alert">
          {error}
        </Text>
      </Stack>
    );
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Stack direction="horizontal" gap={3} hAlign="end">
        <Heading level={1}>알림</Heading>
        {unreadCount > 0 && <Badge label={`미읽음 ${unreadCount}`} />}
      </Stack>

      {unreadCount > 0 && (
        <Button
          label="전체 읽음"
          clickAction={handleMarkAllRead}
        />
      )}

      {/* 재구축·정리 (지시 39 H5) — 알림은 파생물이라 재구축할 수 있다 (R-NTF-3). */}
      <Stack direction="horizontal" gap={2}>
        <Button
          label={busy ? '처리 중…' : '재구축'}
          isDisabled={busy}
          clickAction={handleRebuild}
        />
        <Button
          label={busy ? '처리 중…' : '경과분 정리'}
          isDisabled={busy}
          clickAction={handlePurge}
        />
      </Stack>

      {rebuildResult && (
        <Text color="secondary" size="xsm">
          재구축 완료 — 원천 {rebuildResult.scanned}건 스캔 · 새로 생성{' '}
          {rebuildResult.created}건 · 건너뜀 {rebuildResult.skipped}건
        </Text>
      )}
      {purgedCount != null && (
        <Text color="secondary" size="xsm">
          경과분 {purgedCount}건 정리
        </Text>
      )}

      {items.length === 0 ? (
        <Text color="secondary">알림이 없습니다.</Text>
      ) : (
        <Stack gap={3}>
          {items.map((item) => (
            <Stack
              key={item.id}
              gap={2}
              style={{
                padding: 'var(--spacing-3)',
                borderLeft: item.read
                  ? 'var(--border-width) solid var(--color-border)'
                  : 'var(--border-width) solid var(--color-accent)',
                opacity: item.read ? 0.6 : 1,
              }}
            >
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Text weight="semibold">{item.title}</Text>
                {item.severity === 'action-required' && (
                  <Badge label="조치 필요" />
                )}
                {!item.read && (
                  <Button
                    label="읽음"
                    clickAction={() => handleMarkRead(item.id)}
                  />
                )}
              </Stack>
              {item.body && <Text color="secondary">{item.body}</Text>}
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Text color="secondary" size="xsm">
                  {formatDateTime(item.createdAt)}
                </Text>
                {/* 지시 154 다: 만료 시각 — 값이 있을 때만 작은 글자로. */}
                {item.expiresAt && (
                  <Text color="secondary" size="xsm">
                    만료: {formatDateTime(item.expiresAt)}
                  </Text>
                )}
                {/* 지시 154 다: 표에 있는 값만 링크를 그린다 — targetParams 는
                    경로에 싣는 규칙이 명세에 없어 싣지 않는다. */}
                {item.targetScreen && TARGET_SCREENS[item.targetScreen] && (
                  <Link href={item.targetScreen}>
                    {TARGET_SCREENS[item.targetScreen]}로 이동
                  </Link>
                )}
                {item.targetScreen && !TARGET_SCREENS[item.targetScreen] && (
                  <Text color="secondary" size="xsm">{item.targetScreen}</Text>
                )}
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}
    </Stack>
  );
}