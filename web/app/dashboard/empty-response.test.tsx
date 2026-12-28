/**
 * 버킷 대시보드 화면의 빈 응답 방어 테스트 (지시 52).
 * 확인: 버킷 통계 응답이 {} 이거나 중첩 칸(ingest·review·graph)이 빠져도
 * 죽지 않는다 / 응답이 없으면 0 을 찍지 않고 안내를 찍는다 / 미처리 오류 0건.
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import BucketDashboardPage from './page';
import { fatalErrors, watchUnhandledErrors } from '@/src/test-utils/unhandled';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => routerStub }));

const bucketList = {
  items: [
    { id: 'bkt-TEST0000000000000001', name: '코드 버킷', ingestMode: 'auto', sortOrder: 1, integrationException: false, state: 'active', createdAt: '2026-01-01T00:00:00Z' },
  ],
  count: 1,
};

/** 버킷 경로에 답하는 fetch 스텁 — 목록과 통계를 따로 정한다. */
function stubBucket(statsBody: unknown, listBody: unknown = bucketList) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/stats')) {
        return new Response(JSON.stringify(statsBody), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/buckets')) {
        return new Response(JSON.stringify(listBody), {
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

describe('버킷 대시보드 — 빈 응답도 죽지 않는다 (지시 52)', () => {
  it('통계 응답이 완전히 비어 있어도 0 을 찍지 않고 안내를 찍는다', async () => {
    const watch = watchUnhandledErrors();
    try {
      // 없는 통계를 0 이라 우이면 '전체 0건'이라는 지어낸 값이 된다.
      stubBucket({});
      render(<BucketDashboardPage />);

      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument());
      await waitFor(() =>
        expect(screen.getByText('버킷 통계를 불러오지 못했습니다.')).toBeInTheDocument(),
      );
      // 지어낸 0건 줄은 없다.
      expect(document.body.textContent).not.toContain('건');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('중첩 칸이 빠져도 렌더링된다 (칸 누락은 0)', async () => {
    const watch = watchUnhandledErrors();
    try {
      // 버킷 ID·이름만 있고 ingest·review 통째로 없음 — 칸 누락이라 0으로 본다.
      stubBucket({ bucketId: 'bkt-TEST0000000000000001', name: '코드 버킷', state: 'active' });
      render(<BucketDashboardPage />);

      await waitFor(() => expect(screen.getByText('코드 버킷')).toBeInTheDocument());
      // 인제스트·검수 칸은 0으로 보인다 — 죽지 않고 안내를지도 않는다.
      await waitFor(() =>
        expect(screen.getByText(/전체 0건 · 대기 0건/)).toBeInTheDocument(),
      );
      expect(screen.queryByText('버킷 통계를 불러오지 못했습니다.')).not.toBeInTheDocument();

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('중첩 칸에 형이 다른 값이 있어도 죽지 않는다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubBucket({
        bucketId: 'bkt-TEST0000000000000001',
        name: '코드 버킷',
        state: 'active',
        ingest: '많음',
        review: null,
        graph: { available: '예' },
      });
      render(<BucketDashboardPage />);

      await waitFor(() => expect(screen.getByText('코드 버킷')).toBeInTheDocument());
      expect(document.body.textContent).not.toContain('undefined');
      expect(document.body.textContent).not.toContain('NaN');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('버킷 목록 응답이 빈 객체여도 죽지 않는다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubBucket(
        { bucketId: 'bkt-TEST', name: '코드 버킷', state: 'active' },
        {},
      );
      render(<BucketDashboardPage />);

      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument());
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });
});