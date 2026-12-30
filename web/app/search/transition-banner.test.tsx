/**
 * 전환 중 배너 테스트 (지시 34 화면 25).
 * 지시 34 요구: transitioning 이 true 면 배너 표시, false 면 배너 없음.
 * 검색 화면을 렌더하고 검색 응답의 meta.transitioning 으로 분기를 검증한다.
 * fetch 는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SearchPage from './page';

// 검색 화면이 결과 행 링크로 useRouter를 쓰게 되어 모의한다 (지시 35 진입 링크).
const pushMock = vi.fn();
const routerStub = { replace: vi.fn(), push: pushMock, refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** 검색 응답 스텁 — meta.transitioning 으로 배너 분기를 정한다. */
function stubSearch(transitioning: boolean) {
  const fn = vi.fn(async () =>
    new Response(
      JSON.stringify({
        items: [],
        nextCursor: null,
        hasMore: false,
        meta: {
          storesQueried: 1,
          tookMs: 5,
          excludedAmbiguous: 0,
          transitioning,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ),
  );
  global.fetch = fn;
  return fn;
}

describe('전환 중 배너 (25)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('meta.transitioning 이 true 면 배너를 표시한다', async () => {
    stubSearch(true);
    render(<SearchPage />);

    fireEvent.change(screen.getByLabelText('검색어'), {
      target: { value: '스토어' },
    });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));

    await waitFor(() => {
      expect(
        screen.getByText('통합 모드 전환 진행 중 — 검색 결과가 부분적일 수 있습니다 (R-INT-4)'),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByText(/물리적 병합 완료 전까지 논리\/물리 모드 결과를 병합하지 않습니다/),
    ).toBeInTheDocument();
  });

  it('meta.transitioning 이 false 면 배너가 없다', async () => {
    stubSearch(false);
    render(<SearchPage />);

    fireEvent.change(screen.getByLabelText('검색어'), {
      target: { value: '스토어' },
    });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));

    await waitFor(() => {
      // 지시 334 8: «결과 0건» 글은 내렸다 — 검색 완료를 실제 스토어 문구로 확인한다.
      expect(screen.getByText('스토어 1개 쿼리 · 5ms')).toBeInTheDocument();
    });
    expect(
      screen.queryByText(/통합 모드 전환 진행 중/),
    ).not.toBeInTheDocument();
  });

  it('스토어 잠김(502 store-busy)이면 스토어 문구를 보여 준다 (지시 65 D-51)', async () => {
    const fn = vi.fn(async () =>
      new Response(
        JSON.stringify({
          type: 'https://knowledge-studio.dev/errors/store-busy',
          title: '스토어 사용 중',
          status: 502,
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    global.fetch = fn;
    render(<SearchPage />);

    fireEvent.change(screen.getByLabelText('검색어'), {
      target: { value: '스토어' },
    });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));

    await waitFor(() =>
      expect(
        screen.getByRole('alert'),
      ).toHaveTextContent('그래프 스토어가 다른 작업을 처리 중입니다. 잠시 뒤 다시 시도하세요.'),
    );
  });
});
