/**
 * 데이터 브라우저 화면 컴포넌트 테스트 (지시 61 B2).
 * 노드 GID 입력 → 상세 조회 동작을 검증한다. fetch는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DataBrowserPage from './page';
import { fatalErrors, watchUnhandledErrors } from '@/src/test-utils/unhandled';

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
  return { fn, calls };
}

/** 노드 상세 스텁 — 서버 NodeResponse 와 같은 키만 담는다 (버킷 이름은 이 응답에 없다). */
const nodeDetail = {
  gid: 'ws1:bkt-1:n1',
  label: '스토어 분할 규칙',
  type: 'Concept',
  confidenceTag: 'EXTRACTED',
  bucketId: 'bkt-1',
  confidence: 0.9,
  source: 'docs/store.md',
  excerpt: '발췌 문장입니다.',
};

describe('데이터 브라우저 화면', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('노드를 조회하면 상세(유형·발췌)를 표시한다', async () => {
    stubFetch({
      '/nodes/': { status: 200, body: nodeDetail },
    });
    const watch = watchUnhandledErrors();
    render(<DataBrowserPage />);
    fireEvent.change(screen.getByLabelText('GID'), { target: { value: nodeDetail.gid } });
    fireEvent.click(screen.getByText('조회'));
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙').length).toBeGreaterThanOrEqual(1));
    expect(screen.getByText('발췌 문장입니다.')).toBeInTheDocument();
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  // 지시 81 D-67 — 버킷 표시: 노드 상세 응답에 이름이 없으므로 버킷 목록으로 푼다.
  it('버킷 목록이 있으면 버킷 이름을 보여 준다', async () => {
    stubFetch({
      '/buckets': {
        status: 200,
        body: { items: [{ id: 'bkt-1', name: '개인 노트' }], count: 1 },
      },
      '/nodes/': { status: 200, body: nodeDetail },
    });
    const watch = watchUnhandledErrors();
    render(<DataBrowserPage />);
    fireEvent.change(screen.getByLabelText('GID'), { target: { value: nodeDetail.gid } });
    fireEvent.click(screen.getByText('조회'));
    await waitFor(() => expect(screen.getAllByText('개인 노트').length).toBeGreaterThanOrEqual(1));
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('버킷 목록에 없는 버킷은 식별자를 보여 준다', async () => {
    stubFetch({
      '/buckets': {
        status: 200,
        body: { items: [{ id: 'bkt-9', name: '다른 버킷' }], count: 1 },
      },
      '/nodes/': { status: 200, body: nodeDetail },
    });
    const watch = watchUnhandledErrors();
    render(<DataBrowserPage />);
    fireEvent.change(screen.getByLabelText('GID'), { target: { value: nodeDetail.gid } });
    fireEvent.click(screen.getByText('조회'));
    // 노드 내용은 뜨고, 버킷 배지는 목록에 없는 bkt-1 이 식별자로 보인다.
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙').length).toBeGreaterThanOrEqual(1));
    expect(screen.getByText('bkt-1')).toBeInTheDocument();
    expect(screen.getAllByText('다른 버킷').length).toBe(1); // 패널에만 있고 배지는 bkt-1
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('버킷 목록 조회가 실패해도 노드 내용은 보인다', async () => {
    stubFetch({
      '/buckets': { status: 500, body: { type: 'about:blank', title: 'Error', status: 500 } },
      '/nodes/': { status: 200, body: nodeDetail },
    });
    const watch = watchUnhandledErrors();
    render(<DataBrowserPage />);
    fireEvent.change(screen.getByLabelText('GID'), { target: { value: nodeDetail.gid } });
    fireEvent.click(screen.getByText('조회'));
    // 목록 실패가 화면 전체 오류가 되지 않는다 — 노드 내용은 뜨고 배지는 식별자로 대체된다.
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙').length).toBeGreaterThanOrEqual(1));
    expect(screen.getByText('발췌 문장입니다.')).toBeInTheDocument();
    expect(screen.getByText('bkt-1')).toBeInTheDocument();
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('GID가 비어 있으면 조회 버튼을 누를 수 없다', async () => {
    stubFetch({});
    render(<DataBrowserPage />);
    const lookupButton = () => screen.getByText('조회').closest('button');
    expect(lookupButton()?.getAttribute('aria-disabled')).toBe('true');
  });

  it('없는 노드(404)를 조회하면 "찾을 수 없습니다" 문구를 보인다', async () => {
    stubFetch({
      '/nodes/': { status: 404, body: { type: 'about:blank', title: 'NotFound', status: 404 } },
    });
    const watch = watchUnhandledErrors();
    render(<DataBrowserPage />);
    fireEvent.change(screen.getByLabelText('GID'), { target: { value: 'ws1:bkt-1:nope' } });
    fireEvent.click(screen.getByText('조회'));
    await waitFor(() =>
      expect(screen.getByText('노드를 찾을 수 없습니다.')).toBeInTheDocument(),
    );
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('서버 오류(500)에서 죽지 않고 오류 문구를 보인다', async () => {
    stubFetch({
      '/nodes/': { status: 500, body: { type: 'about:blank', title: 'Error', status: 500 } },
    });
    const watch = watchUnhandledErrors();
    render(<DataBrowserPage />);
    fireEvent.change(screen.getByLabelText('GID'), { target: { value: 'ws1:bkt-1:n1' } });
    fireEvent.click(screen.getByText('조회'));
    await waitFor(() =>
      expect(screen.getByText('노드 조회에 실패했습니다.')).toBeInTheDocument(),
    );
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('호스트 거부(403 host-not-allowed)면 조치 안내 문구를 보여 준다 (지시 65 D-51)', async () => {
    stubFetch({
      '/nodes/': {
        status: 403,
        body: {
          type: 'https://knowledge-studio.dev/errors/host-not-allowed',
          title: '허용되지 않는 호스트',
          status: 403,
        },
      },
    });
    const watch = watchUnhandledErrors();
    render(<DataBrowserPage />);
    fireEvent.change(screen.getByLabelText('GID'), { target: { value: 'ws1:bkt-1:n1' } });
    fireEvent.click(screen.getByText('조회'));
    await waitFor(() =>
      expect(
        screen.getByText('이 주소로는 서버에 요청할 수 없습니다. 서버 환경변수 ALLOWED_HOSTS에 지금 접속한 주소의 호스트 이름을 추가한 뒤 서버를 다시 시작하세요.'),
      ).toBeInTheDocument(),
    );
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });
});

describe('지시 174 D', () => {
  it('제목이 한 번만 있다', () => {
    render(<DataBrowserPage />);
    expect(screen.getAllByText('데이터 브라우저').length).toBe(1);
  });
});

const exploreNode = { gid: 'ws1:bkt-1:n1', label: '스토어 분할 규칙', type: 'Concept', bucketId: 'bkt-1', bucketName: '지식 / 문서', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'docs/store.md' };
const exploreEdge = { gid: 'e1', sourceGid: 'ws1:bkt-1:n1', targetGid: 'ws1:bkt-1:n2', type: 'REFERENCES' };
function stubExplore(calls: string[], pages: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input); calls.push(url);
    if (url.includes('/graph/explore')) {
      const cur = new URL(url, 'http://x').searchParams.get('cursor');
      const body = pages[cur ?? 'first'] ?? pages['first'];
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 404 });
  });
}
describe('지시 247 — 테이블·쪽·CSV', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('열리면 explore가 (undefined,100,all,undefined)로 불리고 노드 줄이 보인다', async () => {
    const calls: string[] = []; vi.stubGlobal('fetch', stubExplore(calls, { first: { nodes: [exploreNode], edges: [exploreEdge], nextCursor: 'c2', hasMore: true, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 1, totalNodes: 1649 } } }));
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙').length).toBeGreaterThanOrEqual(1));
    const exploreCall = calls.find((c) => c.includes('/graph/explore'))!; expect(exploreCall).toContain('limit=100'); expect(exploreCall).toContain('confidence=all'); expect(exploreCall).not.toContain('cursor=');
    expect(screen.getByText('총 1,649노드 · 페이지 1 / 17')).toBeInTheDocument();
    expect(screen.getAllByText('gid').length).toBeGreaterThanOrEqual(1);
  });
  it('다음 ›은 nextCursor로, 이전은 undefined로 다시 부른다', async () => {
    const calls: string[] = []; vi.stubGlobal('fetch', stubExplore(calls, { first: { nodes: [exploreNode], edges: [], nextCursor: 'c2', hasMore: true, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 0, totalNodes: 1649 } }, c2: { nodes: [exploreNode], edges: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 0, totalNodes: 1649 } } }));
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('총 1,649노드 · 페이지 1 / 17')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '다음 ›' }));
    await waitFor(() => expect(screen.getByText('총 1,649노드 · 페이지 2 / 17')).toBeInTheDocument());
    expect(calls[calls.length - 1]).toContain('cursor=c2');
    expect(screen.getByRole('button', { name: '다음 ›' }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '‹ 이전' }));
    await waitFor(() => expect(screen.getByText('총 1,649노드 · 페이지 1 / 17')).toBeInTheDocument());
    expect(calls[calls.length - 1]).not.toContain('cursor=');
  });
  it('쪽 크기를 50으로 바꾸면 explore가 (undefined,50,all,undefined)로 불린다', async () => {
    const calls: string[] = []; vi.stubGlobal('fetch', stubExplore(calls, { first: { nodes: [], edges: [], nextCursor: null, hasMore: false, meta: { storesQueried: 0, nodeCount: 0, edgeCount: 0, totalNodes: 0 } } }));
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('노드가 없습니다.')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('쪽 크기'), { target: { value: '50' } });
    await waitFor(() => expect(calls[calls.length - 1]).toContain('limit=50'));
  });
  it('엣지 탭을 누르면 엣지 줄이 보이고 explore는 더 불리지 않는다', async () => {
    const calls: string[] = []; vi.stubGlobal('fetch', stubExplore(calls, { first: { nodes: [exploreNode], edges: [exploreEdge], nextCursor: null, hasMore: false, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 1, totalNodes: 1 } } }));
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙').length).toBeGreaterThanOrEqual(1));
    const before = calls.length;
    fireEvent.click(screen.getByRole('button', { name: '엣지' }));
    await waitFor(() => expect(screen.getByText('이 쪽의 노드들 사이 엣지만 표시합니다 (1건)')).toBeInTheDocument());
    expect(screen.getByText('REFERENCES')).toBeInTheDocument();
    expect(calls.length).toBe(before);
  });
  it('CSV 내보내기를 누르면 text/csv Blob으로 한 번 불린다', async () => {
    vi.stubGlobal('fetch', stubExplore([], { first: { nodes: [exploreNode], edges: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 0, totalNodes: 1 } } }));
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test'); const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'CSV 내보내기' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'CSV 내보내기' }));
    expect(createSpy).toHaveBeenCalledTimes(1); expect((createSpy.mock.calls[0][0] as Blob).type).toBe('text/csv;charset=utf-8');
    createSpy.mockRestore(); revokeSpy.mockRestore();
  });
  it('explore가 실패하면 role="alert"가 보이고 gid 조회 카드는 그대로 쓸 수 있다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByLabelText('GID')).toBeInTheDocument();
  });
});

