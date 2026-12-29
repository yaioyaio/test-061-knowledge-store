/**
 * 홈 화면의 빈 응답 방어 테스트 (지시 52).
 *
 * 확인: 통계 응답이 완전히 비어 있어도 화면이 죽지 않고 안내를 찍는다 /
 * 버킷 통계 칸만 없을 때 렌더링이 살아 있다 / 각 단계에서 미처리 오류가
 * 0건이다 (테스트 안에서 감시 — Vitest 설정은 바꾸지 않는다).
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import OverviewPage from './page';
import { fatalErrors, watchUnhandledErrors } from '@/src/test-utils/unhandled';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => routerStub }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const session = { authenticated: true, sessionId: 's1', expiresAt: '2027-01-01T00:00:00Z' };
const bucketsOk = {
  items: [
    { id: 'b1', name: '코드 / 프로젝트', ingestMode: 'auto', sortOrder: 1, integrationException: false, state: 'active', createdAt: '2026-01-01T00:00:00Z' },
  ],
  count: 1,
};
const statsOk = {
  buckets: { total: 3, active: 2 },
  stores: { total: 4, running: 1, available: 3 },
  graph: { nodeCount: 120, edgeCount: 340 },
};

/** 경로별 응답을 정하는 fetch 스텁. 정해지지 않은 경로는 404. */
function stubFetch(routes: Record<string, { status: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/buckets')) {
        const bRes = routes['/buckets'] ?? { status: 200, body: bucketsOk };
        return new Response(JSON.stringify(bRes.body), {
          status: bRes.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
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
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('홈 화면 — 빈 응답도 죽지 않는다 (지시 52)', () => {
  it('통계 응답이 완전히 비어 있어도 안내를 찍고 화면은 산다', async () => {
    const watch = watchUnhandledErrors();
    try {
      // 서버가 빈 객체를 통째로 돌려주는 경우 — 칸이 하나도 없다.
      stubFetch({
        '/auth/session': { status: 200, body: session },
        '/workspace/stats': { status: 200, body: {} },
      });
      render(<OverviewPage />);

      await waitFor(() => expect(screen.getByText('버킷 개요')).toBeInTheDocument());
      // 지어낸 0이 아니라 '불러오지 못했습니다' — 없는 통계를 0 이라 우기지 않는다.
      expect(screen.getByText('통계를 불러오지 못했습니다.')).toBeInTheDocument();
      // 나머지 영역은 살아 있다.
      expect(screen.getByText('자동 인제스트')).toBeInTheDocument();
      // 죽임을 알리는 숫자 줄은 없다.
      expect(screen.queryByText(/버킷: 전체/)).not.toBeInTheDocument();

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('버킷 통계만 빠진 응답도 렌더링된다 (칸 누락은 0)', async () => {
    const watch = watchUnhandledErrors();
    try {
      // stores·graph 통째로 없음 — 칸 누락이라 0으로 본다 (지시 52 규칙).
      stubFetch({
        '/auth/session': { status: 200, body: session },
        '/workspace/stats': { status: 200, body: { buckets: { total: 3, active: 2 } } },
      });
      render(<OverviewPage />);

      await waitFor(() =>
        expect(screen.getByText(/그래프: 노드 0 · 간선 0/)).toBeInTheDocument(),
      );
      // 없는 칸은 0 — 화면이 죽지 않는다.
      expect(screen.getByText(/그래프: 노드 0 · 간선 0/)).toBeInTheDocument();
      expect(screen.getByText(/그래프: 노드 0 · 간선 0/)).toBeInTheDocument();
      // 안내를 찍지 않는다 — 응답은 왔다.
      expect(screen.queryByText('통계를 불러오지 못했습니다.')).not.toBeInTheDocument();

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('통계 응답이 숫자가 아닌 값이어도 죽지 않는다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubFetch({
        '/auth/session': { status: 200, body: session },
        '/workspace/stats': { status: 200, body: '통계 없음' },
      });
      render(<OverviewPage />);

      await waitFor(() => expect(screen.getByText('버킷 개요')).toBeInTheDocument());
      expect(screen.getByText('통계를 불러오지 못했습니다.')).toBeInTheDocument();

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('버킷 목록 응답이 빈 객체여도 죽지 않는다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubFetch({
        '/auth/session': { status: 200, body: session },
        '/workspace/stats': { status: 200, body: statsOk },
        '/buckets': { status: 200, body: {} },
      });
      render(<OverviewPage />);

      await waitFor(() => expect(screen.getByText('버킷 개요')).toBeInTheDocument());
      // 버킷 목록만 빈 상태 안내 — 화면은 산다.
      expect(screen.getByText('메타데이터(레이블)로 생성 · 재배치 가능')).toBeInTheDocument();
      expect(screen.getByText(/그래프: 노드 120 · 간선 340/)).toBeInTheDocument();

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('전 응답이 빈 객체여도 화면은 산다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubFetch({
        '/auth/session': { status: 200, body: session },
        '/workspace/stats': { status: 200, body: {} },
        '/buckets': { status: 200, body: {} },
      });
      render(<OverviewPage />);

      await waitFor(() => expect(screen.getByText('버킷 개요')).toBeInTheDocument());
      expect(screen.getByText('통계를 불러오지 못했습니다.')).toBeInTheDocument();
      expect(screen.getByText('메타데이터(레이블)로 생성 · 재배치 가능')).toBeInTheDocument();

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });
});