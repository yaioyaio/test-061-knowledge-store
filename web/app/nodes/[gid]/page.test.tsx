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
  createdAt: null,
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
      // 지시 168: overrides.node 는 { status, body } 래퍼 — 본문은 body 를 직렬화한다.
      return new Response(JSON.stringify(overrides.node ? overrides.node.body : NODE), {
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
      expect(screen.getByText(/→ Note: 타 버킷의 노드/)).toBeInTheDocument();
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

  // 지시 166 — 목업 배치: 옮긴 덩어리가 두 벌 그려지지 않는다.
  it('수동 링크 생성·역링크 보기·연결 노드 제목이 각각 한 번씩만 있다 (지시 166)', async () => {
    stubFetch();
    render(<NodeDetailPage />);

    await waitFor(() => {
      expect(screen.getByText(/연결 노드 \(/)).toBeInTheDocument();
    });
    expect(screen.getAllByText('수동 링크 생성')).toHaveLength(1);
    expect(screen.getAllByText('역링크 보기')).toHaveLength(1);
    expect(screen.getAllByText(/연결 노드 \(/)).toHaveLength(1);
  });

  // 지시 166 — 속성: 응답에 속성 묶음이 없어 값 «—» 로 둔다 (가짜 값 금지).
  it('속성 필드는 값 «—» 로 나온다 (지시 166)', async () => {
    stubFetch();
    render(<NodeDetailPage />);

    await waitFor(() => {
      expect(screen.getByText('속성')).toBeInTheDocument();
    });
    // 스텁 응답은 gid·버킷·출처·본문 요약을 다 주므로 «—» 는 속성 칸 하나뿐이다.
    expect(screen.getAllByText('—')).toHaveLength(1);
  });

  // 지시 166 — AMBIGUOUS 연결 카드: 점선 테두리 표식(data-testid)이 있다.
  it('AMBIGUOUS 연결 카드는 점선 테두리 표식을 갖는다 (지시 166)', async () => {
    stubFetch({
      backlinks: {
        items: [
          {
            gid: 'ws-01:test:node-0203',
            label: 'Concept: 통합 모드 파사드',
            type: 'Concept',
            edgeType: 'REFERENCES',
            confidenceTag: 'AMBIGUOUS',
          },
        ],
        count: 1,
      },
    });
    render(<NodeDetailPage />);

    await waitFor(() => {
      expect(screen.getByTestId('link-card-ambiguous')).toBeInTheDocument();
    });
    const card = screen.getByTestId('link-card-ambiguous');
    expect(card.style.borderStyle).toBe('dashed');
    expect(card.style.borderColor).toBe('rgb(229, 231, 235)'); // #e5e7eb
    // 흐린 글자 — 대상 라벨이 #9ca3color 계열로 간다.
    const label = screen.getByText(/← Concept: 통합 모드 파사드/);
    expect(label.style.color).toBe('rgb(156, 163, 175)'); // #9ca3af
    // 평범한 카드는 표식이 다르다 (나가는 링크 1건은 link-card).
    expect(screen.getByTestId('link-card')).toBeInTheDocument();
  });

  // 지시 166 — 신뢰도 알약 글자는 태그와 같다.
  it('신뢰도 알약 글자가 태그와 같다 (지시 166)', async () => {
    stubFetch({
      backlinks: {
        items: [
          {
            gid: 'ws-01:test:node-0150',
            label: 'Decision: 멀티유저 보류',
            type: 'Decision',
            edgeType: 'REFERENCES',
            confidenceTag: 'INFERRED',
          },
        ],
        count: 1,
      },
    });
    render(<NodeDetailPage />);

    await waitFor(() => {
      expect(screen.getByTestId('node-confidence-pill')).toBeInTheDocument();
    });
    expect(screen.getByTestId('node-confidence-pill')).toHaveTextContent('EXTRACTED');
    expect(screen.getByTestId('confidence-pill')).toHaveTextContent('INFERRED');
    // 알약 색 규칙 (confidence-pill 도우미와 같은 값)
    expect(screen.getByTestId('node-confidence-pill').style.background).toBe('rgb(236, 253, 245)'); // #ecfdf5
    expect(screen.getByTestId('confidence-pill').style.color).toBe('rgb(180, 83, 9)'); // #b45309
  });

  // 지시 168 — 알 수 없는 태그 값은 회색 알약에 그 글자가 그대로 나온다.
  it('알 수 없는 신뢰도 태그는 회색 알약에 글자가 그대로 나온다 (지시 168)', async () => {
    stubFetch({
      node: { status: 200, body: { ...NODE, confidenceTag: 'GUESSED' } },
      backlinks: {
        items: [
          {
            gid: 'ws-01:test:node-0151',
            label: 'Concept: 미정 태그',
            type: 'Concept',
            edgeType: 'REFERENCES',
            confidenceTag: 'UNKNOWN_TAG',
          },
        ],
        count: 1,
      },
    });
    render(<NodeDetailPage />);

    await waitFor(() => {
      expect(screen.getByTestId('node-confidence-pill')).toBeInTheDocument();
    });
    // 노드 알약 — 회색 바탕·회색 글자, 받은 글자 그대로
    const nodePill = screen.getByTestId('node-confidence-pill');
    expect(nodePill).toHaveTextContent('GUESSED');
    expect(nodePill.style.background).toBe('rgb(243, 244, 246)'); // #f3f4f6
    expect(nodePill.style.color).toBe('rgb(107, 114, 128)'); // #6b7280
    // 연결 카드 알약도 같은 규칙
    const linkPill = screen.getByTestId('confidence-pill');
    expect(linkPill).toHaveTextContent('UNKNOWN_TAG');
    expect(linkPill.style.background).toBe('rgb(243, 244, 246)');
    expect(linkPill.style.color).toBe('rgb(107, 114, 128)');
  });
});

describe('지시 219 IA — 노드 생성 시각', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  it('createdAt가 있으면 created_at 날짜가 보인다', async () => {
    stubFetch({ node: { status: 200, body: { ...NODE, createdAt: '2026-12-25T03:00:00Z' } } });
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText('created_at: 2026-12-25')).toBeInTheDocument());
  });
  it('createdAt가 null이면 속성이 —이다', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText('Decision: 스토어 분할 규칙')).toBeInTheDocument());
    expect(screen.getAllByText('속성').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/created_at:/)).toBeNull();
  });
});

