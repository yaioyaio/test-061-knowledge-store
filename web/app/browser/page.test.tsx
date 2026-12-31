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
    // 지시 341 항목 3: 패널은 «▸ 다른 버킷» 나무 줄 모양 — 이름은 «▸ » 접두어와
    // 한 텍스트 노드에 있다.
    expect(screen.getByText('▸ 다른 버킷')).toBeInTheDocument();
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
  it('버킷 목록이 두 개면 «▾ 내 워크스페이스»와 두 이름이 이름순으로 보인다', async () => {
    setup(); render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByTestId('browser-bucket-item')).toHaveLength(3));
    const items = screen.getAllByTestId('browser-bucket-item');
    // 지시 341 항목 3: 첫 줄은 «▾ 내 워크스페이스», 버킷 줄은 «▸ 이름» 나무 모양.
    expect(items.map((el) => el.textContent)).toEqual(['▾ 내 워크스페이스', '▸ 가', '▸ 나']);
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
  // 지시 341: 다른 describe처럼 시험 사이에 cleanup — 없으면 다음 시험(지시 301)이
  // 이 시험의 패널·단추 참조와 섞여 false 결과가 난다.
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('패널 목 자료·가져오기·콘솔이 보인다', async () => {
    // 지시 341 항목 3: 실제 버킷이 0개일 때만 목업 나무 전체(«▾ 내 워크스페이스»,
    // «code.rl (1,204)»)를 목 자료로 그린다 — 빈 상태 기준선으로 확인한다.
    stubFetch({ '/buckets': { status: 200, body: { items: [], count: 0 } }, '/graph/explore': { status: 200, body: { nodes: [], edges: [], meta: { totalNodes: 0, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } } });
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
  it('버킷 단추는 패널 안에 있고 «아카이브» «링크 스토어» 목 구역은 구역 앞에 가로줄이 있다', async () => {
    // 지시 341 항목 3: 목록 상자(browser-bucket-list)는 없애고 단추들이 패널에
    // 바로 놓인다 — 실제 버킷이 있으면 목업 나무 대신 실제 목록이 나무 모양이다.
    stubFetch({ '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }], count: 1 } }, '/graph/explore': { status: 200, body: { nodes: [nodeDetail], edges: [], meta: { totalNodes: 1, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } } });
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByTestId('browser-bucket-item').length).toBeGreaterThanOrEqual(2));
    const first = screen.getAllByTestId('browser-bucket-item')[0];
    expect(first.getAttribute('style')).toContain('flex: 0 0 auto');
    expect(first.getAttribute('style')).toContain('min-height: 24px');
    const panel = screen.getAllByTestId('browser-bucket-panel')[0];
    expect(panel.contains(first)).toBe(true);
    // 첫 줄 «▾ 내 워크스페이스», 버킷 줄 «▸ 가» — 목업 나무 모양.
    expect(first.textContent).toBe('▾ 내 워크스페이스');
    expect(screen.getByText('▸ 가')).toBeInTheDocument();
    // «아카이브» «링크 스토어» 구역은 목 자료로 남아 있고 가로줄(borderTop)이 있다.
    const archive = screen.getByText('아카이브');
    expect(archive.getAttribute('style')).toContain('border-top: 1px solid rgb(229, 231, 235)');
    expect(screen.getByText('링크 스토어')).toBeInTheDocument();
    // 패널 높이 672px 고정.
    expect(panel.getAttribute('style')).toContain('height: 672px');
  });
  it('표가 스크롤 상자 안에 있고 maxHeight가 216px이다', async () => {
    stubFetch({ '/buckets': { status: 200, body: { items: [], count: 0 } }, '/graph/explore': { status: 200, body: { nodes: [nodeDetail], edges: [], meta: { totalNodes: 1, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } } });
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByTestId('browser-table-scroll')).toHaveLength(1));
    const scroll = screen.getAllByTestId('browser-table-scroll')[0];
    // 지시 341 항목 9: 260 → 216(머리 32 + 5줄 × 36 + 여유 4) — 콘솔이 y≈392 에 온다.
    expect(scroll.getAttribute('style')).toContain('max-height: 216px');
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

// 지시 341 — 화면 24 보정: 숨김 제목·나무 패널·투명 카드·표 고정 폭·쪽 줄·콘솔.
describe('지시 341 — 화면 24 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  function stubNodes() {
    return stubFetch({
      '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }], count: 1 } },
      '/graph/explore': { status: 200, body: { nodes: [nodeDetail], edges: [], meta: { totalNodes: 1, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } },
    });
  }
  it('제목 «데이터 브라우저»는 화면 밖 숨김, 패널 밖 흰 카드 없음 (항목 1·4)', async () => {
    stubNodes();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByTestId('browser-bucket-item').length).toBeGreaterThanOrEqual(2));
    // 숨김 제목 — clip 스타일이 있다 (지시 174 D «제목이 한 번만»과 같은 방식).
    const heading = screen.getByText('데이터 브라우저');
    expect(heading.getAttribute('style')).toContain('clip: rect(0px 0px 0px 0px)');
    // 도구 줄·표·쪽 줄을 감싸던 흰 카드 — 투명·테두리 없음·패딩 0.
    const table = screen.getByLabelText('노드 목록');
    const wrapper = table.closest('div[style*="padding: 0px"]');
    expect(wrapper).not.toBeNull();
  });

  it('표는 고정 폭(tableLayout fixed)과 colgroup — 여섯 칸 폭이 목업과 같다 (항목 5·11)', async () => {
    stubNodes();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByLabelText('노드 목록')).toBeInTheDocument());
    const table = screen.getByLabelText('노드 목록');
    expect(table.getAttribute('style')).toContain('table-layout: fixed');
    const cols = [...table.querySelectorAll('colgroup col')].map((c) => c.getAttribute('style'));
    expect(cols).toContain('width: 222px;');
    expect(cols).toContain('width: 156px;');
    expect(cols).toContain('width: 78px;');
    expect(cols).toContain('width: 94px;');
    expect(cols).toContain('width: 86px;');
    // 머리띠 첫·끝 칸 반지름 6 (항목 6).
    const ths = [...table.querySelectorAll('th')];
    expect(ths[0].getAttribute('style')).toContain('border-radius: 6px 0px 0px 6px');
    expect(ths[ths.length - 1].getAttribute('style')).toContain('border-radius: 0px 6px 6px 0px');
  });

  it('쪽 줄 — 쪽 크기 상자 폭 120 가운데 정렬, 이전·다음은 테두리 없는 글자 (항목 7)', async () => {
    stubNodes();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByLabelText('노드 목록')).toBeInTheDocument());
    const sel = screen.getByLabelText('쪽 크기');
    expect(sel.getAttribute('style')).toContain('width: 120px');
    expect(sel.getAttribute('style')).toContain('text-align: center');
    const prev = screen.getByRole('button', { name: /이전/ });
    expect(prev.getAttribute('style')).toContain('background: none');
  });

  it('콘솔 카드 — 테두리 없음·패딩 18·높이 352, 실행 단추는 쿼리 줄 오른쪽 96폭 (항목 8·9)', async () => {
    stubNodes();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByTestId('browser-console').length).toBe(1));
    const consoleEl = screen.getAllByTestId('browser-console')[0];
    const style = consoleEl.getAttribute('style') ?? '';
    // Card 컴포넌트는 border:none을 «border: medium»으로 그린다 — 테두리 두께 없이
    // 안 보이게 된다.
    expect(style).toContain('border: medium');
    expect(style).toContain('padding: 18px');
    expect(style).toContain('min-height: 352px');
    // 실행 단추 — 쿼리 Stack과 같은 줄(hAlign between), 96폭.
    const run = screen.getByText('실행 ⌘↵');
    expect(run.getAttribute('style')).toContain('width: 96px');
    expect(run.getAttribute('style')).toContain('flex: 0 0 96px');
    // 표 스크롤 상자는 216px (항목 9).
    const scroll = screen.getAllByTestId('browser-table-scroll')[0];
    expect(scroll.getAttribute('style')).toContain('max-height: 216px');
  });
});

