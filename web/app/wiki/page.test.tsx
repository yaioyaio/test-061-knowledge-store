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
    for (const [path, res] of Object.entries(routes).sort((a, b) => b[0].length - a[0].length)) {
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
      '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: pageList },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙')).toHaveLength(2));
    expect(screen.getByText('위키 전체 재생성')).toBeInTheDocument();
  });

  it('재생성 클릭 시 POST /wiki/generate 가 나가고 생성 수를 표시한다', async () => {
    const { calls } = stubFetch({
      '/wiki/generate': { status: 200, body: { generated: 5, pages: [], meta: {} } },
      '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: pageList },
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
      '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: pageList },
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
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙')).toHaveLength(2));
    expect(screen.getAllByText('위키 전체 재생성').length).toBe(1);
    expect(screen.getByText('위키 정책')).toBeInTheDocument();
    fireEvent.click(screen.getAllByText('스토어 분할 규칙')[0]);
    await waitFor(() => expect(screen.getByText('페이지 본문')).toBeInTheDocument());
    const row = screen.getAllByText('스토어 분할 규칙')[0];
    expect(row.closest('button')).toHaveAttribute('aria-current', 'true');
  });
});

describe('지시 257 — 위키 검색·목차·내보내기', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('검색어를 넣으면 일치하는 제목만 남고 건수 글이 페이지 1 / 2다', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: {"items": [{"id": "1", "slug": "page-1", "title": "스토어 분할 규칙", "bucketId": "bkt-1", "updatedAt": "2026-12-28T00:00:00Z"}, {"id": "2", "slug": "page-2", "title": "통합 모드", "bucketId": "bkt-1", "updatedAt": "2026-12-28T00:00:00Z"}], "count": 2} } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙')).toHaveLength(2));
    fireEvent.change(screen.getByLabelText('페이지 검색'), { target: { value: '통합' } });
    await waitFor(() => expect(screen.getByText('페이지 1 / 2')).toBeInTheDocument());
    expect(screen.getByTestId('wiki-page-list').querySelectorAll('button')).toHaveLength(1); // 목록에 일치하는 버튼 1개
  });
  it('일치가 없으면 일치하는 페이지가 없습니다', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: {"items": [{"id": "1", "slug": "page-1", "title": "스토어 분할 규칙", "bucketId": "bkt-1", "updatedAt": "2026-12-28T00:00:00Z"}, {"id": "2", "slug": "page-2", "title": "통합 모드", "bucketId": "bkt-1", "updatedAt": "2026-12-28T00:00:00Z"}], "count": 2} } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙')).toHaveLength(2));
    fireEvent.change(screen.getByLabelText('페이지 검색'), { target: { value: '없는것' } });
    await waitFor(() => expect(screen.getByText('일치하는 페이지가 없습니다')).toBeInTheDocument());
  });
  it('페이지를 고르면 목차에 본문 제목이 나온다', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '# 스토어 분할 규칙\n## 세부\n본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: { items: [{ id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }, { id: '2', slug: 'page-2', title: '통합 모드', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }], count: 2 } } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙')).toHaveLength(2));
    fireEvent.click(screen.getAllByText('스토어 분할 규칙')[0]);
    await waitFor(() => expect(screen.getByText('· 세부')).toBeInTheDocument());
  });
  it('처음 자동 선택되면 마크다운 내보내기가 활성이다', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '# 제목', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: { items: [{ id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }, { id: '2', slug: 'page-2', title: '통합 모드', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }], count: 2 } } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('· 제목')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '마크다운 내보내기' }).getAttribute('aria-disabled')).toBeNull();
  });
  it('내보내기를 누르면 URL.createObjectURL이 한 번 불린다', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '# 제목', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: { items: [{ id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }, { id: '2', slug: 'page-2', title: '통합 모드', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }], count: 2 } } });
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test'); const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    render(<WikiPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙')).toHaveLength(2));
    fireEvent.click(screen.getAllByText('스토어 분할 규칙')[0]);
    await waitFor(() => expect(screen.getByText('· 제목')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '마크다운 내보내기' }));
    expect(createSpy).toHaveBeenCalledTimes(1); expect((createSpy.mock.calls[0][0] as Blob).type).toBe('text/markdown;charset=utf-8');
    createSpy.mockRestore(); revokeSpy.mockRestore();
  });
});

