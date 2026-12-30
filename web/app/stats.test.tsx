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
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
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
  return { fn, calls };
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
    await waitFor(() => expect(screen.getByText('버킷 개요')).toBeInTheDocument());
  });

  it('통계가 오면 수치를 표시한다', async () => {
    stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': { status: 200, body: statsOk },
    });
    render(<OverviewPage />);
    await waitFor(() =>
      expect(screen.getByText(/그래프: 노드 120 · 간선 340/)).toBeInTheDocument(),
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
    expect(screen.getByText('버킷 개요')).toBeInTheDocument();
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
      expect(screen.getByText(/그래프: 노드 0 · 간선 0/)).toBeInTheDocument(),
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
      expect(screen.getByText('자동 인제스트')).toBeInTheDocument();
    });
    expect(screen.getByText('반자동')).toBeInTheDocument();
    // 인제스트 모드는 표기로 변환해 보여 준다.
    expect(screen.getByText('자동 인제스트')).toBeInTheDocument();
    expect(screen.getByText('반자동')).toBeInTheDocument();
  });

  it('버킷이 없으면 그 사실만 알린다 (지어내지 않음)', async () => {
    stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': { status: 200, body: statsOk },
      '/buckets': { status: 200, body: { items: [], count: 0 } },
    });
    render(<OverviewPage />);

    await waitFor(() => {
      expect(screen.getByText('메타데이터(레이블)로 생성 · 재배치 가능')).toBeInTheDocument();
    });
    // 지시 40 — 버킷 0개 상태에 온보딩 마법사 진입 링크가 보인다.
    expect(
      screen.getByText('온보딩 마법사 열기 (워크스페이스 → 첫 버킷)'),
    ).toBeInTheDocument();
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
    expect(screen.getByText(/그래프: 노드 120 · 간선 340/)).toBeInTheDocument();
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
      expect(screen.getByText('자동 인제스트')).toBeInTheDocument();
    });
    expect(screen.getByText('통계를 불러오지 못했습니다.')).toBeInTheDocument();
  });
});