describe('지시 304 — 목업 복제', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('스토어 경로는 그리지 않는다 (지시 450)', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText('Decision: 스토어 분할 규칙')).toBeInTheDocument());
    expect(screen.getByText('개인 노트')).toBeInTheDocument();
    expect(screen.queryByText('ws-local/personal.rl')).not.toBeInTheDocument();
  });

  it('목업 속성 «source_type: markdown» «indexed: true»는 그리지 않는다 (지시 450)', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText('Decision: 스토어 분할 규칙')).toBeInTheDocument());
    expect(screen.queryByText('source_type: markdown')).not.toBeInTheDocument();
    expect(screen.queryByText('indexed: true')).not.toBeInTheDocument();
  });

  it('«검수 큐 대기» 글은 그리지 않는다 (지시 450)', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText('AMBIGUOUS 링크는 검수 승인 후 기본 그래프에 포함됩니다')).toBeInTheDocument());
    expect(screen.queryByText('검수 큐 대기')).not.toBeInTheDocument();
    expect(screen.queryByText('1건')).not.toBeInTheDocument();
  });

  it('«원본 열기» 단추는 목업 모양 그대로이고 준비 중 비활성이다 (지시 425)', async () => {
    const fn = stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText('Decision: 스토어 분할 규칙')).toBeInTheDocument());
    const button = screen.getByRole('button', { name: '원본 열기' });
    expect(button).toBeInTheDocument();
    const before = fn.mock.calls.length;
    fireEvent.click(button);
    expect(fn.mock.calls.length).toBe(before);
    expect(pushMock).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
    // 지시 425 (나): 자리·크기·색 유지 + 비활성 + title «준비 중인 기능입니다».
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAttribute('title', '준비 중인 기능입니다');
  });

  it('전체 목 요소 개수 — 원본 열기 1개 (지시 450)', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText('Decision: 스토어 분할 규칙')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(1);
  });
});