describe('지시 263 — 위키 왼쪽 카드 폭', () => {
  it('카드의 style.flex가 0 0 240px이다', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: { items: [], count: 0 } } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByTestId('wiki-page-list')).toBeInTheDocument());
    expect(screen.getByTestId('wiki-page-list').style.flex).toBe('0 0 240px');
  });
});

describe('지시 296 — 목업 복제', () => {
  /** 목록 비어 있음 + 본문 없음 — 왼쪽 트리의 목업 예시행이 보이는 상태. */
  it('빈 상태에서 목업 예시 트리와 «생성: 그래프 → 위키 변환»이 보인다', async () => {
    const { fn } = stubFetch({ '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: { items: [], count: 0 } } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByTestId('wiki-page-list')).toBeInTheDocument());
    // 대표 글자 — 그룹 제목과 페이지 행 (목업 그대로).
    expect(screen.getByText('아키텍처 규칙 (5)')).toBeInTheDocument();
    expect(screen.getByText('스토어 분할 규칙')).toBeInTheDocument();
    expect(screen.getByText('보조')).toBeInTheDocument();
    expect(screen.getByText('검수 대기 페이지')).toBeInTheDocument();
    expect(screen.getByText('생성: 그래프 → 위키 변환')).toBeInTheDocument();
    // 개수 확인 — 컨테이너 1 + 페이지 행 14개 + «생성» 안내 1개 = 16개.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(16);
    // 목업 예시행은 누르지 않는다 — 새 호출이 없다.
    const before = fn.mock.calls.length;
    fireEvent.click(screen.getByText('보조'));
    expect(fn.mock.calls.length).toBe(before);
  });

  it('페이지를 고르면 브레드크럼·신뢰도 알약·본문 아래 블록이 보인다', async () => {
    stubFetch({

      '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '# 스토어 분할 규칙\n본문', updatedAt: '2026-12-28T00:00:00Z' } },
      '/wiki/pages': { status: 200, body: { items: [{ id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }], count: 1 } },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙')).toHaveLength(2));
    fireEvent.click(screen.getAllByText('스토어 분할 규칙')[0]);
    await waitFor(() => expect(screen.getByText('이 페이지의 그래프 근거 (출처)')).toBeInTheDocument());
    expect(screen.queryByText('아키텍처 규칙 › 스토어 분할 규칙')).not.toBeInTheDocument();
    expect(screen.getByText('EXTRACTED')).toBeInTheDocument();
    expect(screen.getByText('관련 개념')).toBeInTheDocument();
    expect(screen.getByText('· 전역 gid 체계')).toBeInTheDocument();
    expect(screen.getByText('이 페이지를 만든 결정')).toBeInTheDocument();
    expect(screen.getByText('· 멀티유저 보류 결정 — §6 리스크 참조')).toBeInTheDocument();
    expect(screen.getByText('이 페이지의 그래프 근거 (출처)')).toBeInTheDocument();
    expect(screen.getByText('원본: 아키텍처 결정록.md · REQUIREMENTS.md §3.2')).toBeInTheDocument();
    // 개수 확인 — 본문 쪽 목 요소 12개: 알약 1 + 관련 개념 4 +
    // 만든 결정 3 + 출처 박스 1 + 단추 2 + 왼쪽 «생성» 안내 1(평시 표시).
    // 목록 있음 — 왼쪽 예시 트리는 없다. 지시 378 화면 09: 목록 끝 «보조» 묶음
    // (묶음 줄 + 고아 노드 페이지 + 검수 대기 페이지) 3개가 추가되어 15개.
    // 지시 451: 브레드크럼 1개가 빠졌다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(15);
  });

  it('페이지 0건일 때 예시 트리 묶음 안에 예시 알약 1개가 있다 (지시 451)', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: { items: [], count: 0 } } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('아키텍처 규칙 (5)')).toBeInTheDocument());
    const treeGroup = screen.getByText('아키텍처 규칙 (5)').closest('[data-mock="true"]');
    expect(treeGroup?.querySelectorAll('[data-mock-note="true"]')).toHaveLength(1);
  });

  it('페이지를 골랐을 때 출처 제목 안에 예시 알약이 있다 (지시 451)', async () => {
    stubFetch({
      '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '# 스토어 분할 규칙\n본문', updatedAt: '2026-12-28T00:00:00Z' } },
      '/wiki/pages': { status: 200, body: { items: [{ id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }], count: 1 } },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙')).toHaveLength(2));
    fireEvent.click(screen.getAllByText('스토어 분할 규칙')[0]);
    await waitFor(() => expect(screen.getByText('이 페이지의 그래프 근거 (출처)')).toBeInTheDocument());
    expect(screen.getByText('이 페이지의 그래프 근거 (출처)').parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });

  it('«원본 노트 열기»·«그래프에서 보기»는 준비 중 비활성(type="button", title «준비 중인 기능입니다»)이고 눌러도 아무 일도 하지 않는다 (지시 424)', async () => {
    const { fn } = stubFetch({

      '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '# 스토어 분할 규칙\n본문', updatedAt: '2026-12-28T00:00:00Z' } },
      '/wiki/pages': { status: 200, body: { items: [{ id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }], count: 1 } },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙')).toHaveLength(2));
    fireEvent.click(screen.getAllByText('스토어 분할 규칙')[0]);
    await waitFor(() => expect(screen.getByRole('button', { name: '원본 노트 열기' })).toBeInTheDocument());
    const openNote = screen.getByRole('button', { name: '원본 노트 열기' });
    const viewGraph = screen.getByRole('button', { name: '그래프에서 보기' });
    expect(openNote.getAttribute('type')).toBe('button');
    expect(viewGraph.getAttribute('type')).toBe('button');
    // 지시 424: 비활성 + title.
    expect(openNote).toHaveAttribute('aria-disabled', 'true');
    expect(openNote).toHaveAttribute('title', '준비 중인 기능입니다');
    expect(viewGraph).toHaveAttribute('aria-disabled', 'true');
    expect(viewGraph).toHaveAttribute('title', '준비 중인 기능입니다');
    const before = fn.mock.calls.length;
    fireEvent.click(openNote);
    fireEvent.click(viewGraph);
    expect(fn.mock.calls.length).toBe(before);
    expect(routerStub.push).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('(나) «· 커뮤니티 N개»는 목록 응답의 communityId 실제 값이다', async () => {
    stubFetch({
      '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': {
        status: 200,
        body: {
          items: [
            { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', communityId: 'c-1', updatedAt: '2026-12-28T00:00:00Z' },
            { id: '2', slug: 'page-2', title: '통합 모드 파사드', bucketId: 'bkt-1', communityId: 'c-2', updatedAt: '2026-12-28T00:00:00Z' },
            { id: '3', slug: 'page-3', title: '전역 gid 체계', bucketId: 'bkt-1', communityId: 'c-1', updatedAt: '2026-12-28T00:00:00Z' },
          ],
          count: 3,
        },
      },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('· 커뮤니티 2개')).toBeInTheDocument());
    // 중복 communityId는 하나만 센다 — 페이지 수는 기존 글대로.
    expect(screen.getByText('페이지 3')).toBeInTheDocument();
  });
});

describe('지시 320 — 화면 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('목록이 있으면 처음에 첫 페이지 본문 요청이 한 번 나가고 본문이 보인다', async () => {
    const { calls } = stubFetch({ '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: pageList } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('페이지 본문')).toBeInTheDocument());
    expect(calls.filter((u) => u.includes('/wiki/pages/page-1'))).toHaveLength(1);
  });
  it('목록이 비면 요청이 없고 고르라는 글이 보인다', async () => {
    const { calls } = stubFetch({ '/wiki/pages': { status: 200, body: { items: [], count: 0 } } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('왼쪽에서 페이지를 고르세요.')).toBeInTheDocument());
    expect(calls.filter((u) => u.includes('/wiki/pages/'))).toHaveLength(0);
  });
});

// 지시 340 — 화면 09 보정: 묶음 머리글·본문 줄 단위·오른쪽 카드 합침·정책 줄바꿈.
describe('지시 340 — 화면 09 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('왼쪽 목록은 커뮤니티별 묶음 머리글(«커뮤니티 1 (2)») 아래 페이지 줄 (항목 3)', async () => {
    stubFetch({
      '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } },
      '/wiki/pages': {
        status: 200,
        body: {
          items: [
            // 지시 349 화면 09 항목 1: 서버 커뮤니티 ID는 «c»+번호 (wikihandler.go:412) —
            // 픽스처도 실제 형식으로 둔다. 머리글은 «커뮤니티 N (건수)».
            { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', communityId: 'c1', updatedAt: '2026-12-28T00:00:00Z' },
            { id: '2', slug: 'page-2', title: '통합 모드 파사드', bucketId: 'bkt-1', communityId: 'c2', updatedAt: '2026-12-28T00:00:00Z' },
            { id: '3', slug: 'page-3', title: '전역 gid 체계', bucketId: 'bkt-1', communityId: 'c1', updatedAt: '2026-12-28T00:00:00Z' },
          ],
          count: 3,
        },
      },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByTestId('wiki-page-list')).toBeInTheDocument());
    // 묶음 머리글 — «커뮤니티 N (수)» (지시 349: gid 꼴 communityId 는 «개념 페이지» 로 모인다).
    expect(screen.getByText('커뮤니티 1 (2)')).toBeInTheDocument();
    expect(screen.getByText('커뮤니티 2 (1)')).toBeInTheDocument();
    // 페이지 줄은 묶음 아래 11px — 스택 안 버튼에 붙는다.
    const list = screen.getByTestId('wiki-page-list');
    expect(list.querySelector('button')?.textContent).toBe('스토어 분할 규칙');
  });

  it('본문은 마크다운 원문 대신 «· »·«## » 등 목업 모양 줄로 그린다 (항목 6)', async () => {
    stubFetch({
      '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '# 스토어 분할 규칙\n## 세부\n- **유형:** `Document`\n> 위키는 파생물입니다.', updatedAt: '2026-12-28T00:00:00Z' } },
      '/wiki/pages': { status: 200, body: { items: [{ id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }], count: 1 } },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙').length).toBeGreaterThanOrEqual(1));
    // «# » 첫 줄은 버린다 — 카드 제목(«스토어 분할 규칙» 20px)과 겹치지 않는다.
    expect(document.body.textContent).not.toContain('# 스토어 분할 규칙');
    // «## 세부» → «세부» 15px 700 줄. 내부 span 이라 조상에 스타일.
    const h2 = screen.getByText('세부');
    const h2El = (h2.closest('span[style]') ?? h2) as HTMLElement;
    expect(h2El.getAttribute('style')).toContain('font-size: 15px');
    expect(h2El.getAttribute('style')).toContain('font-weight: 700');
    // «- **유형:** `Document`» → «· 유형: Document» — «· »로 바꾸고 백틱 벗김.
    // 카드 텍스트에 «· 유형: Document»가 있는지 확인.
    const card = screen.getByText('세부').closest('div[style*="flex: 1 1 auto"]');
    expect(card?.textContent).toContain('· 유형: Document');
    // «> » 줄은 11px #6b7280. 내부 span 이라 조상에 스타일.
    const quote = screen.getByText('위키는 파생물입니다.');
    const quoteEl = (quote.closest('span[style]') ?? quote) as HTMLElement;
    expect(quoteEl.getAttribute('style')).toContain('font-size: 11px');
    expect(quoteEl.getAttribute('style')).toContain('color: rgb(107, 114, 128)');
    // 원문 기호가 그대로 남지 않는다.
    expect(document.body.textContent).not.toContain('- **유형:**');
  });

  it('오른쪽 «목차»와 «위키 작업»이 한 카드이고 목차에 구역 3개가 있다 (항목 9·10)', async () => {
    stubFetch({
      '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '# 스토어 분할 규칙\n본문', updatedAt: '2026-12-28T00:00:00Z' } },
      '/wiki/pages': { status: 200, body: { items: [{ id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }], count: 1 } },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙').length).toBeGreaterThanOrEqual(2));
    fireEvent.click(screen.getAllByText('스토어 분할 규칙')[0]);
    await waitFor(() => expect(screen.getByText('· 스토어 분할 규칙')).toBeInTheDocument());
    // 구역 3개 고정 추가 — 개수는 목 자료 링크 수와 같다.
    expect(screen.getByText('· 관련 개념 (3)')).toBeInTheDocument();
    expect(screen.getByText('· 이 페이지를 만든 결정 (2)')).toBeInTheDocument();
    expect(screen.getByText('· 그래프 근거')).toBeInTheDocument();
    // «목차»와 «위키 작업»이 한 카드 안 (목차 카드 안에 위키 작업 제목이 있다).
    const tocTitle = screen.getByText('목차');
    const card = tocTitle.closest('div[class]') as HTMLElement;
    expect(card.textContent).toContain('위키 작업');
    // 첫 줄(지금 보는 곳)은 파랑.
    const firstRow = screen.getByText('· 스토어 분할 규칙');
    expect(firstRow.getAttribute('style')).toContain('color: rgb(37, 99, 235)');
  });

  it('«위키 정책» 제목은 #b45309, 둘째 줄은 12px 들여쓰기 (항목 11)', async () => {
    stubFetch({ '/wiki/pages': { status: 200, body: { items: [], count: 0 } } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByTestId('wiki-page-list')).toBeInTheDocument());
    const title = screen.getByText('위키 정책');
    expect(title.getAttribute('style')).toContain('color: rgb(180, 83, 9)');
    const second = screen.getByText('직접 편집하지 않음');
    expect(second.getAttribute('style')).toContain('padding-left: 12px');
  });
});

// 지시 349 — 화면 09 보정: 묶음 머리글(gid 모으기)·검색 칸 직접 input·
// 가운데 카드 높이 고정·정책 카드 줄 간격.
describe('지시 349 — 화면 09 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('gid 꼴 communityId 는 «개념 페이지 (N)» 한 묶음으로 모인다 — 긴 식별자 머리글 없음 (항목 1)', async () => {
    stubFetch({
      '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } },
      '/wiki/pages': {
        status: 200,
        body: {
          items: [
            { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', communityId: 'ws-06HCX2YM000000000000000000:b2k5q7cg6v985hvdy8c2pt5mzpp:d', updatedAt: '2026-12-28T00:00:00Z' },
            { id: '2', slug: 'page-2', title: '통합 모드 파사드', bucketId: 'bkt-1', communityId: 'ws-06HCX2YM000000000000000000:3wshack2cygpkxmzz078eb6sr', updatedAt: '2026-12-28T00:00:00Z' },
          ],
          count: 2,
        },
      },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByTestId('wiki-page-list')).toBeInTheDocument());
    expect(screen.getByText('개념 페이지 (2)')).toBeInTheDocument();
    // 긴 gid 는 묶음 이름으로 그려지지 않는다.
    expect(screen.queryByText(/ws-06HCX2YM/)).not.toBeInTheDocument();
  });

  it('검색 칸은 직접 input — fontSize 11px (항목 2)', async () => {
    stubFetch({ '/wiki/pages': { status: 200, body: { items: [], count: 0 } } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByLabelText('페이지 검색')).toBeInTheDocument());
    const input = screen.getByLabelText('페이지 검색') as HTMLInputElement;
    expect(input.tagName).toBe('INPUT');
    expect(input).toHaveStyle({ fontSize: '11px', height: '26px', background: 'rgb(243, 244, 246)' });
  });

  it('가운데 카드는 높이 672px 고정 + 세로 스크롤 (항목 3)', async () => {
    stubFetch({
      '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } },
      '/wiki/pages': { status: 200, body: { items: [{ id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }], count: 1 } },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('페이지 본문')).toBeInTheDocument());
    let card: HTMLElement | null = screen.getByText('페이지 본문').parentElement;
    while (card && card.style.height !== '672px') card = card.parentElement;
    expect(card).not.toBeNull();
    expect(card as HTMLElement).toHaveStyle({ height: '672px', overflowY: 'auto' });
    // «관련 개념» 링크 줄간격 16px (항목 3).
    const link = screen.getByText('· 버킷 = 스토어 = 프로세스');
    expect(link).toHaveStyle({ lineHeight: '16px' });
  });

  it('«위키 정책» 줄간격 16px, 항목 사이 4px (항목 4)', async () => {
    stubFetch({ '/wiki/pages': { status: 200, body: { items: [], count: 0 } } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('위키 정책')).toBeInTheDocument());
    const line = screen.getByText('· 내용 수정은 원본 노트에서');
    expect(line).toHaveStyle({ lineHeight: '16px', marginTop: '4px' });
    const title = screen.getByText('위키 정책');
    expect(title).toHaveStyle({ marginBottom: '6px' });
  });
});

// 지시 352 — 화면 09 보정: 왼쪽 목록 페이지 줄 들여쓰기, 목록 아래 두 줄 묶음.
describe('지시 352 — 화면 09 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('페이지 줄 — 안쪽 여백 «0 4px», 왼쪽 여백 0, 폭 100% (항목 1)', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: pageList } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('페이지 1')).toBeInTheDocument());
    // 페이지 줄 단추 — 4px 들여쓰기 (목업 글자 x=264), 고른 줄 바탕은 x=252~468.
    const row = screen.getByRole('button', { name: '스토어 분할 규칙' });
    expect(row).toHaveStyle({ padding: '0px 4px', marginLeft: '0px', width: '100%' });
  });

  it('목록 아래 두 줄 — 한 묶음, 줄간격 16px (항목 2)', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: pageList } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('페이지 1')).toBeInTheDocument());
    const footer = screen.getByTestId('wiki-list-footer');
    expect(footer).toHaveStyle({ 'flex-direction': 'column', gap: '0px' });
    expect(screen.getByText(/페이지 1/)).toHaveStyle({ lineHeight: '16px' });
    expect(screen.getByText(/· 커뮤니티/)).toHaveStyle({ lineHeight: '16px' });
    expect(screen.getByText('생성: 그래프 → 위키 변환')).toHaveStyle({ lineHeight: '16px' });
    // 생성 안내는 묶음 안의 두 번째 줄.
    expect(footer.contains(screen.getByText('생성: 그래프 → 위키 변환'))).toBe(true);
  });
});

