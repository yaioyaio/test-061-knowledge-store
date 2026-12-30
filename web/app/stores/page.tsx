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
import { Button, Stack, Text } from '@astryxdesign/core';
import { Card } from '@astryxdesign/core/Card';
import { ScreenHeader, TableHeaderBand, colStyle } from '@/src/components/bucket-screen';
import { buckets } from '@/src/lib/api';
import { formatDateTime } from '@/src/lib/datetime';
import { stores, StoreItem, StoreRebuildResult, ApiError } from '@/src/lib/api';
import { knownUserMessage, userMessage } from '@/src/lib/user-message';
import { SCREEN13_MOCK_CONSTRAINT, SCREEN13_MOCK_MEMORY_HEADER, SCREEN13_MOCK_MEMORY_EMPTY } from '@/src/lib/mock/screen-13';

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
  const [bucketMap, setBucketMap] = useState<Record<string, string>>({});
  const [rebuildResult, setRebuildResult] = useState<StoreRebuildResult | null>(null);
  const [rebuildBusy, setRebuildBusy] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    async function load() {
      try {
        const [res, bucketRes] = await Promise.all([stores.list(), buckets.list().catch(() => ({ items: [] as Array<{ id: string; name: string }> }))]);
        setItems(res.items);
        setBucketMap(Object.fromEntries((bucketRes.items ?? []).map((b) => [b.id, b.name])));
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
        // 지시 178: 서버가 사유(detail)를 싣지 않은 store-busy · host-not-allowed 는
        // 한국어 안내로, 그 밖은 서버 detail 을 그대로 보여 준다.
        setError(
          knownUserMessage(err) ??
            (err.problem.detail ?? err.problem.title ?? '재구축에 실패했습니다.'),
        );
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
      <ScreenHeader title="스토어 관리" subtitle="버킷당 Relate 프로세스 1개 (F5 오케스트레이션) · 단일 프로세스 제약 — 동시 쓰기는 충돌 처리됨" />
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      {items.length === 0 ? (
        <Text color="secondary">등록된 스토어가 없습니다. 버킷을 생성하면 스토어가 초기화됩니다.</Text>
      ) : (
        <Stack gap={2}>
          <TableHeaderBand cols={[{ label: '스토어 / 버킷', width: 270 }, { label: '프로세스', width: 200 }, { label: SCREEN13_MOCK_MEMORY_HEADER, width: 120 }, { label: '마지막 확인', width: 150 }, { label: '작업', width: 240 }]} />
          {items.map((item) => (
            <Card key={item.bucketId} width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '80px', padding: '16px 24px' }}>
              <Stack direction="horizontal" gap={2} style={{ alignItems: 'flex-start' }}>
                <Stack data-testid="store-col-target" gap={1} style={colStyle(270)}>
                  <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                    <Stack style={{ width: '10px', height: '10px', borderRadius: '50%', background: item.state === 'running' ? '#10b981' : item.state === 'error' ? '#ef4444' : '#9ca3af', flex: '0 0 10px' }} />
                    <Stack gap={1}>
                      <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 600 }}>{bucketMap[item.bucketId] ?? item.bucketId}</Text>
                      <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{item.bucketId}</Text>
                    </Stack>
                  </Stack>
                </Stack>
                <Stack data-testid="store-col-process" gap={1} style={colStyle(200)}>
                  <Text style={{ color: '#374151', fontSize: '12px' }}>{item.pid != null ? `PID ${item.pid}` : '상주 프로세스 없음'}</Text>
                  <Text style={{ background: item.state === 'running' ? '#ecfdf5' : item.state === 'error' ? '#fef2f2' : '#f3f4f6', color: item.state === 'running' ? '#047857' : item.state === 'error' ? '#b91c1c' : '#4b5563', fontSize: '10px', height: '20px', borderRadius: '10px', padding: '0 12px', lineHeight: '20px', display: 'inline-block', alignSelf: 'flex-start' }}>{STATE_LABEL[item.state] ?? item.state}</Text>
                </Stack>
                {/* 지시 305 (다): 메모리 열 — 메모리 API 가 없어 목업 열 머리 «메모리» 와
                    행 빈 값 «—» 를 목 자료로 그린다 (목업 행 값 412/186/64 MB 는 예시 행 값이라
                    실제 목록에 섞지 않는다 — 규칙 6). */}
                <Stack data-testid="store-col-memory" gap={1} style={colStyle(120)}>
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '13px' }}>{SCREEN13_MOCK_MEMORY_EMPTY}</Text>
                </Stack>
                <Stack data-testid="store-col-seen" gap={1} style={colStyle(150)}>
                  <Text style={{ color: '#374151', fontSize: '12px' }}>{item.lastSeenAt ? formatDateTime(item.lastSeenAt) : '—'}</Text>
                  {item.startedAt && (<Text style={{ color: '#9ca3af', fontSize: '11px' }}>기동 {formatDateTime(item.startedAt)}</Text>)}
                  {item.errorDetail && (<Text aria-label={item.errorDetail} style={{ color: '#b91c1c', fontSize: '11px' }}>{item.errorDetail}</Text>)}
                </Stack>
                <Stack data-testid="store-col-actions" direction="horizontal" gap={2} style={{ flex: '0 0 auto', overflow: 'visible', minWidth: 0 }}>
                  <Button label="기동" isDisabled={busy === item.bucketId || item.state === 'running'} style={{ minWidth: '64px', padding: '0 12px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => act(item.bucketId, 'start')} />
                  <Button label="중지" isDisabled={busy === item.bucketId || item.state !== 'running'} style={{ minWidth: '64px', padding: '0 12px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => act(item.bucketId, 'stop')} />
                  <Button label="재시작" isDisabled={busy === item.bucketId} style={{ minWidth: '64px', padding: '0 12px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => act(item.bucketId, 'restart')} />
                  <Button label={rebuildBusy === item.bucketId ? '재구축 중…' : '재구축'} isDisabled={rebuildBusy === item.bucketId} style={{ minWidth: '64px', padding: '0 12px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => handleRebuild(item.bucketId)} />
                </Stack>
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
      {/* 지시 305 (다): «단일 프로세스 제약» 안내 카드 — 목업에 있고 화면에 없던 정적 안내.
          목록 행이 아니라 본문 아래 추가 구조라 평시 항상 그린다 (행과 무관). */}
      <Stack
        data-testid="constraint-card"
        style={{
          width: '988px',
          background: '#fffbeb',
          border: '1px solid #fde68a',
          borderRadius: '10px',
          padding: '16px 24px',
          gap: '6px',
        }}
      >
        <Text data-mock="true" style={{ color: '#b45309', fontSize: '13px', fontWeight: 700 }}>{SCREEN13_MOCK_CONSTRAINT.title}</Text>
        {SCREEN13_MOCK_CONSTRAINT.bullets.map((line) => (
          <Text key={line} data-mock="true" style={{ color: '#92400e', fontSize: '12px' }}>{line}</Text>
        ))}
      </Stack>
      {rebuildResult && (
        <Stack gap={1}>
          <Text weight="semibold">재구축 결과</Text>
          <Text size="xsm">재적재 노드 {rebuildResult.nodes}건 · 잡 {rebuildResult.jobs}건 · 건너뛴 잡 {rebuildResult.skippedJobs}건</Text>
          <Text size="xsm">검수 반영 {rebuildResult.promoted}건 · 다시 넣은 링크 {rebuildResult.links}건 · 건너뛴 링크 {rebuildResult.skippedLinks}건</Text>
        </Stack>
      )}
    </Stack>
  );
}
