/**
 * 검수 큐 화면 컴포넌트 테스트 (지시 29).
 * fetch 는 전부 가짜로 대체 — 실제 서버·네트워크 호출 금지.
 * next/navigation 은 vi.mock 으로 대체한다.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ReviewQueuePage from '../../app/review/page';

// next/navigation 모의 — useRouter 는 항상 같은 객체를 반환해야 한다.
// (페이지의 useEffect 의존성이 라우터라, 매 렌더 새 객체면 무한 재로드가 된다.)
const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** fetch 스텁 — 경로별 응답을 정한다. */
function stubFetch(routes: Record<string, { status: number; body: unknown }>) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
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
  return fn;
}

const itemA = {
  id: 'rv-1',
  bucketId: 'bkt-1',
  targetGid: 'ws01:bkt-1:node-a',
  targetKind: 'concept',
  confidenceAtSubmit: 0.87,
  promotedTag: 'EXTRACTED',
  createdAt: '2026-12-28T00:00:00Z',
};

const itemB = {
  ...itemA,
  id: 'rv-2',
  targetGid: 'ws01:bkt-1:node-b',
  confidenceAtSubmit: null, // 서버는 스냅샷 없으면 null (스키마상 NULL 가능)
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('검수 큐 화면', () => {
  it('목록을 표시한다', async () => {
    stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA, itemB], count: 2 } },
      '/review/queue/stats': { status: 200, body: { pending: 2, threshold: 5, overThreshold: false } },
    });
    render(<ReviewQueuePage />);
    // 지시 35: 행이 노드 맥락(22) 진입 링크가 되어 링크 스타일 버튼으로 표시된다.
    await waitFor(() => expect(screen.getAllByRole('button').length).toBeGreaterThanOrEqual(2));
    expect(screen.getByText('검수 큐')).toBeInTheDocument();
    expect(screen.getByText('신뢰도 0.87')).toBeInTheDocument();
  });

  it('신뢰도가 null 이어도 깨지지 않고 "신뢰도 없음" 으로 표시된다', async () => {
    stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemB], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
    });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('신뢰도 없음')).toBeInTheDocument());
  });

  it('승인 클릭 시 올바른 경로로 POST 한다', async () => {
    const fn = stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
      '/review/items/': { status: 200, body: { gid: itemA.targetGid, confidenceTag: 'EXTRACTED', confidence: 0.9 } },
    });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('승인')).toBeInTheDocument());

    fireEvent.click(screen.getByText('승인'));

    await waitFor(() => {
      const post = fn.mock.calls
        .map((c) => c[0])
        .some((u) => String(u).includes(`/review/items/${itemA.targetGid}/approve`));
      expect(post).toBe(true);
    });
    // 승인 성공 후 목록에서 사라진다.
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: itemA.targetGid }),
      ).not.toBeInTheDocument(),
    );
  });

  it('502 면 오류를 표시하고 항목은 유지된다', async () => {
    stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
      '/review/items/': {
        status: 502,
        body: { type: 'about:blank', title: 'store-busy', status: 502, detail: '그래프 반영 실패' },
      },
    });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('승인')).toBeInTheDocument());

    fireEvent.click(screen.getByText('승인'));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('승인에 실패했습니다.'));
    // 항목 유지 — 목록에 남아 있다 (행은 노드 맥락 진입 링크).
    expect(screen.getByRole('button', { name: itemA.targetGid })).toBeInTheDocument();
  });
});