// 지시 370 — 화면 09 보정: «목차»와 «위키 작업» 사이 가로줄의 여백 — 위 4px
// 끌어올림으로 가로줄·«위키 작업»·단추를 목업 위치(220·235·256·292)로 올림.
describe('지시 370 — 화면 09 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  function stubSelected() {
    stubFetch({
      '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } },
      '/wiki/pages': { status: 200, body: pageList },
    });
  }

  it('«목차»와 «위키 작업» 사이 가로줄 — 여백 «-4px 0 4px» (항목 1)', async () => {
    stubSelected();
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('페이지 1')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('위키 작업')).toBeInTheDocument());
    // «위키 작업»의 형제 가로줄 — 윗변 끌어올림, 아랫변 4px.
    const divider = screen.getByText('위키 작업').previousElementSibling as HTMLElement;
    expect(divider).toHaveStyle({ borderTop: '1px solid #e5e7eb', margin: '-4px 0px 4px' });
  });

  it('«위키 작업» 아래 단추 두 개가 그대로 있다 (항목 1)', async () => {
    stubSelected();
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('페이지 1')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('위키 작업')).toBeInTheDocument());
    const heading = screen.getByText('위키 작업');
    expect(heading).toHaveStyle({ fontSize: '11px', fontWeight: 700 });
    // 단추 두 개 — 높이 28, 폭 200 (목업대로).
    const regen = screen.getByRole('button', { name: '위키 전체 재생성' });
    const exportBtn = screen.getByRole('button', { name: '마크다운 내보내기' });
    expect(regen).toHaveStyle({ height: '28px', width: '200px' });
    expect(exportBtn).toHaveStyle({ height: '28px', width: '200px' });
    expect(heading.nextElementSibling).toBe(regen);
  });
});

