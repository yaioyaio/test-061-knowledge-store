/**
 * 알림 화면 컴포넌트 테스트 (지시 29).
 * 미읽음 수 표시와 severity action-required 강조를 검증한다.
 * fetch 는 전부 가짜. 지시 6: 화면에 severity 강조가 없어 제품 코드를 고쳤다
 * (action-required 항목에 "조치 필요" 배지 추가).
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import NotificationsPage from '../../app/notifications/page';
import { formatDateTime } from '@/src/lib/datetime';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** fetch 스텁 — 경로별 응답을 정한다. 구체적 경로를 먼저 둔다. */
function stubFetch(routes: Record<string, { status: number; body: unknown }>) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [path, res] of Object.entries(routes)) {
      if (url.includes(path)) {
        if (res.status === 204) {
          return new Response(null, { status: 204 });
        }
        return new Response(JSON.stringify(res.body), {
          status: res.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    return new Response(JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

function notif(id: string, severity: string, read: boolean) {
  return {
    id,
    severity,
    title: `알림 ${id}`,
    read,
    createdAt: '2026-12-28T00:00:00Z',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('알림 화면', () => {
  it('읽지 않은 수를 배지로 표시한다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 3 } },
      '/notifications?': {
        status: 200,
        body: { items: [notif('n1', 'info', false)], count: 1 },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('읽지 않음 (3)')).toBeInTheDocument());
  });

  it('severity 가 action-required 인 항목만 "조치 필요" 배지로 강조한다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': {
        status: 200,
        body: {
          items: [
            notif('n1', 'action-required', true),
            notif('n2', 'info', true),
          ],
          count: 2,
        },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    // action-required 만 강조 — 배지는 1개뿐이다.
    const badges = screen.getAllByText('조치 필요');
    expect(badges).toHaveLength(1);
    expect(screen.getByText('알림 n2').parentElement).not.toHaveTextContent('조치 필요');
  });

  it('읽음 클릭 시 해당 알림의 읽음 처리 경로를 호출한다', async () => {
    const fn = stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': {
        status: 200,
        body: { items: [notif('n1', 'info', false)], count: 1 },
      },
      '/read': { status: 204, body: null },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('읽음')).toBeInTheDocument());

    fireEvent.click(screen.getByText('읽음'));

    await waitFor(() => {
      const calls = fn.mock.calls.map((c) => String(c[0]));
      expect(calls.some((u) => u.includes('/notifications/n1/read'))).toBe(true);
    });
    // 읽음 처리 후 배지가 줄어든다.
    await waitFor(() => expect(screen.queryByText('미읽음 1')).not.toBeInTheDocument());
  });
});

// 지시 39 H5: 재구축(R-NTF-3)과 경과분 정리(R-NTF-4).
describe('재구축 · 경과분 정리 (지시 39)', () => {
  it('재구축 확인 후 POST /notifications/rebuild 가 나가고 결과를 표시한다', async () => {
    const fn = stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications/rebuild': { status: 200, body: { scanned: 7, created: 2, skipped: 5 } },
      '/notifications?': { status: 200, body: { items: [], count: 0 } },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());

    fireEvent.click(screen.getByText('재구축'));

    await waitFor(() => {
      const post = fn.mock.calls
        .map((c) => String(c[0]))
        .some((u) => u.includes('/notifications/rebuild'));
      expect(post).toBe(true);
    });
    await waitFor(() =>
      expect(screen.getByText(/원천 7건 스캔 · 새로 생성 2건 · 건너뜀 5건/)).toBeInTheDocument(),
    );
  });

  it('재구축 확인을 취소하면 호출하지 않는다', async () => {
    const fn = stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': { status: 200, body: { items: [], count: 0 } },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());

    fireEvent.click(screen.getByText('재구축'));

    const rebuild = fn.mock.calls.filter((c) => String(c[0]).includes('/rebuild'));
    expect(rebuild).toHaveLength(0);
  });

  it('경과분 정리 — 확인 후 DELETE /notifications/purge, 삭제 수를 표시한다', async () => {
    const fn = stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications/purge': { status: 200, body: { purged: 3 } },
      '/notifications?': { status: 200, body: { items: [], count: 0 } },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('경과분 정리')).toBeInTheDocument());

    fireEvent.click(screen.getByText('경과분 정리'));

    await waitFor(() => {
      const del = fn.mock.calls
        .map((c) => String(c[0]))
        .some((u) => u.includes('/notifications/purge'));
      expect(del).toBe(true);
    });
    await waitFor(() =>
      expect(screen.getByText('경과분 3건 정리')).toBeInTheDocument(),
    );
  });
});

// ── 지시 154 다: 이동 대상 화면 링크와 만료 시각 ────────────────────────────

describe('알림 항목의 이동 링크와 만료 시각', () => {
  function item(extra: Record<string, unknown>) {
    return { ...notif('n1', 'info', true), ...extra };
  }

  it('targetScreen 이 표에 있는 값이면 그 화면으로 가는 링크가 있다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': {
        status: 200,
        body: { items: [item({ targetScreen: '/review' })], count: 1 },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());

    const link = screen.getByRole('link', { name: '검수 큐 열기 →' });
    expect(link).toHaveAttribute('href', '/review');
  });

  it('표에 없는 targetScreen 이면 링크를 그리지 않는다 (추측한 경로로 보내지 않는다)', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': {
        status: 200,
        body: { items: [item({ targetScreen: 'review-queue' })], count: 1 },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    // 명세 예문의 표기('review-queue')는 서버가 쓰는 값이 아니다 — 값만 보여 준다.
    expect(screen.getByText('review-queue')).toBeInTheDocument();
  });

  it('targetScreen 이 없으면 링크도 만료 시각도 없다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': {
        status: 200,
        body: { items: [notif('n1', 'info', true)], count: 1 },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByText(/^만료:/)).not.toBeInTheDocument();
  });

  it('expiresAt 이 있으면 만료 시각이 보인다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': {
        status: 200,
        body: { items: [item({ expiresAt: '2027-01-25T09:14:03Z' })], count: 1 },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());

    expect(
      screen.getByText('만료: ' + formatDateTime('2027-01-25T09:14:03Z')),
    ).toBeInTheDocument();
  });
});

describe('지시 164 Q', () => {
  it('필터와 버튼 한 번씩, 정책 제목이 있다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'action-required', false), notif('n2', 'info', true)], count: 2 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    expect(screen.getByText('알림 정책 (N11 반영)')).toBeInTheDocument();
    expect(screen.getAllByText('모두 읽음').length).toBe(1);
    expect(screen.getAllByText('재구축').length).toBe(1);
    expect(screen.getAllByText('경과분 정리').length).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: '필요 조치 (1)' }));
    expect(screen.getByText('알림 n1')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('알림 n2')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /읽지 않음/ }));
    await waitFor(() => expect(screen.queryByText('알림 n2')).not.toBeInTheDocument());
    expect(screen.getByText('알림 n1')).toBeInTheDocument();
  });
});

describe('지시 240 — 필요 조치 건수', () => {
  it('action-required 2건이면 필요 조치 (2)', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'action-required', false), notif('n2', 'action-required', false), notif('n3', 'info', true)], count: 3 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '필요 조치 (2)' })).toBeInTheDocument());
  });
  it('action-required 0건이면 필요 조치 (0)', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', true)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '필요 조치 (0)' })).toBeInTheDocument());
  });
});