// 지시 349 — 화면 24 보정: 실행 단추 높이, 콘솔 표 칸 폭, 탭 단추 한 덩어리.
describe('지시 349 — 화면 24 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function stubNodes349() {
    return stubFetch({
      '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }], count: 1 } },
      '/graph/explore': { status: 200, body: { nodes: [{ gid: 'ws1:bkt-1:n1', label: '스토어 분할 규칙', type: 'Concept', bucketId: 'b1', bucketName: '가', confidenceTag: 'EXTRACTED', confidence: 1 }], edges: [], meta: { totalNodes: 1, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } },
    });
  }

  it('«실행 ⌘↵» 단추는 높이 28px, 위 여백 -3px (지시 349 항목 1 → 지시 352 화면 24 항목 2)', async () => {
    stubNodes349();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('실행 ⌘↵')).toBeInTheDocument());
    const run = screen.getByText('실행 ⌘↵');
    // 지시 352 화면 24 항목 2: 위 여백 6px → -3px (목업 y=436).
    expect(run).toHaveStyle({ height: '28px', marginTop: '-3px', width: '96px' });
  });

  it('콘솔 결과 표는 고정 레이아웃 — 첫 칸 252px, 둘째 250px (항목 2)', async () => {
    stubNodes349();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByLabelText('콘솔 결과')).toBeInTheDocument());
    const table = screen.getByLabelText('콘솔 결과');
    expect(table).toHaveStyle({ tableLayout: 'fixed' });
    const cols = [...table.querySelectorAll('colgroup col')].map((c) => c.getAttribute('style'));
    expect(cols).toEqual(['width: 252px;', 'width: 250px;', null]);
  });

  it('탭 단추 3개는 한 덩어리 — 폭 62/62/88, 경계 테두리 겹침 (항목 3)', async () => {
    stubNodes349();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '노드' })).toBeInTheDocument());
    const node = screen.getByRole('button', { name: '노드' });
    const edge = screen.getByRole('button', { name: '엣지' });
    const bring = screen.getByRole('button', { name: '가져오기' });
    const group = node.parentElement as HTMLElement;
    expect(group.style.display).toBe('inline-flex');
    expect(edge.parentElement).toBe(group);
    expect(bring.parentElement).toBe(group);
    expect(node).toHaveStyle({ width: '62px', borderRadius: '6px 0 0 6px' });
    expect(edge).toHaveStyle({ width: '62px', marginLeft: '-1px' });
    expect(bring).toHaveStyle({ width: '88px', marginLeft: '-1px', borderRadius: '0 6px 6px 0' });
  });
});

