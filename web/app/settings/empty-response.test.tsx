/**
 * 설정 화면의 빈 응답 방어 테스트 (지시 52).
 * 확인: 설정 응답이 {} 이거나 중첩 칸(llmBackend·notifications·session)이
 * 빠져도 죽지 않는다, 미처리 오류 0건.
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import SettingsPage from './page';
import { fatalErrors, watchUnhandledErrors } from '@/src/test-utils/unhandled';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => routerStub }));

/** 설정 경로에 답하는 fetch 스텁. */
function stubSettings(body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/settings')) {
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

describe('설정 화면 — 빈 응답도 죽지 않는다 (지시 52)', () => {
  it('응답이 완전히 비어 있어도 안내를 찍고 화면은 산다', async () => {
    const watch = watchUnhandledErrors();
    try {
      // 설정 칸이 하나도 없다 — 없는 보관 기간을 0 이라 우기지 않고 안내를 찍는다.
      stubSettings({});
      render(<SettingsPage />);

      await waitFor(() =>
        expect(screen.getByText('설정을 불러오지 못했습니다.')).toBeInTheDocument(),
      );
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('중첩 칸이 빠져도 렌더링된다 (빈 값으로)', async () => {
    const watch = watchUnhandledErrors();
    try {
      // llmBackend·notifications·session 통째로 없음 — 정규화가 빈 값으로 채운다.
      stubSettings({ integrationMode: 'logical' });
      render(<SettingsPage />);

      await waitFor(() => expect(screen.getByText('logical')).toBeInTheDocument());
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('중첩 칸에 형이 다른 값이 있어도 죽지 않는다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubSettings({
        integrationMode: 'logical',
        llmBackend: '사용 안 함',
        notifications: { retentionDays: '서른' },
        session: null,
      });
      render(<SettingsPage />);

      await waitFor(() => expect(screen.getByText('logical')).toBeInTheDocument());
      expect(document.body.textContent).not.toContain('undefined');
      expect(document.body.textContent).not.toContain('NaN');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('응답이 배열이어도 죽지 않고 안내를 찍는다', async () => {
    const watch = watchUnhandledErrors();
    try {
      // 배열은 설정 객체가 아니다 — 정규화가 null 을 주고 화면은 안내를 찍는다.
      stubSettings([]);
      render(<SettingsPage />);

      await waitFor(() =>
        expect(screen.getByText('설정을 불러오지 못했습니다.')).toBeInTheDocument(),
      );
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });
});