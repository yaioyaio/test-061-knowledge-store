'use client';

/**
 * 스토어 화면 (화면 13) — 스토어 목록 + 기동/중지/재시작.
 * 규격: 목업 SCREEN-13-STORE-MANAGE, API 명세 §4.8.
 * 스토어 제어는 웹 전용 (R-APP-2). 버킷당 스토어 1개 (R-STORE).
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text } from '@astryxdesign/core';
import { stores, StoreItem, ApiError } from '@/src/lib/api';

const STATE_LABEL: Record<string, string> = {
  running: '실행 중',
  stopped: '중지',
  error: '오류',
  archived: '보관',
};

export default function StoreManagePage() {
  const [items, setItems] = useState<StoreItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    async function load() {
      try {
        const res = await stores.list();
        setItems(res.items);
      } catch (err) {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError('스토어 목록을 불러오지 못했습니다.');
        }
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [router]);

  async function act(bucketId: string, action: 'start' | 'stop' | 'restart') {
    setBusy(bucketId);
    setError(null);
    try {
      const fn = stores[action];
      const updated = await fn(bucketId);
      setItems((prev) =>
        prev.map((item) =>
          item.bucketId === bucketId ? updated : item,
        ),
      );
    } catch {
      setError('스토어 제어에 실패했습니다.');
    } finally {
      setBusy(null);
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
      <Heading level={1}>스토어</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {items.length === 0 ? (
        <Text color="secondary">
          등록된 스토어가 없습니다. 버킷을 생성하면 스토어가 초기화됩니다.
        </Text>
      ) : (
        <Stack gap={3}>
          {items.map((item) => (
            <Stack key={item.bucketId} gap={2}>
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Badge label={STATE_LABEL[item.state] ?? item.state} />
                {/*
                  상주 프로세스가 없는 스토어다 — relate 는 파일 기반 단발 도구라
                  기동·중지는 상태 전이일 뿐이다. 서버는 스키마 제약(running 이면 pid NOT NULL)
                  때문에 pid 값을 비울 수 없으므로, 프로세스가 없는 사실을 화면으로만 알린다
                  (지시 38 G2). 서버의 실제 응답 값은 그대로 두고 표시만 바꾼다.
                */}
                <Text color="secondary" size="xsm">
                  상주 프로세스 없음
                </Text>
              </Stack>
              <Text color="secondary" size="xsm">
                {item.storePath}
              </Text>
              {item.errorDetail && (
                <Text color="accent" size="xsm">
                  {item.errorDetail}
                </Text>
              )}
              <Stack direction="horizontal" gap={2}>
                <Button
                  label="기동"
                  isDisabled={busy === item.bucketId || item.state === 'running'}
                  clickAction={() => act(item.bucketId, 'start')}
                />
                <Button
                  label="중지"
                  isDisabled={busy === item.bucketId || item.state !== 'running'}
                  clickAction={() => act(item.bucketId, 'stop')}
                />
                <Button
                  label="재시작"
                  isDisabled={busy === item.bucketId}
                  clickAction={() => act(item.bucketId, 'restart')}
                />
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}
    </Stack>
  );
}