// 지시 352 — 화면 24 보정: 표 세로 금 제거(가로 금만), «실행 ⌘↵» 위 여백.
describe('지시 352 — 화면 24 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  function stubNodes352() {
    return stubFetch({
      '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }], count: 1 } },
      '/graph/explore': { status: 200, body: { nodes: [nodeDetail], edges: [], meta: { totalNodes: 1, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } },
    });
  }

  it('노드 표 줄 — 가로 금만, 세로 금 없음 (항목 1)', async () => {
    stubNodes352();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByLabelText('노드 목록')).toBeInTheDocument());
    const row = screen.getByLabelText('노드 목록').querySelector('tbody tr') as HTMLTableRowElement;
    expect(row).toHaveStyle({ borderBottom: '1px solid rgb(229, 231, 235)' });
    const style = row.getAttribute('style') ?? '';
    // 전체 테두리(border:)가 아닌 borderBottom 만.
    expect(style).not.toMatch(/border: 1px solid/);
    // 여섯 칸 모두 세로 금 없음 — border: none 은 jsdom 이 «border: medium»
    // (테두리 종류 기본값)으로 정규화하므로 테두리 종류로 확인한다.
    for (const td of Array.from(row.querySelectorAll('td'))) {
      expect(td).toHaveStyle({ borderTopStyle: 'none', borderRightStyle: 'none', borderBottomStyle: 'none', borderLeftStyle: 'none' });
    }
  });

  it('«실행 ⌘↵» 단추 위 여백 -3px (항목 2)', async () => {
    stubNodes352();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('실행 ⌘↵')).toBeInTheDocument());
    expect(screen.getByText('실행 ⌘↵')).toHaveStyle({ marginTop: '-3px' });
  });
});

