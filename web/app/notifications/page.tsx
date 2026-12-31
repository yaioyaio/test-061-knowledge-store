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
import { Button, Stack, Text } from '@astryxdesign/core';
import { Card } from '@astryxdesign/core/Card';
import { ScreenHeader } from '@/src/components/bucket-screen';
import {
  notifications,
  NotificationItem,
  NotificationRebuildResult,
  ApiError,
} from '@/src/lib/api';
import Link from 'next/link';
import { formatDateTime } from '@/src/lib/datetime';
import { notifyShellRefresh } from '@/src/lib/shell-state';
import { MockNote } from '@/src/components/mock-note';
import { userMessage } from '@/src/lib/user-message';
import {
  SCREEN16_MOCK_CHANNELS,
  SCREEN16_MOCK_CHANNELS_NOTES,
  SCREEN16_MOCK_CHANNELS_TITLE,
} from '@/src/lib/mock/screen-16';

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
  const [filter, setFilter] = useState<'all' | 'action' | 'unread'>('all');
  // 지시 438: 읽음 처리 중 상태 — 응답 전 단추 비활성.
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const router = useRouter();

  useEffect(() => {
    // 목록 + 미읽음 수 동시 로드 (R-NAV-5)
    Promise.all([notifications.list(), notifications.unreadCount()])
      .then(([listRes, countRes]) => {
        setItems(listRes.items);
        setUnreadCount(countRes.count ?? 0);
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
    setMarkingId(id);
    try {
      await notifications.markRead(id);
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, read: true } : item)),
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
      // 지시 438: 성공 뒤 셸 갱신 — 사이드바 «알림» 배지가 다시 조회된다.
      notifyShellRefresh();
    } catch {
      // 읽음 처리 실패는 조용히 무시 (재시도 가능)
    } finally {
      setMarkingId(null);
    }
  }

  async function handleMarkAllRead() {
    setMarkingAll(true);
    try {
      await notifications.markAllRead();
      setItems((prev) => prev.map((item) => ({ ...item, read: true })));
      setUnreadCount(0);
      // 지시 438: 성공 뒤 셸 갱신.
      notifyShellRefresh();
    } catch {
      // 전체 읽음 실패는 조용히 무시
    } finally {
      setMarkingAll(false);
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
      setUnreadCount(countRes.count ?? 0);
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
      setUnreadCount(countRes.count ?? 0);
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
      <Stack gap={4} style={{ padding: '8px 16px 16px' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  if (error) {
    return (
      <Stack gap={4} style={{ padding: '8px 16px 16px' }}>
        <Text color="accent" role="alert">
          {error}
        </Text>
      </Stack>
    );
  }

  const filtered = filter === 'action' ? items.filter((i) => i.severity === 'action-required') : filter === 'unread' ? items.filter((i) => !i.read) : items;
  return (
    <Stack gap={4} style={{ padding: '16px 16px 16px' }}>
      <ScreenHeader title="알림" subtitle="인제스트 완료 · 검수 큐 임계 초과 · 마이그레이션 결과 · 백업 결과 · 스토어 이상 — 로컬 이벤트 기반 (N11)" right={<Stack direction="horizontal" style={{ gap: '12px' }}>{unreadCount > 0 && (<Button label={markingAll ? '읽는 중…' : '모두 읽음'} isDisabled={markingAll} style={{ width: '96px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px' }} clickAction={handleMarkAllRead} />)}<Button label="설정" style={{ width: '80px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px' }} clickAction={() => router.push('/settings')} /></Stack>} />
      <Text data-testid="ntf-badge-hint" style={{ display: 'block', color: '#6b7280', fontSize: '11px', margin: '4px 0 8px' }}>사이드바 배지는 조치가 필요한 알림 중 안 읽은 수입니다.</Text>
      {rebuildResult && (<Text color="secondary" size="xsm">재구축 완료 — 원천 {rebuildResult.scanned}건 스캔 · 새로 생성 {rebuildResult.created}건 · 건너뜀 {rebuildResult.skipped}건</Text>)}
      {purgedCount != null && (<Text color="secondary" size="xsm">경과분 {purgedCount}건 정리</Text>)}
      <Stack direction="horizontal" gap={5} style={{ alignItems: 'flex-start' }}>
        {/* 지시 307: 좌측 열 — «필터» 카드와 «알림 채널» 카드(목 자료)를 세로로 묶는다
            (목업에서 같은 x 줄에 위아래로 놓인 것과 같은 묶음). */}
        <Stack style={{ flex: '0 0 300px', gap: '20px' }}>
        {/* 지시 348 화면 16 항목 1: 필터 카드 패딩 16px 24px — 목업 높이 188. */}
        <Card width={300} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '16px 24px' }}>
          <Stack gap={2}>
            {/* 지시 374 화면 16 항목 2: 제목 아래 여백 4px — 알약들을 목업 위치로 내림. */}
            <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700, marginBottom: '4px' }}>필터</Text>
            <Stack gap={2}>
              <Button label={`전체 (${items.length})`} aria-pressed={filter === 'all'} style={{ width: '252px', height: '28px', borderRadius: '14px', background: filter === 'all' ? '#111827' : '#ffffff', color: filter === 'all' ? '#ffffff' : '#374151', fontSize: '12px', border: filter === 'all' ? 'none' : '1px solid #d1d5db' }} clickAction={() => setFilter('all')} />
              <Button label={`필요 조치 (${items.filter((i) => i.severity === 'action-required').length})`} aria-pressed={filter === 'action'} style={{ width: '252px', height: '28px', borderRadius: '14px', background: filter === 'action' ? '#111827' : '#fef2f2', color: filter === 'action' ? '#ffffff' : '#b91c1c', fontSize: '12px', border: 'none', justifyContent: 'flex-start', paddingLeft: '20px' }} clickAction={() => setFilter('action')} />
              <Button label={`읽지 않음 (${unreadCount})`} aria-pressed={filter === 'unread'} style={{ width: '252px', height: '28px', borderRadius: '14px', background: filter === 'unread' ? '#111827' : '#ffffff', color: filter === 'unread' ? '#ffffff' : '#374151', fontSize: '12px', border: filter === 'unread' ? 'none' : '1px solid #d1d5db', justifyContent: 'flex-start', paddingLeft: '20px' }} clickAction={() => setFilter('unread')} />
            </Stack>
            <Text style={{ width: '252px', height: '20px', borderRadius: '10px', background: '#f9fafb', color: '#9ca3af', fontSize: '10px', textAlign: 'center', lineHeight: '20px' }}>로컬 이벤트만 — 원격 알림 없음 (§6 보류)</Text>
          </Stack>
        </Card>
        {/* 지시 307 (다): 목업 «알림 채널» 카드 (SCREEN-16 :65-79) — 화면에 없고
            채널 설정 API 가 없어 목업 모양 그대로 목 자료로 그린다. 토글은 무동작.
            지시 374 화면 16 항목 1: 토글 줄 높이 24px (줄 간격 28→32px — 목업). */}
        <Card width={300} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px 24px 7px' }}>
          <Stack gap={2}>
            {/* 지시 424: «알림 채널» 카드 전체가 목 상수 묶음 — 제목 줄에 «예시» 표시. */}
            <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <Text data-mock="true" style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>{SCREEN16_MOCK_CHANNELS_TITLE}</Text>
              <MockNote />
            </span>
            {SCREEN16_MOCK_CHANNELS.map((channel) => (
              <Stack key={channel.label} direction="horizontal" gap={2} style={{ alignItems: 'center', justifyContent: 'space-between', height: '24px' }}>
                <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px' }}>{channel.label}</Text>
                {/* 지시 425 (다): 예시 묶음 안 토글 단추 — 비활성 + title «예시 화면의 단추입니다». */}
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title="예시 화면의 단추입니다"
                  data-mock="true"
                  aria-label={channel.label}
                  style={{ width: '36px', height: '20px', borderRadius: '10px', background: channel.on ? '#2563eb' : '#d1d5db', border: 'none', padding: '2px', display: 'flex', justifyContent: channel.on ? 'flex-end' : 'flex-start', alignItems: 'center', cursor: 'default' }}
                >
                  <span style={{ width: '14px', height: '14px', borderRadius: '50%', background: '#ffffff', display: 'block' }} />
                </button>
              </Stack>
            ))}
            <Stack style={{ gap: '2px' }}>
              {SCREEN16_MOCK_CHANNELS_NOTES.map((line, idx) => (
                <Text key={line} data-mock="true" style={{ color: '#9ca3af', fontSize: '11px', ...(idx === SCREEN16_MOCK_CHANNELS_NOTES.length - 1 ? { marginTop: '8px' } : {}) }}>{line}</Text>
              ))}
            </Stack>
          </Stack>
        </Card>
        </Stack>
        {/* 지시 348 화면 16 항목 1: 오른쪽 묶음 줄 간격 4px — 정책 카드를 18px 위로. */}
        <Stack style={{ gap: '4px' }}>
        <Card width={668} padding={4} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '16px', height: '420px', overflowY: 'auto' }}>
          {filtered.length === 0 ? (<Text color="secondary">알림이 없습니다.</Text>) : (
            <Stack gap={2}>
              {filtered.map((item) => (
                <Card key={item.id} width={636} padding={4} style={{ background: item.severity === 'action-required' ? '#fef2f2' : item.read ? '#f9fafb' : '#ffffff', border: `1px solid ${item.severity === 'action-required' ? '#fecaca' : '#e5e7eb'}`, borderRadius: '8px', padding: '10px 16px' }}>
                  <Stack direction="horizontal" gap={2} style={{ alignItems: 'flex-start', width: '100%' }}>
                    <Stack style={{ width: '10px', height: '10px', borderRadius: '50%', background: item.severity === 'action-required' ? '#ef4444' : item.read ? '#9ca3af' : '#2563eb', flex: '0 0 10px', marginTop: '5px' }} />
                    <Stack style={{ flex: '1 1 auto', minWidth: 0, gap: '2px' }}>
                      <Text style={{ color: '#111827', fontSize: '13px', fontWeight: item.read ? 600 : 700, lineHeight: '18px' }}>{item.title}</Text>
                      {item.body && (<Text style={{ color: item.severity === 'action-required' ? '#92400e' : '#6b7280', fontSize: '12px', lineHeight: '18px' }}>{item.body}</Text>)}
                      {/* 지시 348 화면 16 항목 2: 시각·링크 줄 높이 16px — 항목 높이를 78px로. */}
                      <Stack direction="horizontal" gap={2} style={{ alignItems: 'baseline', marginTop: '2px', height: '16px' }}>
                        <Text style={{ color: '#9ca3af', fontSize: '11px', lineHeight: '16px' }}>{formatDateTime(item.createdAt)}</Text>
                        {item.targetScreen && TARGET_SCREENS[item.targetScreen] && (<Link href={item.targetScreen}><Text style={{ color: '#9ca3af', fontSize: '11px', lineHeight: '16px' }}>{TARGET_SCREENS[item.targetScreen]} 열기 →</Text></Link>)}
                        {item.targetScreen && !TARGET_SCREENS[item.targetScreen] && (<Text style={{ color: '#9ca3af', fontSize: '11px' }}>{item.targetScreen}</Text>)}
                      </Stack>
                    </Stack>
                    {item.severity === 'action-required' && item.targetScreen ? (<a href={item.targetScreen} style={{ width: '88px', height: '26px', background: '#b91c1c', color: '#ffffff', fontSize: '12px', textAlign: 'center', lineHeight: '26px', borderRadius: '6px', flex: '0 0 88px' }}>열기</a>) : !item.read && (<Button label={markingId === item.id ? '읽는 중…' : '읽음'} isDisabled={markingId === item.id} style={{ flex: '0 0 auto', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 12px' }} clickAction={() => handleMarkRead(item.id)} />)}
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        </Card>
        {/* 지시 348 화면 16 항목 1: 각주 줄 간격 14px. */}
        {filtered.length > 5 && (<Text style={{ color: '#9ca3af', fontSize: '10px', textAlign: 'center', lineHeight: '14px' }}>{`… 외 ${filtered.length - 5}건 (스크롤) — 알림 이력 기본 보관 30일 (R-NTF-4)`}</Text>)}
      </Stack>
      </Stack>
      {/* 지시 348 화면 16 항목 1: 정책 카드 marginTop -8px — 목업 위치(580)에 가깝게. */}
      <Card width={988} padding={6} style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '20px 24px', marginTop: '-8px' }}>
        <Stack style={{ gap: '4px' }}>
          <Text style={{ color: '#1d4ed8', fontSize: '12px', fontWeight: 600, marginBottom: '4px' }}>알림 정책 (N11 반영)</Text>
          <Text style={{ color: '#1e40af', fontSize: '11px' }}>· &quot;필요 조치&quot;는 사용자 개시가 없으면 기능이 저하되는 항목만 배정합니다 — 검수 큐 임계 초과, 스토어 프로세스 이상.</Text>
          <Text style={{ color: '#1e40af', fontSize: '11px' }}>· 완료형(인제스트·백업·위키 갱신)은 정보성으로만 표시하며 배지를 붙이지 않습니다 — 알림 피로를 줄이기 위해서입니다.</Text>
          <Text style={{ color: '#1e40af', fontSize: '11px' }}>· 알림은 로컬 이벤트 기반입니다. 원격 발송(이메일·푸시)은 원격 통합·싱크(§6 보류) 범위와 함께 재평가합니다.</Text>
          <Text style={{ color: '#1e40af', fontSize: '11px' }}>· 알림 클릭 시 해당 화면으로 이동하며, 이력 보관 기간은 설정에서 조정합니다 (기본 30일).</Text>
          <Text style={{ color: '#1e40af', fontSize: '11px', marginTop: '8px' }}>알림 자체는 파생물입니다 — 누락되어도 원본 데이터와 그래프는 정상이며, 재구축 시 자동 복원됩니다 (P1).</Text>
        </Stack>
      </Card>
      {/* 지시 369 화면 16: 단추 줄(«재구축»«경과분 정리»)은 정책 상자 안에서
          상자 아랫변이 상태 줄(768) 밑으로 잘렸다 — 실제 기능이라 지우지 않고
          상자 바로 뒤(목업 영역 아래)로 옮긴다. 오른쪽 정렬·폭 988 유지. */}
      <Stack direction="horizontal" hAlign="end" style={{ gap: '12px', width: '988px' }}>
        <Button label={busy ? '처리 중…' : '재구축'} isDisabled={busy} style={{ height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 12px' }} clickAction={handleRebuild} />
        <Button label={busy ? '처리 중…' : '경과분 정리'} isDisabled={busy} style={{ height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 12px' }} clickAction={handlePurge} />
      </Stack>
    </Stack>
  );
}