describe('지시 338 — 화면 17 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('excerpt가 비면 목업 두 줄 요약이 있다', async () => {
    stubFetch({ node: { status: 200, body: { ...NODE, excerpt: '' } } });
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText(/프로젝트\(버킷\)당 Relate 스토어는 1개로/)).toBeInTheDocument());
    expect(screen.getByText(/고정한다\. 버킷 = 스토어 = 프로세스 1:1:1\./)).toBeInTheDocument();
  });
  it('excerpt가 없을 때 «본문 요약» 안에 예시 알약 1개가 있다 (지시 458)', async () => {
    stubFetch({ node: { status: 200, body: { ...NODE, excerpt: '' } } });
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText('본문 요약')).toBeInTheDocument());
    expect(screen.getByText('본문 요약').parentElement?.querySelectorAll('[data-mock-note="true"]')).toHaveLength(1);
  });

  it('excerpt가 있을 때 화면 전체에 예시 알약이 0개다 (지시 458)', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText('Decision: 스토어 분할 규칙')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock-note="true"]')).toHaveLength(0);
  });

  it('하단에 노드 gid 줄이 없다', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText('Decision: 스토어 분할 규칙')).toBeInTheDocument());
    expect(screen.queryByText(`노드 ${GID}`)).not.toBeInTheDocument();
  });
});

describe('지시 343 — 화면 17 보정', () => {
  it('본문 폭이 1020px이고 오른쪽 칸이 20px 아래에서 시작한다', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getAllByText(/연결 노드/).length).toBeGreaterThan(0));
    let el: HTMLElement | null = screen.getAllByText(/연결 노드/)[0];
    let found = '';
    while (el) { const s = el.getAttribute('style') ?? ''; if (s.includes('padding-top: 20px')) { found = s; break; } el = el.parentElement; }
    expect(found).toContain('padding-top: 20px');
  });
});

// 지시 349 — 화면 17 보정: 연결 카드 높이 82px (목업) — 패딩·줄간격·제목 줄간격.
describe('지시 349 — 화면 17 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('연결 카드 — 패딩 «10px 24px», 묶음 간격 4px (항목 1)', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getAllByTestId('link-card').length).toBeGreaterThan(0));
    const cards = screen.getAllByTestId('link-card'); const card = cards[0];
    expect(card).toHaveStyle({ padding: '10px 24px', gap: '4px' });
  });

  it('연결 카드 제목 줄간격 20px, 관계 글자 줄간격 16px (항목 1)', async () => {
    stubFetch({
      links: {
        items: [
          { gid: 'ws-01:test:node-0117', label: 'Concept: 버킷 = 스토어 = 프로세스', type: 'Concept', edgeType: 'DECIDES' },
        ],
        count: 1,
      },
    });
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getAllByTestId('link-card').length).toBeGreaterThan(0));
    const cards = screen.getAllByTestId('link-card'); const card = cards[0];
    const title = screen.getByText(/Concept: 버킷 = 스토어 = 프로세스/);
    expect(title).toHaveStyle({ lineHeight: '20px' });
    const rel = screen.getByText('관계: DECIDES');
    expect(rel).toHaveStyle({ lineHeight: '16px' });
    // 관계 글자는 카드 안에 있다.
    expect(card.contains(rel)).toBe(true);
  });
});