// 지시 356 — 화면 24 보정: 엣지 안내 글자를 표 위 한 줄에서 쪽 줄 옆으로.
describe('지시 356 — 화면 24 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('엣지 탭 안내 글자는 쪽 줄 («총 …») 옆에 있다 — 표 위 한 줄 아님', async () => {
    vi.stubGlobal('fetch', stubExplore([], { first: { nodes: [exploreNode], edges: [exploreEdge], nextCursor: null, hasMore: false, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 1, totalNodes: 1 } } }));
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙').length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getByRole('button', { name: '엣지' }));
    const notice = await screen.findByText('이 쪽의 노드들 사이 엣지만 표시합니다 (1건)');
    // 글자 크기·색은 쪽 줄과 같은 자리 규격 (10px #9ca3af).
    expect(notice).toHaveStyle({ fontSize: '10px', color: 'rgb(156, 163, 175)' });
    // 쪽 줄 («총 1엣지 · 페이지 …») 와 같은 묶음의 형제. 지시 388 화면 24:
    // 엣지 탭에서는 건수가 실제 엣지 건수 «총 N엣지»로 (이전 «총 N노드»에서
    // 정확한 갱신 — 지시 356 당시 값 1노드는 노드 탭 기준이었다).
    const countLine = screen.getByText(/총 1엣지 · 페이지/);
    expect(notice.parentElement).toBe(countLine.parentElement);
    // 엣지 표 위에는 이 글자가 없다 — 표 스크롤 칸의 형제가 아니다.
    const table = screen.getByLabelText('엣지 목록');
    expect(table.parentElement!.contains(notice)).toBe(false);
  });
});

// 지시 370 — 화면 24 보정: 콘솔 결과 행 높이 22·칸 패딩 «3px 8px», 안내 줄
// 둘째 항목(«콘솔 쿼리는…» 줄)만 위 여백 30px.
describe('지시 370 — 화면 24 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function stubNodes370() {
    return stubFetch({
      '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }], count: 1 } },
      '/graph/explore': { status: 200, body: { nodes: [nodeDetail], edges: [], meta: { totalNodes: 1, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } },
    });
  }

  it('콘솔 결과 행 높이 22px — 칸 패딩 «3px 8px» (항목 1)', async () => {
    stubNodes370();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('실행 ⌘↵')).toBeInTheDocument());
    const table = screen.getByLabelText('콘솔 결과');
    const row = table.querySelector('tbody tr') as HTMLTableRowElement;
    expect(row).toHaveStyle({ height: '22px' });
    for (const td of Array.from(row.querySelectorAll('td'))) {
      expect(td).toHaveStyle({ padding: '3px 8px' });
    }
  });

  it('«콘솔 쿼리는…» 안내 줄만 위 여백 30px — 주의 줄은 그대로 (항목 1)', async () => {
    stubNodes370();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('실행 ⌘↵')).toBeInTheDocument());
    const warning = screen.getByText('주의: 안전 모드(--safe) 권장 — 라벨 없는 CREATE / LIMIT 없는 MATCH 차단');
    expect(warning).toHaveStyle({ marginTop: '0px' });
    const last = screen.getByText('콘솔 쿼리는 대상 버킷 스토어 1개에만 실행됨 — 워크스페이스 전체는 통합 검색(화면 07) 사용');
    expect(last).toHaveStyle({ marginTop: '30px' });
  });
});

