'use client';

/**
 * 알림 화면 (화면 16) — 알림 목록 + 읽음 처리.
 * 규격: 목업 SCREEN-16-NOTIFICATIONS, API 명세 §4.9 GET /notifications.
 * 내비 배지: 미읽음 수 표시 (R-NAV-5).
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text } from '@astryxdesign/core';
import {
  notifications,
  NotificationItem,
  ApiError,
} from '@/src/lib/api';

export default function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
          setError('알림을 불러오지 못했습니다.');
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
              <Text color="secondary" size="xsm">
                {new Date(item.createdAt).toLocaleString('ko-KR')}
              </Text>
            </Stack>
          ))}
        </Stack>
      )}
    </Stack>
  );
}