describe('지시 248 — 출처 열·한 줄 말줄임', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('머리가 여섯 열이고 source가 든 노드는 그 값이 보인다', async () => {
    vi.stubGlobal('fetch', stubExplore([], { first: { nodes: [exploreNode], edges: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 0, totalNodes: 1 } } }));
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('docs/store.md')).toBeInTheDocument());
    expect(screen.getByRole('columnheader', { name: '출처' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader')).toHaveLength(9); // 노드 표 6 + 콘솔 결과 3
  });
  it('source가 없는 노드는 — 가 보이고 gid 칸은 nowrap이다', async () => {
    vi.stubGlobal('fetch', stubExplore([], { first: { nodes: [{ gid: 'ws1:bkt-1:n2', label: '무출처 노드', type: 'Concept', bucketId: 'bkt-1', bucketName: '버킷', confidenceTag: 'EXTRACTED', confidence: 0.5 }], edges: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 0, totalNodes: 1 } } }));
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('—')).toBeInTheDocument());
    const gidCell = screen.getAllByText('ws1:bkt-1:n2')[0];
    expect(gidCell.style.whiteSpace).toBe('nowrap');
  });
});

describe('지시 293 — 버킷 패널', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  const exploreBody = { nodes: [nodeDetail], edges: [], meta: { totalNodes: 1, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null };
  function setup() { return stubFetch({ '/buckets': { status: 200, body: { items: [{ id: 'b2', name: '나' }, { id: 'b1', name: '가' }], count: 2 } }, '/graph/explore': { status: 200, body: exploreBody } }); }
  it('버킷 목록이 두 개면 전체 버킷과 두 이름이 이름순으로 보인다', async () => {
    setup(); render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByTestId('browser-bucket-item')).toHaveLength(3));
    const items = screen.getAllByTestId('browser-bucket-item');
    expect(items.map((el) => el.textContent)).toEqual(['전체 버킷', '가', '나']);
  });
  it('버킷 단추를 누르면 explore가 첫 인자 [그 id]로 다시 불리고 aria-pressed가 된다', async () => {
    const { calls } = setup(); render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByTestId('browser-bucket-item')).toHaveLength(3));
    const target = screen.getAllByTestId('browser-bucket-item').find((el) => el.getAttribute('data-bucket-id') === 'b1')!;
    fireEvent.click(target);
    await waitFor(() => expect(calls.filter((c) => c.includes('/graph/explore')).at(-1)).toContain('buckets=b1'));
    expect(target.getAttribute('aria-pressed')).toBe('true');
  });
  it('전체 버킷을 누르면 첫 인자 undefined로 불린다', async () => {
    const { calls } = setup(); render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByTestId('browser-bucket-item')).toHaveLength(3));
    fireEvent.click(screen.getAllByTestId('browser-bucket-item')[1]);
    await waitFor(() => expect(calls.filter((c) => c.includes('/graph/explore')).at(-1)).toContain('buckets=b1'));
    fireEvent.click(screen.getAllByTestId('browser-bucket-item')[0]);
    await waitFor(() => expect(calls.filter((c) => c.includes('/graph/explore')).at(-1)).not.toContain('buckets='));
  });
  it('이미 선택된 것을 다시 눌러도 다시 부르지 않는다', async () => {
    const { calls } = setup(); render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByTestId('browser-bucket-item')).toHaveLength(3));
    fireEvent.click(screen.getAllByTestId('browser-bucket-item')[1]);
    await waitFor(() => expect(calls.filter((c) => c.includes('/graph/explore')).at(-1)).toContain('buckets=b1'));
    const before = calls.filter((c) => c.includes('/graph/explore')).length;
    fireEvent.click(screen.getAllByTestId('browser-bucket-item')[1]);
    expect(calls.filter((c) => c.includes('/graph/explore')).length).toBe(before);
  });
});

