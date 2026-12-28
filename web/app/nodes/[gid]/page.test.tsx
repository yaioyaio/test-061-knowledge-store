/**
 * 노드 상세 화면 테스트 (지시 35 화면 17).
 * 지시 35 요구: 노드 정보·링크·백링크 요약 표시 / 404 처리 /
 * 콜론 든 gid 가 인코딩되어 요청됨 / 진입 링크(검색 결과 → 17).
 * fetch 는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import NodeDetailPage from './page';
import SearchPage from '../../search/page';

const replaceMock = vi.fn();
const pushMock = vi.fn();
const routerStub = { replace: replaceMock, push: pushMock, refresh: vi.fn() };

// 지시 35: gid는 콜론을 포함 — 라우터는 인코딩된 세그먼트를 준다 (실제 라우팅과 동일).
const GID = 'ws-01:test:node-0042';
const ENCODED_GID = encodeURIComponent(GID);

const paramsStub = { gid: ENCODED_GID };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
  useParams: () => paramsStub,
}));

/** 노드 상세 응답 스텁. 서버 NodeResponse 와 같은 키만 담는다 (버킷 이름은 목록 조회로 얻는다). */
const NODE = {
  gid: GID,
  label: 'Decision: 스토어 분할 규칙',
  type: 'Decision',
  bucketId: 'bkt-1',
  confidenceTag: 'EXTRACTED',
  confidence: 1.0,
  source: '아키텍처 결정록.md (L12)',
  excerpt: '프로젝트(버킷)당 Relate 스토어는 1개로 고정한다.',
};

