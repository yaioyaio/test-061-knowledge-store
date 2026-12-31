/**
 * 그래프 탐색기 화면 컴포넌트 테스트 (지시 61 B2).
 * 노드 목록 표시와 신뢰도 필터 동작을 검증한다. fetch는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import GraphExplorerPage from './page';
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

const node = {
  gid: 'ws1:bkt-1:n1',
  label: '스토어 분할 규칙',
  type: 'Concept',
  confidenceTag: 'EXTRACTED',
  bucketName: '지식',
  confidence: 0.9,
};

describe('그래프 탐색기 화면', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('노드 목록을 표시한다', async () => {
    stubFetch({
      '/graph/explore': {
        status: 200,
        body: {
          nodes: [node],
          meta: { storesQueried: 1, nodeCount: 1 },
        },
      },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
    const watch = watchUnhandledErrors();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙').length).toBeGreaterThanOrEqual(1)); // 그림 <title>
    // 지시 341 항목 9: 카드 맨 아래 «노드 N개…» 메타줄은 지웠다 — 필터 카드의
    // «노드 N · 엣지 N» 줄이 남는다.
    expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument();
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('신뢰도 필터를 바꾸면 다시 조회한다', async () => {
    const { calls } = stubFetch({
      '/graph/explore': {
        status: 200,
        body: { nodes: [node], meta: { storesQueried: 1, nodeCount: 1 } },
      },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(calls.filter((c) => c.includes('/graph/explore'))).toHaveLength(1));

    fireEvent.change(screen.getByTestId('graph-confidence-select'), { target: { value: 'exclude-ambiguous' } });
    await waitFor(() =>
      expect(calls.filter((c) => c.includes('/graph/explore'))).toHaveLength(2),
    );
    expect(calls.filter((c) => c.includes('exclude-ambiguous'))).toHaveLength(1);
  });

  it('빈 노드 목록에서 죽지 않고 안내 문구를 보인다', async () => {
    stubFetch({
      '/graph/explore': {
        status: 200,
        body: { nodes: [], meta: { storesQueried: 0, nodeCount: 0 } },
      },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
    const watch = watchUnhandledErrors();
    render(<GraphExplorerPage />);
    await waitFor(() =>
      expect(screen.getByText(/노드가 없습니다/)).toBeInTheDocument(),
    );
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('서버 오류에서 죽지 않고 오류 문구를 보인다', async () => {
    stubFetch({
      '/graph/explore': { status: 500, body: { type: 'about:blank', title: 'Error', status: 500 } },
    });
    const watch = watchUnhandledErrors();
    render(<GraphExplorerPage />);
    await waitFor(() =>
      expect(screen.getByText('그래프를 불러오지 못했습니다.')).toBeInTheDocument(),
    );
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('스토어 잠김(502 store-busy)이면 스토어 문구를 보여 준다 (지시 65 D-51)', async () => {
    stubFetch({
      '/graph/explore': {
        status: 502,
        body: {
          type: 'https://knowledge-studio.dev/errors/store-busy',
          title: '스토어 사용 중',
          status: 502,
        },
      },
    });
    const watch = watchUnhandledErrors();
    render(<GraphExplorerPage />);
    await waitFor(() =>
      expect(
        screen.getByText('그래프 스토어가 다른 작업을 처리 중입니다. 잠시 뒤 다시 시도하세요.'),
      ).toBeInTheDocument(),
    );
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  // ── 지시 157 가: 메타줄에 간선 수를 싣는다 (대조표 화면 08 의 B 줄) ──────────
  // 지시 341 항목 9: 카드 맨 아래 «노드 N개 · 간선 N개 · 스토어 N개 조회» 메타줄은
  // 지웠다 — 위 두 줄(«노드 N · 엣지 N» «표시 중 N (줌 N%)»)만 남는다. 간선 수는
  // «노드 N · 엣지 N» 줄의 엣지 수로 확인한다.

  it('간선 수가 있으면 노드·엣지 줄에 보인다', async () => {
    stubFetch({
      '/graph/explore': {
        status: 200,
        body: {
          nodes: [node],
          edges: [{ gid: 'e1', sourceGid: 'ws1:bkt-1:n1', targetGid: 'ws1:bkt-1:n1', type: 'rel' }],
          meta: { storesQueried: 1, nodeCount: 1, edgeCount: 42 },
        },
      },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙').length).toBeGreaterThanOrEqual(1)); // 그림 <title>
    expect(screen.getByText('노드 1 · 엣지 1')).toBeInTheDocument();
    // 지워진 메타줄의 글자(«간선 42개» «스토어 1개 조회»)는 다시 없다.
    expect(screen.queryByText(/간선 42개/)).not.toBeInTheDocument();
    expect(screen.queryByText(/스토어 1개 조회/)).not.toBeInTheDocument();
  });

  it('간선 수가 없으면 엣지 0으로 보인다', async () => {
    stubFetch({
      '/graph/explore': {
        status: 200,
        body: {
          nodes: [node],
          meta: { storesQueried: 1, nodeCount: 1 },
        },
      },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText('스토어 분할 규칙').length).toBeGreaterThanOrEqual(1)); // 그림 <title>
    expect(screen.queryByText(/간선 /)).not.toBeInTheDocument();
    // 노드 수 자리만큼은 그대로 남는다.
    expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument();
  });
});

describe('지시 187 AF — 그래프 틀', () => {
  function stubEmpty() {
    return stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [], meta: { storesQueried: 1, nodeCount: 0 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
  }
  it('필터·신뢰도·커뮤니티 소제목이 있다, 커뮤니티 0개면 «커뮤니티가 없습니다.», 노드 0개면 빈 상태', async () => {
    stubEmpty();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드가 없습니다. 인제스트 후 그래프가 채워집니다.')).toBeInTheDocument());
    expect(screen.getByText('필터')).toBeTruthy();
    expect(screen.getByText('신뢰도')).toBeTruthy();
    expect(screen.getByText('커뮤니티 (서브시스템)')).toBeTruthy();
    // 지시 429: 커뮤니티 0개면 목 자료를 그리지 않는다 — 안내 한 줄.
    expect(screen.getByText('커뮤니티가 없습니다.')).toBeInTheDocument();
    expect(screen.queryByText('아키텍처 규칙')).toBeNull();
  });
  it('이동 단추 둘이 각 경로로 간다', async () => {
    stubEmpty();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드가 없습니다. 인제스트 후 그래프가 채워집니다.')).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole('button', { name: '데이터 브라우저' })[0]);
    expect(routerStub.push).toHaveBeenCalledWith('/browser');
    fireEvent.click(screen.getAllByRole('button', { name: '코드 그래프' })[0]);
    expect(routerStub.push).toHaveBeenCalledWith('/code-graph');
  });
});

describe('지시 211 CD — 선택 노드 카드', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  const nodeWithCommunity = { ...node, communityId: 'comm-1' };
  function stubGraph(nodes: unknown[], communities: unknown[] = []) {
    return stubFetch({
      '/graph/explore': { status: 200, body: { nodes, meta: { storesQueried: 1, nodeCount: nodes.length } } },
      '/graph/communities': { status: 200, body: { items: communities } },
    });
  }
  it('처음에는 «노드를 선택하면 상세가 여기에 보입니다.» 한 줄이 보인다 (지시 422)', async () => {
    stubGraph([node]);
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    // 지시 422: 아무 노드도 고르지 않은 상태 — 목업 예시 카드 대신 한 줄 안내.
    expect(screen.getByText('노드를 선택하면 상세가 여기에 보입니다.')).toBeInTheDocument();
    expect(screen.queryByText('선택: Decision — 스토어 분할 규칙')).toBeNull();
  });
  it('노드 줄을 누르면 선택 카드가 보인다', async () => {
    stubGraph([node]);
    render(<GraphExplorerPage />);
    // 지시 341 항목 6: 노드 목록 카드는 지웠다 — 선택은 캔버스의 노드(g)로 한다.
    await waitFor(() => expect(screen.getAllByTestId('graph-node').length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getAllByTestId('graph-node')[0].closest('[role="button"]') as HTMLElement);
    await waitFor(() => expect(screen.getAllByText(/선택: Concept — 스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    expect(screen.getAllByText('ws1:bkt-1:n1').length).toBeGreaterThanOrEqual(1);
    // 지시 341 항목 6: 목록 카드의 Badge가 없어 EXTRACTED는 선택 카드 알약 1개뿐.
    expect(screen.getAllByText('EXTRACTED')).toHaveLength(1);
  });
  it('상세·맥락 보기 단추가 맞는 경로로 간다', async () => {
    stubGraph([node]);
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getAllByText(/스토어 분할 규칙/)[0].closest('[role="button"]') as HTMLElement);
    await waitFor(() => expect(screen.getAllByText(/선택:/).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getByRole('button', { name: '상세 보기' }));
    expect(routerStub.push).toHaveBeenCalledWith(expect.stringContaining('/nodes/ws1%3Abkt-1%3An1'));
    fireEvent.click(screen.getByRole('button', { name: '맥락 보기' }));
    expect(routerStub.push).toHaveBeenCalledWith(expect.stringContaining('/nodes/ws1%3Abkt-1%3An1/context'));
  });
  it('같은 줄을 다시 누르면 실제 카드는 사라지고 «노드를 선택하면…» 한 줄로 돌아간다 (지시 422)', async () => {
    stubGraph([node]);
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    const row = screen.getAllByText(/스토어 분할 규칙/)[0].closest('[role="button"]') as HTMLElement;
    fireEvent.click(row);
    await waitFor(() => expect(screen.getAllByText(/선택:/).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(row);
    // 지시 422: 선택 해제면 «노드를 선택하면 상세가 여기에 보입니다.» 한 줄이 보인다.
    await waitFor(() => expect(screen.getByText('노드를 선택하면 상세가 여기에 보입니다.')).toBeInTheDocument());
    expect(screen.queryByText(/선택: Concept/)).toBeNull();
  });
  it('communityId가 communities에 있으면 커뮤니티가 보이고 없으면 안 보인다', async () => {
    stubGraph([nodeWithCommunity], [{ id: 'comm-1', label: '아키텍처 규칙', color: '#2563eb' }]);
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getAllByText(/스토어 분할 규칙/)[0].closest('[role="button"]') as HTMLElement);
    await waitFor(() => expect(screen.getByText(/커뮤니티: 아키텍처 규칙/)).toBeInTheDocument());
  });
  it('communityId가 communities에 없으면 커뮤니티가 안 보인다', async () => {
    stubGraph([nodeWithCommunity], []);
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getAllByText(/스토어 분할 규칙/)[0].closest('[role="button"]') as HTMLElement);
    await waitFor(() => expect(screen.getAllByText(/선택:/).length).toBeGreaterThanOrEqual(1));
    expect(screen.queryByText(/커뮤니티:/)).toBeNull();
  });
});

describe('지시 221 JA — 선택 카드 연결 수', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  function stubWithNeighbors(neighbors: { status: number; body: unknown }, communities: unknown[] = [], nodes: unknown[] = [node]) {
    return stubFetch({
      '/graph/explore': { status: 200, body: { nodes, meta: { storesQueried: 1, nodeCount: nodes.length } } },
      '/graph/communities': { status: 200, body: { items: communities } },
      '/graph/neighbors': neighbors,
    });
  }
  function selectNode() {
    return screen.getAllByText(/스토어 분할 규칙/)[0].closest('[role="button"]') as HTMLElement;
  }
  it('노드를 고르면 neighbors가 gid와 limit=200으로 나가고 연결 3이 보인다', async () => {
    const { calls } = stubWithNeighbors({ status: 200, body: { items: [{}, {}, {}], count: 3 } });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(selectNode());
    await waitFor(() => expect(screen.getByText('연결 3')).toBeInTheDocument());
    expect(calls.filter((c) => c.includes('/graph/neighbors') && c.includes('gid=ws1%3Abkt-1%3An1') && c.includes('limit=200'))).toHaveLength(1);
  });
  it('커뮤니티가 있으면 한 줄로 보인다', async () => {
    const { calls } = stubWithNeighbors({ status: 200, body: { items: [{}, {}, {}], count: 3 } }, [{ id: 'comm-1', label: '아키텍처 규칙', color: '#2563eb', size: 1 }], [{ ...node, communityId: 'comm-1' }]);
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(selectNode());
    await waitFor(() => expect(screen.getByText(/연결 3 · 커뮤니티:/)).toBeInTheDocument());
    expect(calls.filter((c) => c.includes('/graph/neighbors'))).toHaveLength(1);
  });
  it('items가 200개면 연결 200+이다', async () => {
    stubWithNeighbors({ status: 200, body: { items: Array.from({ length: 200 }), count: 200 } });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(selectNode());
    await waitFor(() => expect(screen.getByText('연결 200+')).toBeInTheDocument());
  });
  it('이웃 조회가 실패하면 연결 글자가 없고 카드가 그대로다', async () => {
    stubWithNeighbors({ status: 500, body: { type: 'about:blank', title: 'Error', status: 500 } });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(selectNode());
    await waitFor(() => expect(screen.getAllByText(/선택:/).length).toBeGreaterThanOrEqual(1));
    expect(screen.queryByText(/연결 /)).toBeNull();
    expect(screen.getByRole('button', { name: '상세 보기' })).toBeInTheDocument();
  });
  it('선택을 해제하면 요청이 더 나가지 않는다 (지시 422: 해제 후 한 줄 안내)', async () => {
    const { calls } = stubWithNeighbors({ status: 200, body: { items: [{}, {}, {}], count: 3 } });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(selectNode());
    await waitFor(() => expect(screen.getByText('연결 3')).toBeInTheDocument());
    fireEvent.click(screen.getAllByText(/스토어 분할 규칙/)[0].closest('[role="button"]') as HTMLElement);
    // 지시 422: 해제하면 실제 카드(«연결 3») 대신 «노드를 선택하면…» 한 줄이 보인다.
    await waitFor(() => expect(screen.getByText('노드를 선택하면 상세가 여기에 보입니다.')).toBeInTheDocument());
    expect(screen.queryByText('연결 3')).toBeNull();
    expect(calls.filter((c) => c.includes('/graph/neighbors'))).toHaveLength(1);
  });
});

describe('지시 234 — 그래프 그림', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  const node2 = { ...node, gid: 'ws1:bkt-1:n2', label: '두 번째 노드' };
  function stubGraph() {
    return stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [node, node2], edges: [{ gid: 'e1', sourceGid: node.gid, targetGid: node2.gid, type: 'rel' }], meta: { storesQueried: 1, nodeCount: 2, edgeCount: 1 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
  }
  it('노드와 엣지를 주면 그림이 보인다', async () => {
    stubGraph();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByRole('img', { name: '그래프' }).length).toBeGreaterThanOrEqual(1));
    expect(screen.getAllByTestId('graph-node')).toHaveLength(2);
    expect(screen.getAllByTestId('graph-edge')).toHaveLength(1);
  });
  it('그림의 노드를 누르면 선택 카드가 뜬다', async () => {
    stubGraph();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByRole('img', { name: '그래프' }).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getAllByTestId('graph-node')[0]);
    await waitFor(() => expect(screen.getByText(/선택: Concept/)).toBeInTheDocument());
  });
  it('+를 누르면 120%, −를 세 번 더 누르면 60%', async () => {
    stubGraph();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByRole('img', { name: '그래프' }).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getByText('+'));
    await waitFor(() => expect(screen.getByText('120%')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('120%')).toBeInTheDocument());
    fireEvent.click(screen.getByText('−'));
    await waitFor(() => expect(screen.getByText('100%')).toBeInTheDocument());
    fireEvent.click(screen.getByText('−'));
    await waitFor(() => expect(screen.getByText('80%')).toBeInTheDocument());
    fireEvent.click(screen.getByText('−'));
    await waitFor(() => expect(screen.getByText('60%')).toBeInTheDocument());
  });
  it('반경형을 누르면 골라진 모양이 된다', async () => {
    stubGraph();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByRole('img', { name: '그래프' }).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getByRole('button', { name: '반경형' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '반경형' }).getAttribute('style')).toContain('rgb(239, 246, 255)'));
  });
});

describe('지시 238 — 표시 옵션·경로 모드', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  const n1 = { gid: 'g1', label: '연결 노드', type: 'Concept', confidenceTag: 'EXTRACTED', bucketName: '지식', confidence: 0.9 };
  const n2 = { gid: 'g2', label: '연결 노드 2', type: 'Concept', confidenceTag: 'EXTRACTED', bucketName: '지식', confidence: 0.9 };
  const n3 = { gid: 'g3', label: '고아 노드', type: 'Concept', confidenceTag: 'EXTRACTED', bucketName: '지식', confidence: 0.9 };
  function stub() {
    return stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [n1, n2, n3], edges: [{ gid: 'e1', sourceGid: 'g1', targetGid: 'g2', type: 'rel' }], meta: { storesQueried: 1, nodeCount: 3, edgeCount: 1 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
  }
  it('고아 숨김을 켜면 graph-node 수가 줄고 표시 중이 바뀐다', async () => {
    stub(); render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText(/노드 3 · 엣지 1/)).toBeInTheDocument());
    expect(screen.getByText(/표시 중 3/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: '고아 노드 숨김' }));
    await waitFor(() => expect(screen.getByText(/표시 중 2/)).toBeInTheDocument());
    expect(screen.getAllByTestId('graph-node')).toHaveLength(2);
  });
  it('레이블 표시를 끄면 svg 안 text가 없다', async () => {
    stub(); render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByRole('img', { name: '그래프' }).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getByRole('checkbox', { name: '레이블 표시' }));
    const svg = screen.getAllByRole('img', { name: '그래프' })[0] as unknown as HTMLElement;
    await waitFor(() => expect(svg.querySelectorAll('text')).toHaveLength(0));
  });
  it('경로 모드를 켜고 노드를 고르면 2홉 표시 중이 보인다', async () => {
    stub(); render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByRole('img', { name: '그래프' }).length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getByRole('button', { name: '경로 모드: 끄기' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '경로 모드: 켜기' })).toBeInTheDocument());
    fireEvent.click(screen.getAllByTestId('graph-node')[0]);
    await waitFor(() => expect(screen.getByText('경로 모드: 이 노드에서 2홉 경로 표시 중')).toBeInTheDocument());
  });
  it('노드·엣지 건수가 준비한 자료와 같다', async () => {
    stub(); render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText(/노드 3 · 엣지 1/)).toBeInTheDocument());
  });
});

describe('지시 244 — 내보내기', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  function stubGraph() {
    return stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [node], edges: [{ gid: 'e1', sourceGid: node.gid, targetGid: node.gid, type: 'rel' }], meta: { storesQueried: 1, nodeCount: 1, edgeCount: 1 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
  }
  it('내보내기 단추가 있고 누르면 Blob으로 한 번 불린다', async () => {
    stubGraph();
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '내보내기' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '내보내기' }));
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect((createSpy.mock.calls[0][0] as Blob).type).toBe('text/html');
    expect(revokeSpy).toHaveBeenCalledWith('blob:test');
    createSpy.mockRestore(); revokeSpy.mockRestore();
  });
  it('노드가 0개면 내보내기 단추가 비활성이다', async () => {
    stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [], meta: { storesQueried: 0, nodeCount: 0 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '내보내기' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '내보내기' }).getAttribute('aria-disabled')).toBe('true');
  });
});

describe('지시 286 — 잘림 알림', () => {
  afterEach(() => cleanup());
  it('meta.truncated가 true이면 graph-truncated 글이 보인다', async () => {
    stubFetch({ '/graph/explore': { status: 200, body: { nodes: [node], meta: { storesQueried: 1, nodeCount: 1, truncated: true } } }, '/graph/communities': { status: 200, body: { items: [], count: 0 } } });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByTestId('graph-truncated')).toBeInTheDocument());
  });
  it('meta.truncated가 false이면 없다', async () => {
    stubFetch({ '/graph/explore': { status: 200, body: { nodes: [node], meta: { storesQueried: 1, nodeCount: 1, truncated: false } } }, '/graph/communities': { status: 200, body: { items: [], count: 0 } } });
    render(<GraphExplorerPage />);
    // 지시 341 항목 9: «노드 N개…» 메타줄은 지웠다 — «표시 중» 줄로 대기한다.
    await waitFor(() => expect(screen.getByText(/표시 중 1/)).toBeInTheDocument());
    expect(screen.queryByTestId('graph-truncated')).toBeNull();
  });
});

describe('지시 300 — 목업 복제', () => {
  function stubEmpty() { return stubFetch({ '/graph/explore': { status: 200, body: { nodes: [], meta: { storesQueried: 1, nodeCount: 0 } } }, '/graph/communities': { status: 200, body: { items: [], count: 0 } }, '/buckets': { status: 200, body: { items: [{ id: 'bkt-1', name: '코드 / 프로젝트', ingestMode: 'auto', sortOrder: 1, integrationException: false, state: 'active', createdAt: '2026-12-27T00:00:00Z' }], count: 1 } } }); }
  it('버킷·신뢰도 선택·노드 유형·정렬·엣지 태그가 보인다 (지시 428: 버킷은 실제 목록)', async () => {
    stubEmpty();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드가 없습니다. 인제스트 후 그래프가 채워집니다.')).toBeInTheDocument());
    // 지시 428: «버킷» 묶음은 실제 버킷 이름을 그린다 — «예시» 표시·예시 단추는 없다.
    await waitFor(() => expect(screen.getByTestId('graph-bucket-row')).toBeInTheDocument());
    expect(screen.getByText('코드 / 프로젝트')).toBeInTheDocument();
    expect(screen.getByText('전체 (AMBIGUOUS 제외)')).toBeInTheDocument();
    expect(screen.getByText('Decision · Concept · Symbol')).toBeInTheDocument();
    expect(screen.getByText('엣지 신뢰도 태그 표시')).toBeInTheDocument();
    expect(screen.getByText('정렬')).toBeInTheDocument();
    // 지시 429: 커뮤니티 0개면 목 자료를 그리지 않는다 — 안내 한 줄.
    expect(screen.getByText('커뮤니티가 없습니다.')).toBeInTheDocument();
    expect(screen.queryByText('아키텍처 규칙')).toBeNull();
    // 지시 428: 버킷 예시 단추 3개(data-mock)가 빠진 개수 — 신뢰도 목 단추를 지시 302에서 지웠다.
    // 지시 429: 목 커뮤니티 5개(data-mock)가 더 빠진 개수.
    expect(document.querySelectorAll('[data-mock="true"]').length).toBe(4);
  });
});

describe('지시 302 — 화면 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('신뢰도 선택이 하나이고 option이 둘이다', async () => {
    cleanup();
    stubFetch({ '/graph/explore': { status: 200, body: { nodes: [], meta: { storesQueried: 1, nodeCount: 0 } } }, '/graph/communities': { status: 200, body: { items: [], count: 0 } } });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByTestId('graph-confidence-select')).toHaveLength(1));
    const select = screen.getAllByTestId('graph-confidence-select')[0];
    expect(select.querySelectorAll('option')).toHaveLength(2);
    expect([...select.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['전체 (AMBIGUOUS 포함)', '전체 (AMBIGUOUS 제외)']);
  });
  it('값을 바꾸면 explore가 그 신뢰도 값으로 다시 불린다', async () => {
    const { calls } = stubFetch({ '/graph/explore': { status: 200, body: { nodes: [], meta: { storesQueried: 1, nodeCount: 0 } } }, '/graph/communities': { status: 200, body: { items: [], count: 0 } } });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(calls.filter((c) => c.includes('/graph/explore'))).toHaveLength(1));
    fireEvent.change(screen.getAllByTestId('graph-confidence-select')[0], { target: { value: 'exclude-ambiguous' } });
    await waitFor(() => expect(calls.filter((c) => c.includes('exclude-ambiguous'))).toHaveLength(1));
  });
  it('체크 상자 role 누르면 aria-checked가 바뀐다', async () => {
    stubFetch({ '/graph/explore': { status: 200, body: { nodes: [], meta: { storesQueried: 1, nodeCount: 0 } } }, '/graph/communities': { status: 200, body: { items: [], count: 0 } } });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByRole('checkbox', { name: '고아 노드 숨김' }).length).toBeGreaterThanOrEqual(1));
    const orphan = screen.getAllByRole('checkbox', { name: '고아 노드 숨김' })[0];
    expect(orphan.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(orphan);
    expect(orphan.getAttribute('aria-checked')).toBe('true');
    const label = screen.getAllByRole('checkbox', { name: '레이블 표시' })[0];
    expect(label.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(label);
    expect(label.getAttribute('aria-checked')).toBe('false');
  });
});

// 지시 341 — 화면 08 보정: 숨김 제목·도구 줄 단추·범례 상자·필터 카드 높이.
describe('지시 341 — 화면 08 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  function stubOne() {
    return stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [node], edges: [], meta: { storesQueried: 1, nodeCount: 1 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
  }
  it('제목 «그래프 탐색기»는 화면 밖 숨김, «포스 레이아웃 ▾» 단추가 보인다 (항목 1·2)', async () => {
    stubOne();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    // 숨김 제목 — clip 스타일이 있다.
    const heading = screen.getByText('그래프 탐색기');
    expect(heading.getAttribute('style')).toContain('clip: rect(0px 0px 0px 0px)');
    // 포스 레이아웃 — «▾» 포함, 선택 강조(파란 테두리) 없이 #f9fafb 바탕.
    const force = screen.getByRole('button', { name: '포스 레이아웃 ▾' });
    expect(force.getAttribute('style')).toContain('background: rgb(249, 250, 251)');
    expect(force.getAttribute('aria-pressed')).toBe('true');
  });

  it('줌 −·+ 단추는 테두리 없는 글자 모양 (항목 2)', async () => {
    stubOne();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    // Button 컴포넌트는 border:none을 «border: medium»으로 그린다 — 테두리 두께
    // 없이 글자 모양이 된다. 배경은 투명, 색은 #6b7280.
    const minus = screen.getByRole('button', { name: '−' });
    expect(minus.getAttribute('style')).toContain('background: none');
    expect(minus.getAttribute('style')).toContain('color: rgb(107, 114, 128)');
    expect(minus.getAttribute('style')).toContain('font-size: 12px');
    const plus = screen.getByRole('button', { name: '+' });
    expect(plus.getAttribute('style')).toContain('background: none');
  });

  it('범례는 캔버스 카드 안 오른쪽 아래 흰 상자, 순서 EXTRACTED→INFERRED→경로→검수 (항목 5)', async () => {
    stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [node], edges: [], meta: { storesQueried: 1, nodeCount: 1 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByTestId('graph-node').length).toBeGreaterThanOrEqual(1));
    // 범례 상자 — absolute, 흰 바탕, 260폭.
    const legend = screen.getByText('EXTRACTED 엣지').closest('div[style*="position: absolute"]') as HTMLElement;
    expect(legend.getAttribute('style')).toContain('width: 260px');
    expect(legend.getAttribute('style')).toContain('background: rgb(255, 255, 255)');
    // «노드 클릭=선택 · 더블클릭=상세» 글자는 목업 본문에 없어 지웠다.
    expect(screen.queryByText(/노드 클릭=선택/)).not.toBeInTheDocument();
    // 순서 — 격자 안에서 EXTRACTED 다음 INFERRED.
    const texts = [...legend.querySelectorAll('p, span')].map((e) => e.textContent ?? '');
    expect(texts.indexOf('EXTRACTED 엣지')).toBeLessThan(texts.indexOf('INFERRED'));
  });

  it('필터 카드 높이는 672px, 노드 목록 카드는 없다 (항목 6·8)', async () => {
    stubOne();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    // 필터 카드 — 높이 672px.
    const filter = screen.getByText('필터').closest('div[style*="height: 672px"]');
    expect(filter).toBeTruthy();
    // 노드 목록 카드(노드마다 Card)는 지웠다 — gid 텍스트가 목록 줄에 없다.
    expect(screen.queryByText('ws1:bkt-1:n1')).not.toBeInTheDocument();
  });
});

// 지시 349 — 화면 08 보정: 포스 레이아웃 단추 잘림, 목업 예시 선택 카드, 필터 카드 줄 간격.
describe('지시 349 — 화면 08 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function stubOne349() {
    return stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [node], edges: [], meta: { storesQueried: 1, nodeCount: 1 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
  }

  it('«포스 레이아웃 ▾»는 직접 단추 — 안쪽 여백 0 (항목 1)', async () => {
    stubOne349();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    const force = screen.getByRole('button', { name: '포스 레이아웃 ▾' });
    expect(force).toHaveStyle({ width: '88px', height: '24px', padding: '0px' });
    expect(force.getAttribute('aria-pressed')).toBe('true');
  });

  it('아무 노드도 고르지 않으면 «노드를 선택하면 상세가 여기에 보입니다.» 한 줄이 보인다 (지시 422 — 항목 2 대체)', async () => {
    stubOne349();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    expect(screen.getByText('노드를 선택하면 상세가 여기에 보입니다.')).toBeInTheDocument();
    // 목업 예시 카드와 그 안 단추 2개는 없다 (지시 422).
    expect(screen.queryByText('선택: Decision — 스토어 분할 규칙')).toBeNull();
    expect(screen.queryByText('ws-local:personal:node-0042')).toBeNull();
    expect(screen.queryByRole('button', { name: '상세 보기' })).toBeNull();
    expect(screen.queryByRole('button', { name: '맥락 보기' })).toBeNull();
  });

  // 지시 370 화면 08 항목 1: «노드 유형» 머리글 아래가 8px → 4px 로 줄었다
  // (필터 카드 아래쪽 밀림 ±5px 이내). 글자 줄간격 18px 와 맨 아래 두 줄은 그대로.
  it('필터 카드 «노드 유형» 줄 간격 — 머리글 아래 4px, 글자 줄간격 18px (지시 370)', async () => {
    stubOne349();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    const heading = screen.getByText('노드 유형');
    expect(heading).toHaveStyle({ marginBottom: '4px' });
    expect(screen.getByText('Decision · Concept · Symbol')).toHaveStyle({ lineHeight: '18px' });
    // 맨 아래 두 줄 — 줄간격 16px, 한 묶음 형제(간격 0).
    const countLine = screen.getByText('노드 1 · 엣지 0');
    expect(countLine).toHaveStyle({ lineHeight: '16px' });
    const zoomLine = screen.getByText('표시 중 1 (줌 100%)');
    expect(zoomLine).toHaveStyle({ lineHeight: '16px' });
    expect(zoomLine.parentElement).toBe(countLine.parentElement);
  });
});

// 지시 356 — 화면 08 보정: 작은 노드 글자 두 줄 나누기, 선택 카드 위 여백.
describe('지시 356 — 화면 08 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('반지름 15 노드도 두 줄 — «저장소 ETL»은 «저장소» «ETL…»로 실린다 (항목 1)', async () => {
    const { splitNodeLabel } = await import('@/src/lib/graph-label');
    // 예전 규칙이면 «저장…»(2자+…)으로 잘렸을 이름 — 이제 «저장소» «ETL» 두 줄에
    // 한 줄 4자 (ETL 은 3자라 말줄임 없음).
    expect(splitNodeLabel('저장소 ETL', 15)).toEqual({ lines: ['저장소', 'ETL'], fontSize: 7 });
    // 공백 없는 8자는 한 줄 4자씩 두 줄.
    expect(splitNodeLabel('abcdefg', 15)).toEqual({ lines: ['abcd', 'efg'], fontSize: 7 });
    // 반지름 22 — 한 줄 5자 (예전 4자)라 «아키텍처» 한 줄에 온전하다.
    expect(splitNodeLabel('아키텍처', 22)).toEqual({ lines: ['아키텍처'], fontSize: 9 });
  });

  it('선택 안내 줄 — 왼쪽 24px, 아래 22px (지시 422 — 목업 예시 카드 대체)', async () => {
    stubFetch({
      '/graph/explore': {
        status: 200,
        body: { nodes: [node], meta: { storesQueried: 1, nodeCount: 1 } },
      },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
    render(<GraphExplorerPage />);
    // 고른 노드 없음 → «노드를 선택하면…» 한 줄이 뜬다 (지시 422).
    await waitFor(() => expect(screen.getByText('노드를 선택하면 상세가 여기에 보입니다.')).toBeInTheDocument());
    const hint = screen.getByText('노드를 선택하면 상세가 여기에 보입니다.');
    expect(hint).toHaveStyle({ left: '24px', bottom: '22px' });
  });
});

// 지시 370 — 화면 08 보정: 필터 카드 아래쪽 밀림 — 머리글 아래 간격·묶음 간격·
// 고르기 상자 높이 («경로 모드» 단추 가로 위치는 지시문대로 그대로).
describe('지시 370 — 화면 08 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function stubOne370() {
    return stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [node], edges: [], meta: { storesQueried: 1, nodeCount: 1 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
  }

  it('«버킷»·«표시 옵션» 머리글 아래 1px, «노드 유형» 4px (지시 428: «버킷»은 실제 목록 — «예시» 표시 없음)', async () => {
    stubOne370();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    // 지시 428: «버킷» 머리글에 «예시» 표시(MockNote)가 없다 — 아래 1px은 머리글 줄에 있다.
    const bucketHeader = screen.getByText('버킷');
    expect(bucketHeader).toHaveStyle({ marginBottom: '1px' });
    expect(bucketHeader.parentElement?.querySelector('[data-mock-note="true"]')).toBeNull();
    expect(screen.getByText('표시 옵션')).toHaveStyle({ marginBottom: '1px' });
    expect(screen.getByText('노드 유형')).toHaveStyle({ marginBottom: '4px' });
  });

  it('신뢰도 고르기 상자 높이 26px — 신뢰도·커뮤니티 묶음 간격 4px (항목 1)', async () => {
    stubOne370();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    const select = screen.getByTestId('graph-confidence-select');
    expect(select).toHaveStyle({ height: '26px' });
    // 신뢰도 묶음 — 머리글과 고르기 상자의 형제(묶음 간격 4px = data-gap 1).
    const confidenceBox = screen.getByText('신뢰도').parentElement as HTMLElement;
    expect(confidenceBox.getAttribute('data-gap')).toBe('1');
    expect(confidenceBox.contains(select)).toBe(true);
    const communityBox = screen.getByText('커뮤니티 (서브시스템)').parentElement as HTMLElement;
    expect(communityBox.getAttribute('data-gap')).toBe('1');
  });
});

// 지시 375 — 화면 08 보정: 도구 줄 «줌» 글자를 목업 위치(x=660)로 — 왼쪽
// 여백 19px («경로 모드» 단추는 밀려도 지시문대로 허용).
describe('지시 375 — 화면 08 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function stubOne375() {
    return stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [node], edges: [], meta: { storesQueried: 1, nodeCount: 1 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
  }

  it('«줌» 글자에 왼쪽 여백 19px (항목 1)', async () => {
    stubOne375();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    expect(screen.getByText('줌')).toHaveStyle({ marginLeft: '19px' });
  });
});

// 지시 378 — 화면 08 보정: 줌 묶음 «줌 − 값 +» 기호 사이 간격을 4px로 좁혀
// 폭을 목업(약 58px)에 가깝게, «경로 모드»는 x=780(±8), «데이터 브라우저»·
// «코드 그래프»는 그 오른쪽 900~1080 사이에 겹치지 않게 유지.
describe('지시 378 — 화면 08 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function stubOne378() {
    return stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [node], edges: [], meta: { storesQueried: 1, nodeCount: 1 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
  }

  it('줌 묶음은 기호 사이 4px (data-gap 1) 안쪽 묶음', async () => {
    stubOne378();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    // «줌» 글자의 형제인 안쪽 묶음 — gap 1 = 4px.
    const zoomGroup = screen.getByText('줌').parentElement;
    expect(zoomGroup?.getAttribute('data-gap')).toBe('1');
    // 안쪽 묶음 안에 줌 글자·−·값·+가 모두 들어 있다.
    expect(zoomGroup).toContainElement(screen.getByRole('button', { name: '−' }));
    expect(zoomGroup).toContainElement(screen.getByText('100%'));
    expect(zoomGroup).toContainElement(screen.getByRole('button', { name: '+' }));
  });

  it('«경로 모드» 단추에 왼쪽 여백 26px (예상 x=780)', async () => {
    stubOne378();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    // 왼쪽 여백 26px — 줌 묶음 끝(예상 738) 뒤, 예상 x=772~788에 왼쪽 변.
    expect(screen.getByRole('button', { name: '경로 모드: 끄기' })).toHaveStyle({ marginLeft: '26px' });
  });

  it('«데이터 브라우저»·«코드 그래프»는 «경로 모드» 뒤 왼쪽 묶음 안 (900~1080 유지)', async () => {
    stubOne378();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    // 두 단추가 «경로 모드»와 같은 묶음(왼쪽 묶음)에 있다 — 오른쪽 묶음
    // (정렬·내보내기)과 분리되어 겹치지 않는다.
    const browser = screen.getByRole('button', { name: '데이터 브라우저' });
    const code = screen.getByRole('button', { name: '코드 그래프' });
    const pathBtn = screen.getByRole('button', { name: '경로 모드: 끄기' });
    expect(browser.parentElement).toBe(pathBtn.parentElement);
    expect(code.parentElement).toBe(pathBtn.parentElement);
    // «정렬»·«내보내기»는 다른 묶음에 그대로 남는다.
    const sort = screen.getByText('정렬');
    expect(sort.parentElement).not.toBe(pathBtn.parentElement);
    // 동작 유지 — 누르면 해당 화면으로 간다.
    fireEvent.click(browser);
    expect(routerStub.push).toHaveBeenCalledWith('/browser');
    fireEvent.click(code);
    expect(routerStub.push).toHaveBeenCalledWith('/code-graph');
  });
});

// 지시 422 — 사용성 보정 P4: 화면 08 반응 없는 단추·목 자료 처리.
describe('지시 422 — 사용성 보정 (화면 08)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  function stubOne() {
    return stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [node], edges: [], meta: { storesQueried: 1, nodeCount: 1 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
  }

  it('버킷 묶음에 «예시» 표시가 없고 목업 예시 단추 3개가 없다 (지시 428: 실제 목록)', async () => {
    stubOne();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    // 지시 428: 실제 버킷 목록으로 바뀌어 «예시» 표시가 없다. 버킷 라우트를 스텁하지
    // 않은 이 시험에서는 실패 안내가 보인다 — 예시 단추(버킷 이름 3개)는 어디에도 없다.
    await waitFor(() => expect(screen.getByText('버킷 목록을 불러오지 못했습니다.')).toBeInTheDocument());
    expect(screen.getByText('버킷').parentElement?.querySelector('[data-mock-note="true"]')).toBeNull();
    expect(screen.queryByRole('button', { name: '코드 / 프로젝트' })).toBeNull();
    expect(screen.queryByRole('button', { name: '지식 / 문서' })).toBeNull();
    expect(screen.queryByRole('button', { name: '개인 노트' })).toBeNull();
    expect(routerStub.push).not.toHaveBeenCalled();
  });

  it('«정렬»·«엣지 신뢰도 태그 표시» 단추는 비활성(title «준비 중인 기능입니다»)이다', async () => {
    stubOne();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument());
    const sort = screen.getByRole('button', { name: '정렬' });
    expect(sort).toHaveAttribute('aria-disabled', 'true');
    expect(sort).toHaveAttribute('title', '준비 중인 기능입니다');
    const tag = screen.getByRole('button', { name: '엣지 신뢰도 태그 표시' });
    expect(tag).toHaveAttribute('aria-disabled', 'true');
    expect(tag).toHaveAttribute('title', '준비 중인 기능입니다');
  });

  it('노드를 고르면 실제 선택 카드가 실제 값(이름·종류)으로 그리고 단추는 동작한다', async () => {
    stubOne();
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getAllByTestId('graph-node').length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getAllByTestId('graph-node')[0].closest('[role="button"]') as HTMLElement);
    await waitFor(() => expect(screen.getAllByText(/선택: Concept — 스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    // 실제 카드의 «상세 보기»는 동작한다 — 이동 주소가 있다.
    fireEvent.click(screen.getByRole('button', { name: '상세 보기' }));
    expect(routerStub.push).toHaveBeenCalledWith(expect.stringContaining('/nodes/'));
  });
});

// 지시 427 — 사용성 보정: 그래프 선택 안내 줄 가림 보정.
describe('지시 427 — 안내 줄 가림 보정 (화면 08)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('«노드를 선택하면…» 안내 줄에 흰 배경(#ffffff)이 있다', async () => {
    stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [node], edges: [], meta: { storesQueried: 1, nodeCount: 1 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('노드를 선택하면 상세가 여기에 보입니다.')).toBeInTheDocument());
    const hint = screen.getByText('노드를 선택하면 상세가 여기에 보입니다.');
    expect(hint).toHaveStyle({ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '6px 10px' });
    expect(hint.style.zIndex).toBeTruthy();
    // 위치·글자 색·크기는 지시 422 그대로.
    expect(hint).toHaveStyle({ left: '24px', bottom: '22px', color: '#6b7280', fontSize: '11px' });
  });
});

// 지시 428 — 그래프 필터 버킷 목록을 실제 버킷으로.
describe('지시 428 — 필터 버킷 목록 실제 값 (화면 08)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  const bucketRoutes = (buckets: unknown[]) => ({
    '/graph/explore': { status: 200, body: { nodes: [node], edges: [], meta: { storesQueried: 1, nodeCount: 1 } } },
    '/graph/communities': { status: 200, body: { items: [], count: 0 } },
    '/buckets': { status: 200, body: { items: buckets, count: buckets.length } },
  });
  const realBucket = { id: 'bkt-x', name: '리서치 노트', ingestMode: 'auto', sortOrder: 1, integrationException: false, state: 'active', createdAt: '2026-12-27T00:00:00Z' };

  it('실제 버킷 이름을 목업 행 모양(색 네모 + 이름)의 표시 줄로 그린다 — button이 아니고 «예시» 표시가 없다', async () => {
    stubFetch(bucketRoutes([realBucket]));
    render(<GraphExplorerPage />);
    const row = await screen.findByTestId('graph-bucket-row');
    expect(row).toHaveTextContent('리서치 노트');
    expect(row.tagName).not.toBe('BUTTON');
    expect(screen.getByText('버킷').parentElement?.querySelector('[data-mock-note="true"]')).toBeNull();
    // 눌러도 화면 이동이 없다 (버킷으로 거르는 기능 없음).
    fireEvent.click(row);
    expect(routerStub.push).not.toHaveBeenCalled();
  });

  it('버킷이 0건이면 «버킷이 없습니다.» 한 줄', async () => {
    stubFetch(bucketRoutes([]));
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('버킷이 없습니다.')).toBeInTheDocument());
    expect(screen.queryByTestId('graph-bucket-row')).toBeNull();
    // 그래프 본문은 그대로 — 노드 1개가 보인다.
    expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument();
  });

  it('버킷 목록 조회가 실패하면 «버킷 목록을 불러오지 못했습니다.» 한 줄 — 그래프 본문은 그대로', async () => {
    stubFetch({
      '/graph/explore': { status: 200, body: { nodes: [node], edges: [], meta: { storesQueried: 1, nodeCount: 1 } } },
      '/graph/communities': { status: 200, body: { items: [], count: 0 } },
      '/buckets': { status: 500, body: { type: 'about:blank', title: 'ServerError', status: 500 } },
    });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('버킷 목록을 불러오지 못했습니다.')).toBeInTheDocument());
    expect(screen.getByText('노드 1 · 엣지 0')).toBeInTheDocument();
    expect(screen.queryByTestId('graph-bucket-row')).toBeNull();
  });
});

// 지시 429 — 그래프 불러오는 중 목 자료 제거.
describe('지시 429 — 불러오는 중 목 자료 제거 (화면 08)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('불러오는 중에는 목 커뮤니티 이름(«아키텍처 규칙» 등)과 건수 줄이 없다', async () => {
    // 응답을 계속 걸려 두고 처음 렌더만 본다 — loading=true 상태.
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    render(<GraphExplorerPage />);
    // 본문 «불러오는 중…»(본문 안내)과 필터 커뮤니티 «불러오는 중…» 두 곳이다.
    await waitFor(() => expect(screen.getAllByText('불러오는 중…').length).toBeGreaterThanOrEqual(2));
    expect(screen.queryByText('아키텍처 규칙')).toBeNull();
    expect(screen.queryByText('검색 파사드')).toBeNull();
    expect(screen.queryByText(/노드 \d+ · 엣지 \d+/)).toBeNull();
    expect(screen.queryByText(/표시 중 \d+/)).toBeNull();
  });

  it('조회가 실패하면 «커뮤니티가 없습니다.» 한 줄과 «노드 0 · 엣지 0» 건수 줄이 있다', async () => {
    stubFetch({
      '/graph/explore': { status: 500, body: { type: 'about:blank', title: 'ServerError', status: 500 } },
      '/graph/communities': { status: 500, body: { type: 'about:blank', title: 'ServerError', status: 500 } },
      '/buckets': { status: 200, body: { items: [], count: 0 } },
    });
    render(<GraphExplorerPage />);
    await waitFor(() => expect(screen.getByText('커뮤니티가 없습니다.')).toBeInTheDocument());
    expect(screen.getByText('노드 0 · 엣지 0')).toBeInTheDocument();
    expect(screen.queryByText('아키텍처 규칙')).toBeNull();
  });
});