// 지시 378 — 화면 24 보정: «CSV 내보내기» 단추를 목업 위치(x=1140, 폭 104)로 —
// 도구 줄 내용 끝(1252)에서 marginRight 8 → 왼쪽 변 1140. 글자는 목업처럼
// 중심 x=1207 (버튼 기준 +67) — paddingLeft 35 · paddingRight 5.
describe('지시 378 — 화면 24 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function stubNodes378() {
    return stubFetch({
      '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }], count: 1 } },
      '/graph/explore': { status: 200, body: { nodes: [nodeDetail], edges: [], meta: { totalNodes: 1, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } },
    });
  }

  it('«CSV 내보내기» 단추 폭 104 · 오른쪽 여백 8 (왼쪽 변 x=1140)', async () => {
    stubNodes378();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'CSV 내보내기' })).toBeInTheDocument());
    const csv = screen.getByRole('button', { name: 'CSV 내보내기' });
    expect(csv).toHaveStyle({ width: '104px', marginRight: '8px' });
  });

  it('양쪽 여백 4px · 한 줄 (지시 383)', async () => {
    stubNodes378();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'CSV 내보내기' })).toBeInTheDocument());
    const csv = screen.getByRole('button', { name: 'CSV 내보내기' });
    expect(csv).toHaveStyle({ paddingLeft: '4px', paddingRight: '4px', whiteSpace: 'nowrap' });
  });

  it('동작 유지 — 누르면 text/csv Blob으로 한 번 불린다', async () => {
    stubNodes378();
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'CSV 내보내기' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'CSV 내보내기' }));
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect((createSpy.mock.calls[0][0] as Blob).type).toBe('text/csv;charset=utf-8');
    createSpy.mockRestore(); revokeSpy.mockRestore();
  });
});

describe('지시 383 — 화면 24 보정', () => {
  it('CSV 내보내기 단추는 양쪽 여백 4px이고 글자가 한 줄이다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }], count: 1 } },
      '/graph/explore': { status: 200, body: { nodes: [nodeDetail], edges: [], meta: { totalNodes: 1, storesQueried: 1, note: '' }, hasMore: false, nextCursor: null } },
    });
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'CSV 내보내기' })).toBeInTheDocument());
    const btn = screen.getByRole('button', { name: 'CSV 내보내기' });
    expect(btn.style.paddingLeft).toBe('4px');
    expect(btn.style.paddingRight).toBe('4px');
    expect(btn.style.whiteSpace).toBe('nowrap');
    expect(btn.style.width).toBe('104px');
  });
});

// 지시 388 — 화면 24 보정: 엣지 탭일 때 쪽 줄의 건수 글이 «총 N노드»가 아니라
// 실제 엣지 건수 «총 N엣지»로 나온다 (메타 edgeCount). 노드 탭 글은 그대로.
describe('지시 388 — 화면 24 보정', () => {
  // 지시 383 블록이 cleanup 없이 렌더를 남겨 두어(그 블록의 afterEach 부재)
  // 전체 실행에서 «엣지» 단추가 중복 잡히는 일이 있어 내 시험 전에 정리한다.
  beforeEach(() => { cleanup(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('엣지 탭에서는 «총 N엣지»로 나온다 — 실제 엣지 건수', async () => {
    vi.stubGlobal('fetch', stubExplore([], { first: { nodes: [exploreNode], edges: [exploreEdge], nextCursor: null, hasMore: false, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 14, totalNodes: 1649 } } }));
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('총 1,649노드 · 페이지 1 / 17')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '엣지' }));
    // 엣지 탭 — 건수는 메타 edgeCount(14), 글은 «총 14엣지» (지시 356 시험과
    // 같은 findBy 대기 — 탭 전환 뒤 쪽 줄 다시 그리기는 비동기로 반영된다).
    await screen.findByText(/총 14엣지 · 페이지/);
    expect(screen.queryByText(/총 1,649노드/)).toBeNull();
  });

  it('노드 탭 글은 그대로다 — «총 N노드»', async () => {
    vi.stubGlobal('fetch', stubExplore([], { first: { nodes: [exploreNode], edges: [exploreEdge], nextCursor: null, hasMore: false, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 14, totalNodes: 1649 } } }));
    render(<DataBrowserPage />);
    // 노드 탭(기본) — 총 노드 건수 그대로. explore는 비동기 로드라 대기한다.
    await waitFor(() => expect(screen.getByText('총 1,649노드 · 페이지 1 / 17')).toBeInTheDocument());
    expect(screen.queryByText(/총 14엣지/)).toBeNull();
  });

  it('엣지 탭에서 엣지가 0건이면 «총 0엣지»로 나온다', async () => {
    vi.stubGlobal('fetch', stubExplore([], { first: { nodes: [exploreNode], edges: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, nodeCount: 1, edgeCount: 0, totalNodes: 5 } } }));
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('총 5노드 · 페이지 1 / 1')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '엣지' }));
    await screen.findByText(/총 0엣지 · 페이지/);
  });
});