describe('지시 297 — 목업 복제', () => {
  it('패널 목 자료·가져오기·콘솔이 보인다', async () => {
    stubFetch({ '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }], count: 1 } }, '/graph/explore': { status: 200, body: { nodes: [], edges: [], meta: { totalNodes: 0, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } } });
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('▾ 내 워크스페이스')).toBeInTheDocument());
    expect(screen.getByText('code.rl (1,204)')).toBeInTheDocument();
    expect(screen.getByText('가져오기')).toBeInTheDocument();
    expect(screen.getByText('Cypher 콘솔 — Relate 직접 쿼리 (읽기 전용 --read-only=live)')).toBeInTheDocument();
    expect(screen.getByText('실행 ⌘↵')).toBeInTheDocument();
    expect(screen.getByText('주의: 안전 모드(--safe) 권장 — 라벨 없는 CREATE / LIMIT 없는 MATCH 차단')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-mock="true"]').length).toBeGreaterThanOrEqual(5);
  });
});

describe('지시 301 — 화면 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('버킷 단추가 줄어들지 않고 목록 상자에 있고 목 글자는 상자 밖이다', async () => {
    stubFetch({ '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }], count: 1 } }, '/graph/explore': { status: 200, body: { nodes: [nodeDetail], edges: [], meta: { totalNodes: 1, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } } });
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByTestId('browser-bucket-item').length).toBeGreaterThanOrEqual(2));
    const first = screen.getAllByTestId('browser-bucket-item')[0];
    expect(first.getAttribute('style')).toContain('flex: 0 0 auto');
    expect(first.getAttribute('style')).toContain('min-height: 24px');
    const list = screen.getAllByTestId('browser-bucket-list')[0];
    expect(list.contains(first)).toBe(true);
    expect(list.textContent).toContain('전체 버킷');
    const panel = screen.getAllByTestId('browser-bucket-panel')[0];
    const mockEl = screen.getAllByText('▾ 내 워크스페이스')[0]; expect(panel.contains(mockEl)).toBe(true); expect(list.contains(mockEl)).toBe(false);
  });
  it('표가 스크롤 상자 안에 있고 maxHeight가 260px이다', async () => {
    stubFetch({ '/buckets': { status: 200, body: { items: [], count: 0 } }, '/graph/explore': { status: 200, body: { nodes: [nodeDetail], edges: [], meta: { totalNodes: 1, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } } });
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByTestId('browser-table-scroll')).toHaveLength(1));
    const scroll = screen.getAllByTestId('browser-table-scroll')[0];
    expect(scroll.getAttribute('style')).toContain('max-height: 260px');
    expect(scroll.querySelector('table')).not.toBeNull();
  });
});

describe('지시 311 — 콘솔 위치', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('콘솔이 오른쪽 칸 안에 있고 노드 목록 표와 같은 부모 안에 있다', async () => {
    stubFetch({ '/buckets': { status: 200, body: { items: [], count: 0 } }, '/graph/explore': { status: 200, body: { nodes: [nodeDetail], edges: [], meta: { totalNodes: 1, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } } });
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByTestId('browser-console')).toHaveLength(1));
    const consoleEl = screen.getAllByTestId('browser-console')[0];
    expect(consoleEl.parentElement).not.toBeNull();
    expect(consoleEl.parentElement!.querySelector('table[aria-label="노드 목록"]')).not.toBeNull();
  });
});