// 지시 39 H8: 워크스페이스 조회·이름 편집 (GET/PATCH /workspace).
describe('홈 화면 — 워크스페이스 편집 (지시 39 H8)', () => {
  it('워크스페이스 정보와 이름 편집 칸을 표시한다', async () => {
    stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': {
        status: 200,
        body: {
          buckets: { total: 3, active: 2 },
          stores: { total: 2, running: 1, available: 2 },
          graph: { nodeCount: 10, edgeCount: 20 },
        },
      },
      '/workspace/integration-mode': { status: 200, body: { mode: 'logical' } },
      '/workspace': {
        status: 200,
        body: { id: 'ws-1', name: '내 워크스페이스', integrationMode: 'logical' },
      },
    });
    render(<OverviewPage />);

    await waitFor(() => expect(screen.getByText('워크스페이스')).toBeInTheDocument());
    expect(screen.getByLabelText('이름')).toHaveValue('내 워크스페이스');
    expect(screen.getByText('통합 모드: 논리적')).toBeInTheDocument();
  });

  it('이름 저장 시 PATCH /workspace 가 이름 본문으로 나간다', async () => {
    const { calls } = stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': {
        status: 200,
        body: {
          buckets: { total: 3, active: 2 },
          stores: { total: 2, running: 1, available: 2 },
          graph: { nodeCount: 10, edgeCount: 20 },
        },
      },
      '/workspace/integration-mode': { status: 200, body: { mode: 'logical' } },
      '/workspace': {
        status: 200,
        body: { id: 'ws-1', name: '내 워크스페이스', integrationMode: 'logical' },
      },
    });
    render(<OverviewPage />);

    await waitFor(() => expect(screen.getByLabelText('이름')).toBeInTheDocument());

    const { fireEvent } = await import('@testing-library/react');
    const nameInput = screen.getByLabelText('이름') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: '새 이름' } });
    fireEvent.click(screen.getByText('저장'));

    await waitFor(() => {
      const patch = calls.some((c) => c.init?.method === 'PATCH');
      expect(patch).toBe(true);
    });
    // PATCH 본문은 이름만 담는다 (서버가 받는 필드).
    const patchCall = calls.find((c) => c.init?.method === 'PATCH');
    expect(JSON.parse(String(patchCall?.init?.body))).toEqual({ name: '새 이름' });
  });

  it('워크스페이스 조회 실패해도 화면은 동작한다', async () => {
    stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': {
        status: 200,
        body: {
          buckets: { total: 3, active: 2 },
          stores: { total: 2, running: 1, available: 2 },
          graph: { nodeCount: 10, edgeCount: 20 },
        },
      },
      '/workspace/integration-mode': { status: 200, body: { mode: 'logical' } },
      '/workspace': {
        status: 500,
        body: { type: 'about:blank', title: 'Internal', status: 500 },
      },
    });
    render(<OverviewPage />);

    await waitFor(() => expect(screen.getByText('자동 인제스트')).toBeInTheDocument());
    // 워크스페이스 칸은 나타나지 않는다 — 조회 실패를 조용히 둔다.
    expect(screen.queryByText('통합 모드: 논리적')).not.toBeInTheDocument();
  });

  // 지시 49 P2: 서버가 이름 필드를 생략해도 홈이 죽지 않는다.
  it('이름 없는 워크스페이스 응답에도 홈이 렌더링되고 저장 버튼은 비활성이다 (지시 49 P2)', async () => {
    stubFetch({
      '/auth/session': { status: 200, body: session },
      '/workspace/stats': {
        status: 200,
        body: {
          buckets: { total: 3, active: 2 },
          stores: { total: 2, running: 1, available: 2 },
          graph: { nodeCount: 10, edgeCount: 20 },
        },
      },
      '/workspace/integration-mode': { status: 200, body: { mode: 'logical' } },
      // name 필드 자체가 없다 — 서버가 빈 이름을 생략하는 경우.
      '/workspace': {
        status: 200,
        body: { id: 'ws-1', integrationMode: 'logical' },
      },
    });
    render(<OverviewPage />);

    // 화면이 살아 있다 — 제목·버킷 목록·워크스페이스 칸이 모두 보인다.
    await waitFor(() => expect(screen.getByText('버킷 개요')).toBeInTheDocument());
    expect(screen.getByText('자동 인제스트')).toBeInTheDocument();
    expect(screen.getByText('워크스페이스')).toBeInTheDocument();

    // 이름 칸은 빈 값이고, 저장 버튼은 비활성이다 (빈 이름은 저장하지 않는다).
    // Astryx Button은 aria-disabled로 알린다 (네이티브 disabled 아님).
    expect(screen.getByLabelText('이름')).toHaveValue('');
    expect(screen.getByText('저장').closest('button')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});

describe('화면 01 목업 (지시 130)', () => {
  const threeBuckets = {
    items: [
      { id: 'b1', name: '코드 / 프로젝트', ingestMode: 'auto', sortOrder: 1, integrationException: false, state: 'active', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'b2', name: '지식 / 문서', ingestMode: 'semi_auto', sortOrder: 2, integrationException: false, state: 'active', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'b3', name: '개인 노트', ingestMode: 'manual', sortOrder: 3, integrationException: false, state: 'active', createdAt: '2026-01-01T00:00:00Z' },
    ],
    count: 3,
  };
  it('제목 버킷 개요와 부제가 나온다', async () => {
    stubFetch({ '/auth/session': { status: 200, body: session }, '/workspace/stats': { status: 200, body: statsOk }, '/workspace': { status: 200, body: { id: 'ws', name: '워크스페이스', integrationMode: 'logical' } }, '/buckets': { status: 200, body: threeBuckets } });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('버킷 개요')).toBeInTheDocument());
    expect(screen.getByText('버킷 = 스토어 = 프로세스 (1:1:1) · 프로젝트당 Relate 스토어 1개')).toBeInTheDocument();
  });
  it('버킷 3개면 카드 3장이 나오고 알약이 있다', async () => {
    stubFetch({ '/auth/session': { status: 200, body: session }, '/workspace/stats': { status: 200, body: statsOk }, '/workspace': { status: 200, body: { id: 'ws', name: '워크스페이스', integrationMode: 'logical' } }, '/buckets': { status: 200, body: threeBuckets } });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('자동 인제스트')).toBeInTheDocument());
    expect(screen.getByText('반자동')).toBeInTheDocument();
    expect(screen.getByText('수동')).toBeInTheDocument();
  });
  it('+ 버킷 추가 카드가 /buckets 를 가리킨다', async () => {
    stubFetch({ '/auth/session': { status: 200, body: session }, '/workspace/stats': { status: 200, body: statsOk }, '/workspace': { status: 200, body: { id: 'ws', name: '워크스페이스', integrationMode: 'logical' } }, '/buckets': { status: 200, body: threeBuckets } });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('메타데이터(레이블)로 생성 · 재배치 가능')).toBeInTheDocument());
    expect(screen.getByText('메타데이터(레이블)로 생성 · 재배치 가능').closest('a')?.getAttribute('href')).toBe('/buckets');
  });
  it('버킷 0개면 목업 예시 카드 3장이 목 자료로 나온다 (지시 315·328)', async () => {
    stubFetch({ '/auth/session': { status: 200, body: session }, '/workspace/stats': { status: 200, body: statsOk }, '/workspace': { status: 200, body: { id: 'ws', name: '워크스페이스', integrationMode: 'logical' } }, '/buckets': { status: 200, body: { items: [], count: 0 } } });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('메타데이터(레이블)로 생성 · 재배치 가능')).toBeInTheDocument());
    // 예전 확인 «자동 인제스트 부재»는 지시 328方针(목업 디자인 전부 복제)과 정면
    // 어긋나 새 방침대로 교체 — 빈 상태에 목업 예시 카드가 목 자료로 보인다.
    const pill = screen.getByText('자동 인제스트');
    expect(pill.getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('코드 / 프로젝트').getAttribute('data-mock')).toBe('true');
    expect(document.querySelectorAll('[data-mock="true"]').length).toBeGreaterThanOrEqual(3);
  });
});
