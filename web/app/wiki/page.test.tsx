/**
 * 위키 화면 컴포넌트 테스트 (지시 39 H7).
 * 위키 전체 재생성(POST /wiki/generate)의 버튼·결과 표시를 검증한다.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import WikiPage from './page';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** fetch 스텁 — 경로별 응답을 정하고 호출을 기록한다. */
function stubFetch(routes: Record<string, { status: number; body: unknown }>) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    for (const [path, res] of Object.entries(routes)) {
      if (url.includes(path)) {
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
  return { fn, calls };
}

const pageList = {
  items: [{ slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }],
  count: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('위키 화면 (지시 39 H7)', () => {
  it('페이지 목록과 재생성 버튼을 표시한다', async () => {
    stubFetch({
      '/wiki/pages': { status: 200, body: pageList },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('스토어 분할 규칙')).toBeInTheDocument());
    expect(screen.getByText('위키 전체 재생성')).toBeInTheDocument();
  });

  it('재생성 클릭 시 POST /wiki/generate 가 나가고 생성 수를 표시한다', async () => {
    const { calls } = stubFetch({
      '/wiki/generate': { status: 200, body: { generated: 5, pages: [], meta: {} } },
      '/wiki/pages': { status: 200, body: pageList },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('위키 전체 재생성')).toBeInTheDocument());

    fireEvent.click(screen.getByText('위키 전체 재생성'));

    await waitFor(() => {
      const post = calls.find((u) => u.includes('/wiki/generate'));
      expect(post).toBeTruthy();
    });
    await waitFor(() => expect(screen.getByText('생성 5건')).toBeInTheDocument());
  });

  it('생성 실패(503) — 서버 detail 을 표시한다', async () => {
    stubFetch({
      '/wiki/generate': {
        status: 503,
        body: {
          type: 'about:blank',
          title: 'store-unavailable',
          status: 503,
          detail: '그래프 스토어 미연동 — 위키를 생성할 수 없습니다.',
        },
      },
      '/wiki/pages': { status: 200, body: pageList },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('위키 전체 재생성')).toBeInTheDocument());

    fireEvent.click(screen.getByText('위키 전체 재생성'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('그래프 스토어 미연동'),
    );
  });
});

describe('지시 172 V', () => {
  it('재생성 버튼 한 번, 고른 행 aria-current, 정책 제목', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: pageList } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('스토어 분할 규칙')).toBeInTheDocument());
    expect(screen.getAllByText('위키 전체 재생성').length).toBe(1);
    expect(screen.getByText('위키 정책')).toBeInTheDocument();
    fireEvent.click(screen.getByText('스토어 분할 규칙'));
    await waitFor(() => expect(screen.getByText('페이지 본문')).toBeInTheDocument());
    const row = screen.getAllByText('스토어 분할 규칙')[0];
    expect(row.closest('button')).toHaveAttribute('aria-current', 'true');
  });
});