/** 링크·백링크·이웃·버킷 스텁 라우트. 링크 오버라이드는 응답 본문 객체, 노드 오버라이드는 {status, body}. */
function stubFetch(overrides: {
  links?: unknown;
  backlinks?: unknown;
  node?: { status: number; body: unknown };
} = {}) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/nodes/') && url.includes('/links')) {
      return new Response(
        JSON.stringify(
          overrides.links ?? {
            items: [
              { gid: 'ws-01:test:node-0117', label: 'Concept: 버킷 = 스토어 = 프로세스', type: 'Concept', edgeType: 'DECIDES' },
            ],
            count: 1,
          },
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/nodes/') && url.includes('/backlinks')) {
      return new Response(
        JSON.stringify(
          overrides.backlinks ?? {
            items: [
              { gid: 'ws-01:test:node-0099', label: 'Symbol: RelateStoreRule', type: 'Symbol', edgeType: 'IMPLEMENTS' },
            ],
            count: 1,
          },
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/nodes/')) {
      return new Response(JSON.stringify(overrides.node ?? NODE), {
        status: overrides.node ? overrides.node.status : 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/buckets')) {
      return new Response(
        JSON.stringify({ items: [{ id: 'bkt-1', name: '개인 노트' }], count: 1 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/search/suggest')) {
      return new Response(JSON.stringify({ suggestions: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/search')) {
      return new Response(
        JSON.stringify({
          items: [],
          nextCursor: null,
          hasMore: false,
          meta: { storesQueried: 1, tookMs: 5, excludedAmbiguous: 0, transitioning: false },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }),
      { status: 404, headers: { 'Content-Type': 'application/json' } },
    );
  });
  global.fetch = fn;
  return fn;
}

describe('노드 상세 화면 (17)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('노드 정보·링크·백링크 요약을 표시한다', async () => {
    stubFetch();
    render(<NodeDetailPage />);

    await waitFor(() => {
      expect(screen.getByText('Decision: 스토어 분할 규칙')).toBeInTheDocument();
    });
    // 노드 정보
    expect(screen.getByText(GID)).toBeInTheDocument();
    expect(screen.getByText('EXTRACTED')).toBeInTheDocument();
    expect(screen.getByText('아키텍처 결정록.md (L12)')).toBeInTheDocument();
    // 링크(→) 요약
    expect(screen.getByText(/→ Concept: 버킷 = 스토어 = 프로세스/)).toBeInTheDocument();
    expect(screen.getByText('관계: DECIDES')).toBeInTheDocument();
    // 백링크(←) 요약
    expect(screen.getByText(/← Symbol: RelateStoreRule/)).toBeInTheDocument();
    expect(screen.getByText('관계: IMPLEMENTS')).toBeInTheDocument();
    // 연결 노드 수 = 링크 1 + 역링크 1
    expect(screen.getByText('연결 노드 (2)')).toBeInTheDocument();
  });

  it('없는 노드면 404를 처리한다', async () => {
    stubFetch({
      node: {
        status: 404,
        body: { type: 'about:blank', title: 'Node Not Found', status: 404, detail: '노드를 찾을 수 없습니다.' },
      },
    });
    render(<NodeDetailPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    expect(screen.getByText('노드를 찾을 수 없습니다.')).toBeInTheDocument();
  });

  it('콜론 든 gid가 인코딩되어 API에 요청된다', async () => {
    const fetchMock = stubFetch();
    render(<NodeDetailPage />);

    await waitFor(() => {
      expect(screen.getByText(GID)).toBeInTheDocument();
    });

    // 요청 URL에 인코딩된 gid가 포함된다 (콜론 → %3A)
    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    const nodeCalls = urls.filter((u) => u.includes('/nodes/'));
    expect(nodeCalls.length).toBeGreaterThan(0);
    for (const u of nodeCalls) {
      expect(u).toContain(ENCODED_GID);
      expect(u).not.toContain(GID); // 원본 콜론 형태는 URL에 없어야 인코딩된 것
    }
    // 백링크·링크도 인코딩되어 요청된다
    expect(urls.some((u) => u.includes(`/nodes/${ENCODED_GID}/links`))).toBe(true);
    expect(urls.some((u) => u.includes(`/nodes/${ENCODED_GID}/backlinks`))).toBe(true);
  });

  it('검색 결과 클릭으로 노드 상세에 진입한다', async () => {
    // 검색 화면 렌더 — 결과 1건을 스텁으로 반환
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/search') && !url.includes('/search/suggest')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                gid: GID,
                label: 'Decision: 스토어 분할 규칙',
                type: 'Decision',
                bucketId: 'bkt-1',
                bucketName: '개인 노트',
                confidenceTag: 'EXTRACTED',
                confidence: 1.0,
                score: 0.9,
                source: '아키텍처 결정록.md',
                excerpt: '...',
              },
            ],
            nextCursor: null,
            hasMore: false,
            meta: { storesQueried: 1, tookMs: 5, excludedAmbiguous: 0, transitioning: false },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      );
    });
    global.fetch = fn;

    render(<SearchPage />);

    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '스토어' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Decision: 스토어 분할 규칙' }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Decision: 스토어 분할 규칙' }));

    // 노드 상세로 이동 — 인코딩된 gid 경로로 (Astryx Link는 href 없으면 button)
    expect(pushMock).toHaveBeenCalledWith(`/nodes/${ENCODED_GID}`);
  });

  // 지시 37 (A): 크로스 버킷 링크 — 타 버킷 노드 표시 + dangling 표시.
  it('크로스 버킷 링크 대상의 라벨·gid를 표시한다 (지시 37)', async () => {
    stubFetch({
      links: {
        items: [
          {
            gid: 'ws-02:other-bucket:node-0088',
            label: '타 버킷의 노드',
            type: 'Note',
            edgeType: 'REFERENCES',
          },
        ],
        count: 1,
      },
    });
    render(<NodeDetailPage />);

    await waitFor(() => {
      expect(screen.getByText(/→ 타 버킷의 노드/)).toBeInTheDocument();
    });
    // 타 버킷 노드의 gid 표시 (크로스 버킷 그룹 해석)
    expect(screen.getByText('ws-02:other-bucket:node-0088')).toBeInTheDocument();
  });

  it('대상을 못 찾는 링크는 dangling 배지로 표시한다 (지시 37)', async () => {
    stubFetch({
      links: {
        items: [
          {
            gid: 'ws-02:gone-bucket:node-0077',
            label: '',
            type: '',
            edgeType: 'REFERENCES',
            dangling: true,
          },
        ],
        count: 1,
      },
    });
    render(<NodeDetailPage />);

    await waitFor(() => {
      expect(screen.getByText('대상을 찾을 수 없음')).toBeInTheDocument();
    });
    expect(
      screen.getByText(/대상 버킷이 아카이브·삭제되어 정보를 읽을 수 없습니다/),
    ).toBeInTheDocument();
  });
  // 지시 38 G6 — 코드 그래프 뷰(화면 28)로 가는 링크.
  it('코드 그래프 보기 버튼이 /code-graph?gid= 로 이동한다 (지시 38 G6)', async () => {
    stubFetch();
    render(<NodeDetailPage />);

    await waitFor(() => {
      expect(screen.getByText('코드 그래프 보기')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('코드 그래프 보기'));

    expect(pushMock).toHaveBeenCalledWith(`/code-graph?gid=${ENCODED_GID}`);
  });
});
