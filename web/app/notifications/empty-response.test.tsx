/**
 * 알림 화면의 빈 응답 방어 테스트 (지시 52).
 * 확인: 알림 목록 응답이 {} 이거나 항목 칸이 빠져도 죽지 않는다, 미처리 오류 0건.
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import NotificationPage from './page';
import { fatalErrors, watchUnhandledErrors } from '@/src/test-utils/unhandled';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => routerStub }));

/** 알림 경로에 답하는 fetch 스텁. */
function stubNotifications(body: unknown, unreadBody: unknown = { count: 0 }) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/notifications/unread-count')) {
        return new Response(JSON.stringify(unreadBody), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/notifications')) {
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      );
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('알림 화면 — 빈 응답도 죽지 않는다 (지시 52)', () => {
  it('응답이 완전히 비어 있어도 빈 목록 안내', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubNotifications({});
      render(<NotificationPage />);

      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument());
      // 칸이 없어 죽지 않는다 — 본문에 'undefined' 가 새지 않는다.
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('항목 칸이 빠져도 렌더링된다 (빈 값으로)', async () => {
    const watch = watchUnhandledErrors();
    try {
      // 항목에 severity·title·read 가 없다 — 정규화가 빈 값·false 로 채운다.
      stubNotifications({ items: [{}], count: 1 });
      render(<NotificationPage />);

      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument());
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('items 가 배열이 아니어도 빈 목록', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubNotifications({ items: 5, count: 0 });
      render(<NotificationPage />);

      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument());
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('미읽음 수 칸이 없어도 0으로 보인다 (죽지 않음)', async () => {
    const watch = watchUnhandledErrors();
    try {
      // 목록은 정상이나 미읽음 수 응답이 빈 객체 — count 칸이 없다.
      stubNotifications(
        { items: [{ id: 'n1', severity: 'info', title: '알림', read: false, createdAt: '2026-01-01T00:00:00Z' }], count: 1 },
        {},
      );
      render(<NotificationPage />);

      // 목록 항목이 보인다 (제목이 두 곳에 안 뜨게 첫 항목만 확인).
      await waitFor(() => expect(screen.getAllByText('알림').length).toBeGreaterThan(0));
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });
});