// 지시 395 — 화면 24 보정: 왼쪽 «워크스페이스» 패널 두 가지. (1) «아카이브»·
// «링크 스토어» 구역 파일 줄 들여쓰기 32px → 16px (목업 x=276 = 제목+16).
// (2) 버킷 줄마다 바로 아래 스토어 파일 줄 «<버킷 id>.rl» (목업 x=292) —
// 파일 이름·노드 수 자료가 없어 목 자료(data-mock).
describe('지시 395 — 화면 24 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('«아카이브» «링크 스토어» 구역 파일 줄은 제목에서 16px 들여쓰기다', async () => {
    stubFetch({ '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }], count: 1 } }, '/graph/explore': { status: 200, body: { nodes: [], edges: [], meta: { totalNodes: 0, storesQueried: 0, note: '' }, hasMore: false, nextCursor: null } } });
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('아카이브')).toBeInTheDocument());
    // 목업 x=276 (제목 x=260 에서 16px) — 기존 32px(≈293)에서 고침.
    expect(screen.getByText('code.rl (아카이브)')).toHaveStyle({ marginLeft: '16px' });
    expect(screen.getByText('links.rl (gid 참조 214)')).toHaveStyle({ marginLeft: '16px' });
    // 구역 제목 자체는 0px (목업 x=260).
    expect(screen.getByText('아카이브')).toHaveStyle({ marginLeft: '0px' });
  });

  it('버킷 줄마다 바로 아래 스토어 파일 줄 «<버킷 id>.rl»이 목 자료로 있다', async () => {
    stubFetch({ '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }, { id: 'b2', name: '나' }], count: 2 } }, '/graph/explore': { status: 200, body: { nodes: [], edges: [], meta: { totalNodes: 0, storesQueried: 0, note: '' }, hasMore: false, nextCursor: null } } });
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('▸ 가')).toBeInTheDocument());
    // 파일 이름·노드 수 자료가 없어 목 자료 — «<버킷 id>.rl» (지시 395 항목 2).
    expect(screen.getByText('b1.rl')).toHaveAttribute('data-mock', 'true');
    expect(screen.getByText('b2.rl')).toHaveAttribute('data-mock', 'true');
    // x 위치는 목업대로 버킷 줄(16px)에서 +16 = 32px, 글자 11px.
    expect(screen.getByText('b1.rl')).toHaveStyle({ marginLeft: '32px', fontSize: '11px' });
    // 버킷 줄(button) 바로 뒤 형제가 스토어 파일 줄이다 (Fragment 형제).
    const bucketBtn = screen.getByText('▸ 가');
    expect(bucketBtn.nextElementSibling?.textContent).toBe('b1.rl');
  });

  it('고른 버킷의 스토어 파일 줄은 #6b7280, 나머지 버킷 것은 #9ca3af이다 (목업 :50·:52)', async () => {
    stubFetch({ '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }, { id: 'b2', name: '나' }], count: 2 } }, '/graph/explore': { status: 200, body: { nodes: [], edges: [], meta: { totalNodes: 0, storesQueried: 0, note: '' }, hasMore: false, nextCursor: null } } });
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('▸ 가')).toBeInTheDocument());
    // 기본(전체) — 고른 버킷 없음: 두 줄 모두 #9ca3af (목업 ▸ 줄 색).
    expect(screen.getByText('b1.rl')).toHaveStyle({ color: 'rgb(156, 163, 175)' });
    fireEvent.click(screen.getByText('▸ 나'));
    await waitFor(() => expect(screen.getByText('b2.rl')).toHaveStyle({ color: 'rgb(107, 114, 128)' }));
    expect(screen.getByText('b1.rl')).toHaveStyle({ color: 'rgb(156, 163, 175)' });
  });
});

