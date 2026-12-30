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
import { SCREEN13_MOCK_CONSTRAINT, SCREEN13_MOCK_MEMORY_HEADER, SCREEN13_MOCK_MEMORY_EMPTY, SCREEN13_MOCK_EMPTY_ROWS, SCREEN13_MOCK_PLANNED_ROW } from '@/src/lib/mock/screen-13';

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
        /* 지시 336 항목 7: 스토어 0건 — 표 머리 + 목업 예시 행 3개(code.rl ·
           knowledge.rl · personal.rl, 목업 SCREEN-13 :58-109)를 목 자료로 그린다.
           «등록된 스토어가 없습니다…» 빈 상태 글은 쓰지 않는다 (지시 규칙).
           예시 행의 단추(중지·재시작·열기)는 동작 없는 목 단추. */
        <Stack gap={2} data-testid="store-mock-list" data-mock="true">
          <TableHeaderBand cols={[{ label: '스토어 / 버킷', width: 284 }, { label: '프로세스', width: 160 }, { label: SCREEN13_MOCK_MEMORY_HEADER, width: 120 }, { label: '마지막 체크포인트', width: 180 }, { label: '작업', width: 196 }]} />
          {SCREEN13_MOCK_EMPTY_ROWS.map((row) => (
            <Card key={row.name} width={988} padding={6} data-testid="store-mock-row" data-mock="true" style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '80px', padding: '16px 24px', boxSizing: 'border-box' }}>
              <Stack direction="horizontal" gap={0} style={{ alignItems: 'flex-start' }}>
                <Stack gap={1} style={colStyle(284)}>
                  <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                    <Stack style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#10b981', flex: '0 0 10px' }} />
                    <Stack gap={1}>
                      <span data-mock="true" aria-label={row.name} title={row.name} style={{ color: '#111827', fontSize: '14px', fontWeight: 600, marginRight: '12px', display: 'block', maxWidth: '240px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.name}</span>
                      <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{row.sub}</Text>
                    </Stack>
                  </Stack>
                </Stack>
                <Stack gap={1} style={colStyle(160)}>
                  <Text data-mock="true" style={{ color: '#374151', fontSize: '12px', fontFamily: 'monospace' }}>{row.pid}</Text>
                  <Text data-mock="true" style={{ background: '#ecfdf5', color: '#047857', fontSize: '10px', width: '72px', height: '20px', borderRadius: '10px', padding: 0, lineHeight: '20px', textAlign: 'center', display: 'inline-block', alignSelf: 'flex-start' }}>실행 중</Text>
                </Stack>
                <Stack gap={1} style={colStyle(120)}>
                  <Text data-mock="true" style={{ color: '#374151', fontSize: '13px' }}>{row.memory}</Text>
                </Stack>
                <Stack gap={1} style={colStyle(180)}>
                  <Text data-mock="true" style={{ color: '#374151', fontSize: '12px' }}>{row.checkpoint}</Text>
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{row.checkpointSub}</Text>
                </Stack>
                <Stack direction="horizontal" gap={2} style={{ flex: '0 0 208px', width: '208px', gap: '8px', flexWrap: 'wrap', rowGap: '4px' }}>
                  {['중지', '재시작', '열기'].map((label) => (
                    <button
                      key={label}
                      type="button"
                      data-mock="true"
                      style={{ width: '64px', minWidth: '64px', padding: 0, flex: '0 0 64px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', cursor: 'pointer' }}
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
          {/* 지시 336 항목 2·3: 머리 칸 폭을 행과 똑같이(284/160/120/180/196), 넷째 칸은
              목업대로 «마지막 체크포인트». */}
          <TableHeaderBand cols={[{ label: '스토어 / 버킷', width: 284 }, { label: '프로세스', width: 160 }, { label: SCREEN13_MOCK_MEMORY_HEADER, width: 120 }, { label: '마지막 체크포인트', width: 180 }, { label: '작업', width: 196 }]} />
          {items.map((item) => (
            <Card key={item.bucketId} width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '80px', padding: '16px 24px' }}>
              {/* 지시 336 항목 1(가): 행 칸 간격 0 + 목업 열 폭(284/160/120/180) — 단추
                  묶음이 카드 밖으로 넘치지 않게 한다. */}
              <Stack direction="horizontal" gap={0} style={{ alignItems: 'flex-start' }}>
                <Stack data-testid="store-col-target" gap={1} style={colStyle(284)}>
                  <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                    <Stack style={{ width: '10px', height: '10px', borderRadius: '50%', background: item.state === 'running' ? '#10b981' : item.state === 'error' ? '#ef4444' : '#9ca3af', flex: '0 0 10px' }} />
                    <Stack gap={1}>
                      <span aria-label={bucketMap[item.bucketId] ?? item.bucketId} title={bucketMap[item.bucketId] ?? item.bucketId} style={{ color: '#111827', fontSize: '14px', fontWeight: 600, marginRight: '12px', display: 'block', maxWidth: '240px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{bucketMap[item.bucketId] ?? item.bucketId}</span>
                      {/* 지시 336 항목 5: 둘째 줄은 목업대로 사람이 읽는 글 — 버킷 이름이
                          있으면 «… 버킷», 없으면 ID 원문. */}
                      <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{bucketMap[item.bucketId] ? `${bucketMap[item.bucketId]} 버킷` : item.bucketId}</Text>
                    </Stack>
                  </Stack>
                </Stack>
                {/* 지시 336 항목 6: PID는 monospace, 알약은 목업 72×20 고정폭. */}
                <Stack data-testid="store-col-process" gap={1} style={colStyle(160)}>
                  <Text style={{ color: '#374151', fontSize: '12px', fontFamily: 'monospace' }}>{item.pid != null ? `PID ${item.pid}` : '상주 프로세스 없음'}</Text>
                  <Text style={{ background: item.state === 'running' ? '#ecfdf5' : item.state === 'error' ? '#fef2f2' : '#f3f4f6', color: item.state === 'running' ? '#047857' : item.state === 'error' ? '#b91c1c' : '#4b5563', fontSize: '10px', width: '72px', height: '20px', borderRadius: '10px', padding: 0, lineHeight: '20px', textAlign: 'center', display: 'inline-block', alignSelf: 'flex-start' }}>{STATE_LABEL[item.state] ?? item.state}</Text>
                </Stack>
                {/* 지시 305 (다): 메모리 열 — 메모리 API 가 없어 목업 열 머리 «메모리» 와
                    행 빈 값 «—» 를 목 자료로 그린다 (목업 행 값 412/186/64 MB 는 예시 행 값이라
                    실제 목록에 섞지 않는다 — 규칙 6). */}
                <Stack data-testid="store-col-memory" gap={1} style={colStyle(120)}>
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '13px' }}>{SCREEN13_MOCK_MEMORY_EMPTY}</Text>
                </Stack>
                <Stack data-testid="store-col-seen" gap={1} style={colStyle(180)}>
                  <Text style={{ color: '#374151', fontSize: '12px' }}>{item.lastSeenAt ? formatDateTime(item.lastSeenAt) : '—'}</Text>
                  {item.startedAt && (<Text style={{ color: '#9ca3af', fontSize: '11px' }}>기동 {formatDateTime(item.startedAt)}</Text>)}
                  {item.errorDetail && (<Text aria-label={item.errorDetail} style={{ color: '#b91c1c', fontSize: '11px' }}>{item.errorDetail}</Text>)}
                </Stack>
                {/* 지시 336 항목 1(나): 단추 3개만 — 기동/중지는 상태에 따라 하나, 재시작,
                    셋째 자리는 재구축 (목업 «열기» 는 동작 API 가 없어 실제 기능인 재구축이
                    그 자리를 쓴다 — 지휘자 판단 항목, 예외로 기록). 묶음 폭 208, 줄바꿈 허용. */}
                <Stack data-testid="store-col-actions" direction="horizontal" gap={2} style={{ flex: '0 0 208px', width: '208px', gap: '8px', flexWrap: 'wrap', rowGap: '4px', overflow: 'visible', minWidth: 0 }}>
                  {item.state === 'running' ? (
                    <Button label="중지" isDisabled={busy === item.bucketId} style={{ width: '64px', minWidth: '64px', padding: 0, flex: '0 0 64px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => act(item.bucketId, 'stop')} />
                  ) : (
                    <Button label="기동" isDisabled={busy === item.bucketId} style={{ width: '64px', minWidth: '64px', padding: 0, flex: '0 0 64px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => act(item.bucketId, 'start')} />
                  )}
                  <Button label="재시작" isDisabled={busy === item.bucketId} style={{ width: '64px', minWidth: '64px', padding: 0, flex: '0 0 64px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => act(item.bucketId, 'restart')} />
                  <Button label={rebuildBusy === item.bucketId ? '재구축 중…' : '재구축'} isDisabled={rebuildBusy === item.bucketId} style={{ width: '64px', minWidth: '64px', padding: 0, flex: '0 0 64px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => handleRebuild(item.bucketId)} />
                </Stack>
              </Stack>
            </Card>
          ))}
          {/* 지시 336 항목 4: «merged.rl (예정)» 행 — 예시 행이 아니라 «예정 스토어» 안내
              행이라 목록 끝에 항상 그린다 (목업 :111-120). */}
          <Card data-testid="store-planned-row" data-mock="true" width={988} padding={6} style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '80px', padding: '16px 24px', boxSizing: 'border-box' }}>
            <Stack direction="horizontal" gap={0} style={{ alignItems: 'flex-start' }}>
              <Stack gap={1} style={colStyle(284)}>
                <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                  <Stack style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#9ca3af', flex: '0 0 10px' }} />
                  <Stack gap={1}>
                    <span data-mock="true" aria-label={SCREEN13_MOCK_PLANNED_ROW.name} title={SCREEN13_MOCK_PLANNED_ROW.name} style={{ color: '#6b7280', fontSize: '14px', fontWeight: 600, marginRight: '12px', display: 'block', maxWidth: '240px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{SCREEN13_MOCK_PLANNED_ROW.name}</span>
                    <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN13_MOCK_PLANNED_ROW.sub}</Text>
                  </Stack>
                </Stack>
              </Stack>
              <Stack gap={1} style={colStyle(160)}>
                <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '12px', fontFamily: 'monospace' }}>—</Text>
                <Text data-mock="true" style={{ background: '#f3f4f6', color: '#6b7280', fontSize: '10px', width: '72px', height: '20px', borderRadius: '10px', padding: 0, lineHeight: '20px', textAlign: 'center', display: 'inline-block', alignSelf: 'flex-start' }}>{SCREEN13_MOCK_PLANNED_ROW.pill}</Text>
              </Stack>
              <Stack gap={1} style={colStyle(120)}>
                <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '13px' }}>—</Text>
              </Stack>
              <Stack gap={1} style={colStyle(180)}>
                <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '12px' }}>—</Text>
              </Stack>
              <Stack style={{ flex: '0 0 208px', width: '208px' }}>
                <Text data-mock="true" style={{ width: '208px', height: '26px', lineHeight: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#9ca3af', fontSize: '12px', textAlign: 'center', boxSizing: 'border-box' }}>{SCREEN13_MOCK_PLANNED_ROW.action}</Text>
              </Stack>
            </Stack>
          </Card>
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
          padding: '10px 24px',
          gap: '0px',
        }}
      >
        <Text data-mock="true" style={{ color: '#b45309', fontSize: '13px', fontWeight: 700, lineHeight: '20px' }}>{SCREEN13_MOCK_CONSTRAINT.title}</Text>
        {SCREEN13_MOCK_CONSTRAINT.bullets.map((line) => (
          <Text key={line} data-mock="true" style={{ color: '#92400e', fontSize: '12px', lineHeight: '20px' }}>{line}</Text>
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