// 지시 375 — 화면 09 보정: «위키 정책» 카드 패딩 «20px» → «12px 20px 0» —
// 카드 아랫변을 목업(392~588)에 가깝게 (안쪽 내용 183 + 위 12 = 195).
describe('지시 375 — 화면 09 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('«위키 정책» 카드 패딩 «12px 20px 0», minHeight 196 유지 (항목 1)', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: pageList } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('위키 정책')).toBeInTheDocument());
    const title = screen.getByText('위키 정책');
    let card: HTMLElement | null = title;
    while (card && !(card.getAttribute('style') ?? '').includes('min-height: 196px')) card = card.parentElement;
    expect(card).not.toBeNull();
    expect(card).toHaveStyle({ padding: '12px 20px 0', 'min-height': '196px' });
  });
});

// 지시 378 — 화면 09 보정: 실제 목록이 있어도 목록 끝에 가로줄 + «보조»
// 묶음(«고아 노드 페이지»·«검수 대기 페이지»)을 목 자료(data-mock)로 그린다.
// 누르는 동작이 없고 바닥 글자(페이지 N · 커뮤니티 N개)와 겹치지 않는다.
describe('지시 378 — 화면 09 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('실제 목록이 있어도 목록 끝에 «보조» 묶음 3줄이 보인다', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: pageList } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('위키 정책')).toBeInTheDocument());
    // 묶음 머리글 + 페이지 행 2개.
    expect(screen.getByText('보조')).toBeInTheDocument();
    expect(screen.getByText('고아 노드 페이지')).toBeInTheDocument();
    expect(screen.getByText('검수 대기 페이지')).toBeInTheDocument();
    // 묶음 줄에 가로줄(위 테두리)이 있다 — 목업 y=540 가로줄.
    // 지시 424: «보조» 머리글은 «예시» 표시(MockNote)와 한 줄 — 묶음 컨테이너는
    // 머리글 줄의 조상이다.
    const supplementary = screen.getByText('보조').parentElement?.parentElement;
    expect(supplementary?.getAttribute('style')).toContain('border-top: 1px solid');
    expect(supplementary?.getAttribute('data-mock')).toBe('true');
    // 지시 424: «보조» 머리글 줄에 «예시» 표시 1개.
    expect(screen.getByText('보조').parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });

  it('«보조» 묶음은 누르는 동작이 없다 (신규 호출 없음)', async () => {
    const { fn } = stubFetch({ '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: pageList } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('위키 정책')).toBeInTheDocument());
    const before = fn.mock.calls.length;
    fireEvent.click(screen.getByText('고아 노드 페이지'));
    fireEvent.click(screen.getByText('검수 대기 페이지'));
    expect(fn.mock.calls.length).toBe(before);
  });

  it('«보조» 묶음은 목록 스크롤 안에 있다 — 바닥 글자와 겹치지 않는다', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: pageList } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('위키 정책')).toBeInTheDocument());
    // 바닥 글자(«페이지 N») 묶음과 «보조» 묶음이 형제가 아니다 — «보조»는 목록
    // 스크롤 안에 들어 있어 흐름상 위에 놓인다.
    const footer = screen.getByTestId('wiki-list-footer');
    const supplementary = screen.getByText('보조').parentElement as HTMLElement;
    expect(footer).not.toContainElement(supplementary);
    // «보조»의 조상 중 목록 스크롤(overflow-y)이 있다 — 목록 버튼과 같은 스크롤.
    const pageBtn = screen.getAllByText('스토어 분할 규칙')[0] as HTMLElement;
    let node: HTMLElement | null = supplementary;
    let scroller: HTMLElement | null = null;
    while (node && node !== document.body) {
      if ((node.getAttribute('style') ?? '').includes('overflow-y')) { scroller = node; break; }
      node = node.parentElement;
    }
    expect(scroller).not.toBeNull();
    expect(scroller).toContainElement(pageBtn);
  });
});

