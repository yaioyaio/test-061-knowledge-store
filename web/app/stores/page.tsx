'use client';

/**
 * 스토어 화면 (화면 13) — 스토어 목록 + 기동/중지/재시작 + 그래프 재구축.
 * 규격: 목업 SCREEN-13-STORE-MANAGE, API 명세 §4.8.
 * 스토어 제어는 웹 전용 (R-APP-2). 버킷당 스토어 1개 (R-STORE).
 * 지시 39 H4: 재구축(POST /stores/rebuild) 추가 — 목업 13의 작업 열에 단다.
 * 기존 스토어를 보관 후 다시 만드는 작업이라 확인 대화를 거친다.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text } from '@astryxdesign/core';
import { stores, StoreItem, StoreRebuildResult, ApiError } from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';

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
  // 재구축 결과 (지시 39 H4) — 서버가 준 수를 그대로 표시한다.
  const [rebuildResult, setRebuildResult] = useState<StoreRebuildResult | null>(null);
  const [rebuildBusy, setRebuildBusy] = useState<string | null>(null);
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
          setError(userMessage(err, '스토어 목록을 불러오지 못했습니다.'));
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
    } catch (err) {
      setError(userMessage(err, '스토어 제어에 실패했습니다.'));
    } finally {
      setBusy(null);
    }
  }

  /**
   * 그래프 재구축 (지시 39 H4). 기존 스토어를 보관한 뒤 미리보기 노드를
   * 시간순 재적재한다 — 되돌리기가 번거로우므로 확인 대화를 거친다.
   * 스토어가 실행 중이면 서버가 409 로 막는다 (먼저 중지하라는 안내가 온다).
   */
  async function handleRebuild(bucketId: string) {
    const ok = window.confirm(
      '그래프를 재구축할까요? 기존 스토어를 보관한 뒤 미리보기 노드를 다시 적재합니다.',
    );
    if (!ok) return;
    setRebuildBusy(bucketId);
    setError(null);
    setRebuildResult(null);
    try {
      const res = await stores.rebuild(bucketId);
      setRebuildResult(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.problem.detail ?? err.problem.title ?? '재구축에 실패했습니다.');
      } else {
        setError(userMessage(err, '재구축에 실패했습니다.'));
      }
    } finally {
      setRebuildBusy(null);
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
              {/* 지시 56 W2: 스토어 폴더 경로는 서버 응답에 싣지 않는다 — 서버 경로 노출 제거. */}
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
                {/* 그래프 재구축 (지시 39 H4) — 확인 대화 후 실행. */}
                <Button
                  label={rebuildBusy === item.bucketId ? '재구축 중…' : '재구축'}
                  isDisabled={rebuildBusy === item.bucketId}
                  clickAction={() => handleRebuild(item.bucketId)}
                />
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}

      {/* 재구축 결과 (지시 39 H4) — 서버가 준 수만 표시한다. */}
      {rebuildResult && (
        <Stack gap={1}>
          <Text weight="semibold">재구축 결과</Text>
          <Text size="xsm">
            재적재 노드 {rebuildResult.nodes}건 · 잡 {rebuildResult.jobs}건 ·
            건너뛴 잡 {rebuildResult.skippedJobs}건
          </Text>
          <Text size="xsm">
            검수 반영 {rebuildResult.promoted}건 · 다시 넣은 링크{' '}
            {rebuildResult.links}건 · 건너뛴 링크 {rebuildResult.skippedLinks}건
          </Text>
        </Stack>
      )}
    </Stack>
  );
}