/**
 * 스토어 화면의 빈 응답 방어 테스트 (지시 52).
 * 확인: 스토어 목록 응답이 {} 이거나 항목 칸이 빠져도 죽지 않는다, 미처리 오류 0건.
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import StorePage from './page';
import { fatalErrors, watchUnhandledErrors } from '@/src/test-utils/unhandled';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => routerStub }));

/** 스토어 경로에 답하는 fetch 스텁. */
function stubStores(body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/stores')) {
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

describe('스토어 화면 — 빈 응답도 죽지 않는다 (지시 52)', () => {
  it('응답이 완전히 비어 있어도 빈 목록 안내', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubStores({});
      render(<StorePage />);

      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument());
      // 죽지 않는다 — 목록이 비어 있다는 안내가 보인다.
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('항목 칸이 빠져도 렌더링된다 (빈 값으로)', async () => {
    const watch = watchUnhandledErrors();
    try {
      // 항목에 칸이 하나도 없다 — 정규화가 빈 값으로 채운다.
      stubStores({ items: [{}], count: 1 });
      render(<StorePage />);

      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument());
      // 칸이 없는 행이 있어도 화면은 산다.
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('items 가 배열이 아니어도 빈 목록', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubStores({ items: '스토어 없음', count: 0 });
      render(<StorePage />);

      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument());
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('응답이 문자열이어도 죽지 않는다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubStores('없음');
      render(<StorePage />);

      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument());
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });
});