describe('지시 387 — 화면 09 보정', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('목록 패널 안쪽 여백은 12px이고 검색 칸·선택 줄은 폭 100%(216px)이다', async () => {
    stubFetch({ '/wiki/pages/page-1': { status: 200, body: { slug: 'page-1', title: '스토어 분할 규칙', bodyMarkdown: '페이지 본문', updatedAt: '2026-12-28T00:00:00Z' } }, '/wiki/pages': { status: 200, body: {"items": [{"id": "1", "slug": "page-1", "title": "스토어 분할 규칙", "bucketId": "bkt-1", "updatedAt": "2026-12-28T00:00:00Z"}], "count": 1} } });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByTestId('wiki-page-list')).toBeInTheDocument());
    const card = screen.getByTestId('wiki-page-list');
    expect(card.style.padding).toBe('20px 12px');
    const input = screen.getByLabelText('페이지 검색') as HTMLElement;
    expect(input.style.width).toBe('100%');
    const row = screen.getAllByText('스토어 분할 규칙')[0];
    expect(row.closest('button')?.style.width).toBe('100%');
    expect(row.closest('button')?.style.background).toBe('rgb(239, 246, 255)');
  });
});

// 지시 424 — 사용성 보정 P4: 화면 09 반응 없는 단추·목 묶음 «예시» 표시.
describe('지시 424 — 사용성 보정 (화면 09)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('«원본 노트 열기»·«그래프에서 보기» 단추가 비활성(aria-disabled)이고 title «준비 중인 기능입니다»를 가진다', async () => {
    stubFetch({
      '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '본문', updatedAt: '2026-12-28T00:00:00Z' } },
      '/wiki/pages': { status: 200, body: { items: [{ id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }], count: 1 } },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙').length).toBeGreaterThanOrEqual(2));
    fireEvent.click(screen.getAllByText('스토어 분할 규칙')[0]);
    const openNote = await screen.findByRole('button', { name: '원본 노트 열기' });
    expect(openNote).toHaveAttribute('disabled');
    expect(openNote).toHaveAttribute('aria-disabled', 'true');
    expect(openNote).toHaveAttribute('title', '준비 중인 기능입니다');
    const viewGraph = screen.getByRole('button', { name: '그래프에서 보기' });
    expect(viewGraph).toHaveAttribute('disabled');
    expect(viewGraph).toHaveAttribute('aria-disabled', 'true');
    expect(viewGraph).toHaveAttribute('title', '준비 중인 기능입니다');
  });

  it('목 상수 묶음(«보조»·«관련 개념»·«이 페이지를 만든 결정»)에 «예시» 표시가 붙는다', async () => {
    stubFetch({
      '/wiki/pages/page-1': { status: 200, body: { id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', bodyMarkdown: '본문', updatedAt: '2026-12-28T00:00:00Z' } },
      '/wiki/pages': { status: 200, body: { items: [{ id: '1', slug: 'page-1', title: '스토어 분할 규칙', bucketId: 'bkt-1', updatedAt: '2026-12-28T00:00:00Z' }], count: 1 } },
    });
    render(<WikiPage />);
    await waitFor(() => expect(screen.getByText('위키 정책')).toBeInTheDocument());
    // «보조» 머리글 줄.
    expect(screen.getByText('보조').parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
    // 본문 블록 제목 줄 2개.
    fireEvent.click(screen.getAllByText('스토어 분할 규칙')[0]);
    const related = await screen.findByText('관련 개념');
    expect(related.parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
    const decisions = screen.getByText('이 페이지를 만든 결정');
    expect(decisions.parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });
});
