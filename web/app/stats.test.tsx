/**
 * 홈 화면 테스트 (지시 29 통계 · 지시 38 G5 버킷 목록).
 * 로딩·오류·빈 상태와 GET /buckets 버킷 목록 연결을 검증한다. fetch 는 전부 가짜.
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import OverviewPage from './page';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));
// next/link 는 단순 앵커로 대체한다.
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

/** fetch 스텁 — 경로별 응답을 정한다. 세션을 먼저 처리해야 하므로 구체적 경로 우선. */
function stubFetch(routes: Record<string, { status: number; body: unknown }>) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    // 버킷 목록은 기본 응답이 있다 — 각 테스트가 필요하면 routes 로 덮어쓴다.
    if (url.includes('/buckets')) {
      const bRes = routes['/buckets'] ?? { status: 200, body: bucketsOk };
      return new Response(JSON.stringify(bRes.body), {
        status: bRes.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    for (const [path, res] of Object.entries(routes)) {
      if (url.includes(path)) {
        if (res.status === 204) return new Response(null, { status: 204 });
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

const session = { authenticated: true, sessionId: 's1', expiresAt: '2027-01-01T00:00:00Z' };

const bucketsOk = {
  items: [
    { id: 'b1', name: '코드 / 프로젝트', ingestMode: 'auto', sortOrder: 1, integrationException: false, state: 'active', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'b2', name: '지식 / 문서', ingestMode: 'semi_auto', sortOrder: 2, integrationException: false, state: 'active', createdAt: '2026-01-01T00:00:00Z' },
  ],
  count: 2,
};

const statsOk = {
  buckets: { total: 3, active: 2 },
  stores: { total: 4, running: 1, available: 3 },
  graph: { nodeCount: 120, edgeCount: 340 },
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('홈 화면 통계', () => {
  it('세션 확인 중에는 로딩 상태를 보여준다', async () => {
    // 세션 응답을 늦춰 로딩 상태를 관찰한다.
    // 버킷 목록 요청은 세션과 무관하게 즉시 답한다 — 세션 응답만 지연시킨다.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/buckets')) {
          return new Response(JSON.stringify(bucketsOk), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Promise<Response>((resolve) => {
          setTimeout(
            () =>
              resolve(
                new Response(JSON.stringify(session), {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                }),
              ),
            50,
          );
        });
      }),
    );
    render(<OverviewPage />);
    expect(screen.getByText('확인 중…')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('개요')).toBeInTheDocument());
  });

  it('통계가 오면 수치를 표시한다', async () => {
    stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': { status: 200, body: statsOk },
    });
    render(<OverviewPage />);
    await waitFor(() =>
      expect(screen.getByText(/버킷: 전체 3 · 활성 2/)).toBeInTheDocument(),
    );
    expect(screen.getByText(/그래프: 노드 120 · 간선 340/)).toBeInTheDocument();
  });

  it('통계 조회가 실패하면 오류를 표시하고 세션 화면은 유지된다', async () => {
    stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': {
        status: 500,
        body: { type: 'about:blank', title: 'Internal', status: 500 },
      },
    });
    render(<OverviewPage />);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('통계를 불러오지 못했습니다.'),
    );
    // 세션 화면 유지 — 개요 제목은 남아 있다.
    expect(screen.getByText('개요')).toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('통계가 0이어도 깨지지 않고 0을 표시한다 (빈 상태)', async () => {
    stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': {
        status: 200,
        body: {
          buckets: { total: 0, active: 0 },
          stores: { total: 0, running: 0, available: 0 },
          graph: { nodeCount: 0, edgeCount: 0 },
        },
      },
    });
    render(<OverviewPage />);
    await waitFor(() =>
      expect(screen.getByText(/버킷: 전체 0 · 활성 0/)).toBeInTheDocument(),
    );
    expect(screen.getByText(/그래프: 노드 0 · 간선 0/)).toBeInTheDocument();
  });
  // ── 지시 38 G5: 버킷 목록은 GET /buckets 로 연결한다 ──

  it('GET /buckets 로 버킷 목록을 보여 준다 (지시 38 G5)', async () => {
    stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': { status: 200, body: statsOk },
    });
    render(<OverviewPage />);

    await waitFor(() => {
      expect(screen.getByText('코드 / 프로젝트')).toBeInTheDocument();
    });
    expect(screen.getByText('지식 / 문서')).toBeInTheDocument();
    // 인제스트 모드는 표기로 변환해 보여 준다.
    expect(screen.getByText(/코드 \/ 프로젝트 · 인제스트 자동/)).toBeInTheDocument();
    expect(screen.getByText(/지식 \/ 문서 · 인제스트 반자동/)).toBeInTheDocument();
  });

  it('버킷이 없으면 그 사실만 알린다 (지어내지 않음)', async () => {
    stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': { status: 200, body: statsOk },
      '/buckets': { status: 200, body: { items: [], count: 0 } },
    });
    render(<OverviewPage />);

    await waitFor(() => {
      expect(screen.getByText('등록된 버킷이 없습니다.')).toBeInTheDocument();
    });
  });

  it('버킷 목록 실패는 버킷 영역에만 알리고 통계는 유지한다 (지시 38 G5)', async () => {
    stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': { status: 200, body: statsOk },
      '/buckets': {
        status: 500,
        body: { type: 'about:blank', title: 'Internal', status: 500 },
      },
    });
    render(<OverviewPage />);

    await waitFor(() =>
      expect(screen.getByText('버킷 목록을 불러오지 못했습니다.')).toBeInTheDocument(),
    );
    // 통계는 별도 요청이라 영향이 없다.
    expect(screen.getByText(/버킷: 전체 3 · 활성 2/)).toBeInTheDocument();
  });

  it('통계 실패와 무관하게 버킷 목록은 보여 준다 (지시 38 G5)', async () => {
    stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': {
        status: 500,
        body: { type: 'about:blank', title: 'Internal', status: 500 },
      },
    });
    render(<OverviewPage />);

    await waitFor(() => {
      expect(screen.getByText('코드 / 프로젝트')).toBeInTheDocument();
    });
    expect(screen.getByText('통계를 불러오지 못했습니다.')).toBeInTheDocument();
  });
});
