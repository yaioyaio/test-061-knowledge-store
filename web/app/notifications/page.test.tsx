/**
 * 알림 화면 컴포넌트 테스트 (지시 29).
 * 미읽음 수 표시와 severity action-required 강조를 검증한다.
 * fetch 는 전부 가짜. 지시 6: 화면에 severity 강조가 없어 제품 코드를 고쳤다
 * (action-required 항목에 "조치 필요" 배지 추가).
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import NotificationsPage from '../../app/notifications/page';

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
    await waitFor(() => expect(screen.getByText('미읽음 3')).toBeInTheDocument());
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