describe('지시 397 — 화면 24 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('스토어 파일 줄은 한 줄 말줄임·최대 폭 148px·title로 전체 이름이 있다', async () => {
    stubFetch({ '/buckets': { status: 200, body: { items: [{ id: 'bkt-06HBSG1234567890ABCDEF', name: '가' }], count: 1 } }, '/graph/explore': { status: 200, body: { nodes: [], edges: [], meta: { totalNodes: 0, storesQueried: 0, note: '' }, hasMore: false, nextCursor: null } } });
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('bkt-06HBSG1234567890ABCDEF.rl')).toBeInTheDocument());
    const line = screen.getByText('bkt-06HBSG1234567890ABCDEF.rl');
    expect(line).toHaveAttribute('data-mock', 'true');
    expect(line.getAttribute('title')).toBe('bkt-06HBSG1234567890ABCDEF.rl');
    expect(line).toHaveStyle({ display: 'block', maxWidth: '148px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginLeft: '32px', fontSize: '11px' });
  });
});

// 지시 424 — 사용성 보정 P4: 화면 24 반응 없는 단추·목 묶음 «예시» 표시.
describe('지시 424 — 사용성 보정 (화면 24)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  function stubNodes424() {
    return stubFetch({
      '/buckets': { status: 200, body: { items: [{ id: 'b1', name: '가' }], count: 1 } },
      '/graph/explore': { status: 200, body: { nodes: [], edges: [], meta: { storesQueried: 1, nodeCount: 0 }, nextCursor: null, hasMore: false } },
    });
  }

  it('«가져오기» 탭 단추는 비활성(title «준비 중인 기능입니다»)이고 «실행 ⌘↵»는 예시 단추(title «예시 화면의 단추입니다»)이다', async () => {
    stubNodes424();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '노드' })).toBeInTheDocument());
    const bring = screen.getByRole('button', { name: '가져오기' });
    expect(bring).toHaveAttribute('aria-disabled', 'true');
    expect(bring).toHaveAttribute('title', '준비 중인 기능입니다');
    const run = screen.getByRole('button', { name: '실행 ⌘↵' });
    expect(run).toHaveAttribute('aria-disabled', 'true');
    expect(run).toHaveAttribute('title', '예시 화면의 단추입니다');
    // 눌러도 요청이 나가지 않는다.
    const before = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.length;
    fireEvent.click(bring);
    fireEvent.click(run);
    expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before);
  });

  it('Cypher 콘솔 제목 줄에 «예시» 표시가 붙는다', async () => {
    stubNodes424();
    render(<DataBrowserPage />);
    await waitFor(() => expect(screen.getByText('Cypher 콘솔 — Relate 직접 쿼리 (읽기 전용 --read-only=live)')).toBeInTheDocument());
    const title = screen.getByText('Cypher 콘솔 — Relate 직접 쿼리 (읽기 전용 --read-only=live)');
    expect(title.parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });
});