// 지시 370 — 화면 17 보정: 본문 컨테이너 위 여백 15px, «수동 링크 생성» 단추
// 위 여백 35px (목업 단추 y=106).
describe('지시 370 — 화면 17 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('본문 컨테이너 위 여백 15px (항목 2)', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getAllByTestId('link-card').length).toBeGreaterThan(0));
    const heading = screen.getByText('노드 상세 + 링크');
    // 본문 컨테이너 — 제목의 조상 중 최대 폭 1020px 컨테이너.
    let box: HTMLElement | null = heading;
    while (box && !(box.getAttribute('style') ?? '').includes('max-width: 1020px')) box = box.parentElement;
    expect(box).not.toBeNull();
    expect(box).toHaveStyle({ padding: '15px 16px 16px' });
  });

  it('«수동 링크 생성» 단추 위 여백 35px — 폭 110·높이 26 (항목 1)', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getAllByTestId('link-card').length).toBeGreaterThan(0));
    const button = screen.getByRole('button', { name: '수동 링크 생성' });
    expect(button).toHaveStyle({ marginTop: '35px', width: '110px', height: '26px' });
  });
});

// 지시 375 — 화면 17 보정: 두 칸 묶음 위 여백 -8px(왼쪽 카드 윗변을 목업 140으로),
// 왼쪽 카드 위 패딩 24→18 (목업 제목까지 21).
describe('지시 375 — 화면 17 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('두 칸 묶음에 위 여백 -8px (항목 1)', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getAllByTestId('link-card').length).toBeGreaterThan(0));
    // 왼쪽 카드(폭 460px)의 부모 — 두 칸 묶음.
    const title = screen.getByText(/Decision:/);
    let card: HTMLElement | null = title;
    while (card && !(card.getAttribute('style') ?? '').includes('width: 460px')) card = card.parentElement;
    expect(card).not.toBeNull();
    const columns = card?.parentElement;
    expect(columns).not.toBeNull();
    expect(columns).toHaveStyle({ marginTop: '-8px' });
  });

  it('왼쪽 노드 카드 위 패딩 18px — «18px 24px 24px» (항목 1)', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getAllByTestId('link-card').length).toBeGreaterThan(0));
    const title = screen.getByText(/Decision:/);
    let card: HTMLElement | null = title;
    while (card && !(card.getAttribute('style') ?? '').includes('width: 460px')) card = card.parentElement;
    expect(card).not.toBeNull();
    expect(card).toHaveStyle({ padding: '18px 24px 24px', 'min-height': '600px' });
  });
});

// 지시 425 — 사용성 보정 P4: 화면 17 반응 없는 단추 처리.
describe('지시 425 — 사용성 보정 (화면 17)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('«원본 열기» 단추가 준비 중 비활성(disabled + aria-disabled + title)이다', async () => {
    stubFetch();
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText('Decision: 스토어 분할 규칙')).toBeInTheDocument());
    const button = screen.getByRole('button', { name: '원본 열기' });
    expect(button).toHaveAttribute('disabled');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAttribute('title', '준비 중인 기능입니다');
  });
});

describe('지시 486 — 연결 카드 버킷 표시', () => {
  it('다른 버킷 링크는 크로스 버킷 글과 버킷 이름을 보인다', async () => {
    stubFetch({ links: { items: [{ gid: 'ws-1:bkt-2:Decision-1', label: '다른 결정', type: 'Decision', bucketId: 'bkt-2', edgeType: 'DECIDES', confidenceTag: 'EXTRACTED', confidence: 0.9 }], count: 1 } });
    const orig = global.fetch;
    global.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/buckets')) return new Response(JSON.stringify({ items: [{ id: 'bkt-1', name: '개인 노트' }, { id: 'bkt-2', name: '지식 / 문서' }], count: 2 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return orig(input, init);
    };
    render(<NodeDetailPage />);
    await waitFor(() => expect(screen.getByText('· 크로스 버킷 (개인 노트 → 지식 / 문서)')).toBeInTheDocument());
    expect(screen.getByText('지식 / 문서 ·')).toBeInTheDocument();
  });
});
