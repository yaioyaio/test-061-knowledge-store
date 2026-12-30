/**
 * 리포트 화면의 빈 응답 방어 테스트 (지시 52).
 * 확인: 리포트 응답이 {} 이거나 배열 칸이 빠져도 죽지 않는다, 미처리 오류 0건.
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ReportPage from './page';
import { fatalErrors, watchUnhandledErrors } from '@/src/test-utils/unhandled';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => routerStub }));

/** 리포트 경로에만 답하는 fetch 스텁. */
function stubReport(body: unknown, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/graph/report')) {
        return new Response(JSON.stringify(body), {
          status,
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

describe('리포트 화면 — 빈 응답도 죽지 않는다 (지시 52)', () => {
  it('응답이 완전히 비어 있어도 안내를 찍고 화면은 산다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubReport({});
      render(<ReportPage />);

      await waitFor(() => expect(screen.getByText('그래프 리포트 대시보드')).toBeInTheDocument());
      expect(screen.getByText('리포트를 불러오지 못했습니다.')).toBeInTheDocument();

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('배열 칸이 전부 빠져도 렌더링된다 (빈 목록으로)', async () => {
    const watch = watchUnhandledErrors();
    try {
      // 칸 이름만 있고 배열이 없다 — 정규화가 빈 배열로 만든다.
      stubReport({ keyConcepts: null, subsystems: 'x', meta: {} });
      render(<ReportPage />);

      await waitFor(() => expect(screen.getByText('그래프 리포트 대시보드')).toBeInTheDocument());
      // 죽지 않고 빈 목록 영역이 보인다 — 지시 335 7: 추천 질문은 «추천 질문은 아직…»
      // 안내 대신 목업 예시 4개(목 자료)가 보인다.
      expect(screen.getByText('· 스토어 분할 규칙에 의존하는 심볼 중 테스트는 없는 것은?')).toBeInTheDocument();
      expect(screen.getByText('· 스토어 분할 규칙에 의존하는 심볼 중 테스트는 없는 것은?').getAttribute('data-mock')).toBe('true');
      expect(screen.queryByText('리포트를 불러오지 못했습니다.')).not.toBeInTheDocument();

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('문자열인 항목이 섞여도 목록은 문자열만 남긴다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubReport({
        keyConcepts: ['개념A', 1, null],
        subsystems: [],
        surprisingLinks: [],
        questions: [],
        meta: { bucketCount: 2 },
      });
      render(<ReportPage />);

      await waitFor(() => expect(screen.getByText('개념A')).toBeInTheDocument());
      // 숫자·null 항목은 목록에 없다.
      expect(screen.queryByText('1')).not.toBeInTheDocument();

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('응답이 문자열이어도 죽지 않는다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubReport('리포트 없음');
      render(<ReportPage />);

      await waitFor(() => expect(screen.getByText('그래프 리포트 대시보드')).toBeInTheDocument());
      expect(screen.getByText('리포트를 불러오지 못했습니다.')).toBeInTheDocument();

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });
});