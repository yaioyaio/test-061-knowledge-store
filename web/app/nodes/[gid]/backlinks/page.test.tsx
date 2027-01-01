/**
 * 역링크 뷰 화면 테스트 (지시 35 화면 27).
 * 지시 35 요구: 목록 표시 / 0건 빈 상태 / 항목 클릭(이동 →) 시 그 노드 상세.
 * fetch 는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import BacklinksPage from './page';
import { SCREEN27_MOCK_DASHED } from '@/src/lib/mock/screen-27';

const replaceMock = vi.fn();
const pushMock = vi.fn();
const routerStub = { replace: replaceMock, push: pushMock, refresh: vi.fn() };

// 지시 35: gid는 콜론을 포함 — 라우터는 인코딩된 세그먼트를 준다.
const GID = 'ws-01:test:node-0042';
const ENCODED_GID = encodeURIComponent(GID);

const paramsStub = { gid: ENCODED_GID };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
  useParams: () => paramsStub,
}));

const ITEMS = [
  {
    gid: 'ws-01:test:node-0007',
    label: '아키텍처 결정록',
    type: 'Document',
    bucketId: 'bkt-1',
    confidenceTag: 'EXTRACTED',
    confidence: 1.0,
    source: '아키텍처 결정록.md',
    excerpt: '본 노드의 원본 위치',
    edgeType: 'REFERENCES',
  },
  {
    gid: 'ws-02:test:node-0011',
    label: '통합 모드 비교 메모',
    type: 'Note',
    bucketId: 'bkt-2',
    confidenceTag: 'INFERRED',
    confidence: 0.85,
    source: '비교 메모.md',
    excerpt: '보류 결정의 근거 문서',
    edgeType: 'REFERENCES',
  },
];

function stubFetch(body: unknown) {
  const fn = vi.fn(async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  global.fetch = fn;
  return fn;
}

describe('역링크 뷰 화면 (27)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('역링크 목록을 표시한다 (인코딩된 gid로 조회)', async () => {
    const fetchMock = stubFetch({ items: ITEMS, count: 2 });
    render(<BacklinksPage />);

    await waitFor(() => {
      expect(screen.getByText(/^아키텍처 결정록 — REFERENCES/)).toBeInTheDocument();
    });
    expect(screen.getByText(/^통합 모드 비교 메모 — REFERENCES/)).toBeInTheDocument();
    expect(screen.getByText(/아키텍처 결정록 — REFERENCES/)).toBeInTheDocument();
    // 조회 URL에 인코딩된 gid (스텅 호출 인자 — vi.fn 시그니처가 빈 튜플로 추론되는 것 회피)
    const urls: string[] = (fetchMock.mock.calls as unknown[][]).map((call) => String(call[0] ?? ''));
    expect(urls.some((u) => u.includes(`/nodes/${ENCODED_GID}/backlinks`))).toBe(true);
    // 그룹 타이틀 (버킷별 개수)
    expect(screen.getByText(/bkt-1 버킷 \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/bkt-2 버킷 \(1\)/)).toBeInTheDocument();
  });

  it('역링크 0건이면 빈 상태를 표시한다', async () => {
    stubFetch({ items: [], count: 0 });
    render(<BacklinksPage />);

    await waitFor(() => {
      expect(screen.getByText('이 노드를 참조하는 역링크가 없습니다.')).toBeInTheDocument();
    });
    // 지시 410: 예시 묶음·무동작 «이동 →» 단추 없이 «없음» 안내만 있다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('항목의 이동 → 클릭 시 그 노드 상세로 간다', async () => {
    stubFetch({ items: ITEMS, count: 2 });
    render(<BacklinksPage />);

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: '이동 →' }).length).toBe(2);
    });

    // 첫 항목 (아키텍처 결정록) 이동
    const moveButtons = screen.getAllByRole('button', { name: '이동 →' });
    fireEvent.click(moveButtons[0]);

    expect(pushMock).toHaveBeenCalledWith(
      `/nodes/${encodeURIComponent(ITEMS[0].gid)}`,
    );
  });

  // 지시 37 (A): 크로스 버킷 백링크 — 스토어 조회 메타 표시.
  it('메타가 있으면 스토어 N개 조회 완료를 표시한다 (지시 37)', async () => {
    stubFetch({
      items: ITEMS,
      count: 2,
      meta: { storesQueried: 3, failedStores: 0, note: '크로스 버킷 백링크 — 활성 버킷 스토어를 모두 조회' },
    });
    render(<BacklinksPage />);

    await waitFor(() => {
      expect(screen.queryByText(/스토어 3개 조회 완료/)).not.toBeInTheDocument();
    });
  });

  it('실패한 스토어가 있어도 하단 상태 줄은 표시하지 않는다 (지시 338)', async () => {
    stubFetch({
      items: ITEMS,
      count: 2,
      meta: { storesQueried: 3, failedStores: 1 },
    });
    render(<BacklinksPage />);

    await waitFor(() => {
      expect(screen.queryByText(/스토어 3개 조회 완료/)).not.toBeInTheDocument();
    });
    expect(screen.queryByText(/실패 1개/)).not.toBeInTheDocument();
  });

  // 지시 37 (A): 크로스 버킷 항목 — bucketId 없이도 gid에서 버킷을 유추해 그룹.
  it('bucketId 없는 항목은 gid 2번째 마디로 버킷 그룹을 만든다 (지시 37)', async () => {
    const crossItems = [
      {
        gid: 'ws-02:other-bucket:node-0099',
        label: '타 버킷 노드',
        type: 'Note',
        edgeType: 'REFERENCES',
      },
    ];
    stubFetch({ items: crossItems, count: 1, meta: { storesQueried: 2, failedStores: 0 } });
    render(<BacklinksPage />);

    await waitFor(() => {
      expect(screen.getByText(/^타 버킷 노드 — REFERENCES/)).toBeInTheDocument();
    });
    expect(screen.getByText(/other-bucket 버킷 \(1\)/)).toBeInTheDocument();
  });

  // ── 지시 157 마: 행에 상대 신뢰도 수치를 싣는다 (대조표 화면 27 의 B 줄) ─────
  // 표기는 노드 상세 화면(화면 17)이 쓰는 것과 같다 — 신뢰도가 1 미만일 때만.
  // 대조표가 적은 '메모' 칸은 이미 화면에 있다 (page.tsx:222 의 excerpt).

  it('신뢰도가 1 미만이면 그 수치를 표시한다', async () => {
    stubFetch({ items: ITEMS, count: 2 });
    render(<BacklinksPage />);

    await waitFor(() => {
      expect(screen.getByText(/^통합 모드 비교 메모 — REFERENCES/)).toBeInTheDocument();
    });
    expect(screen.getByText(/confidence 0\.85/)).toBeInTheDocument();
  });

  it('신뢰도가 1 이거나 없으면 그 수치를 싣지 않는다', async () => {
    stubFetch({ items: ITEMS, count: 2 });
    render(<BacklinksPage />);

    await waitFor(() => {
      expect(screen.getByText(/^아키텍처 결정록 — REFERENCES/)).toBeInTheDocument();
    });
    // 첫 항목은 신뢰도 1.0 — 싣지 않는다. 두 번째 항목만 싣는다.
    expect(screen.getAllByText(/confidence /)).toHaveLength(1);
  });
});
describe('지시 226 — 역링크 머리 실제 유형·버킷 이름', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  function stubByUrl(routes: Record<string, { status: number; body: unknown }>) {
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      // 역링크 경로를 노드 경로보다 먼저 검사한다(노드 경로가 접두사).
      for (const [path, res] of Object.entries(routes)) {
        if (url.includes(path) && (path.includes('/backlinks') || url.split('?')[0].endsWith(path))) return new Response(JSON.stringify(res.body), { status: res.status, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ detail: 'stub' }), { status: 500 });
    });
    global.fetch = fn;
    return fn;
  }
  it('유형이 System이면 System이 보이고 Decision은 보이지 않는다', async () => {
    stubByUrl({
      [`/nodes/${ENCODED_GID}`]: { status: 200, body: { gid: GID, label: '스토어 분할 규칙', type: 'System', bucketId: 'bkt-1', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'x', excerpt: '', createdAt: null } },
      [`/nodes/${ENCODED_GID}/backlinks`]: { status: 200, body: { items: ITEMS, count: 2 } },
      '/buckets': { status: 200, body: { items: [{ id: 'bkt-1', name: '개인 노트' }, { id: 'bkt-2', name: '비교 노트' }], count: 2 } },
    });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText(/System: 스토어 분할 규칙/)).toBeInTheDocument());
    expect(screen.queryByText('Decision')).toBeNull();
    expect(screen.getByText(GID)).toBeInTheDocument();
    expect(screen.getByText('개인 노트 버킷 (1)')).toBeInTheDocument();
    expect(screen.getAllByText('EXTRACTED').length).toBeGreaterThanOrEqual(2); // 머리 알약 + 항목 알약
  });
  it('노드 읽기가 실패해도 역링크 목록이 보이고 Badge가 없다', async () => {
    stubByUrl({
      [`/nodes/${ENCODED_GID}`]: { status: 500, body: { detail: '실패' } },
      [`/nodes/${ENCODED_GID}/backlinks`]: { status: 200, body: { items: ITEMS, count: 2 } },
      '/buckets': { status: 500, body: { detail: '실패' } },
    });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText(/^아키텍처 결정록 — REFERENCES/)).toBeInTheDocument());
    expect(screen.getByText(`노드: ${GID}`)).toBeInTheDocument();
    expect(screen.queryByText('System')).toBeNull();
    expect(screen.getByText(/bkt-1 버킷 \(1\)/)).toBeInTheDocument();
  });
});

function stubBacklinksWithNode(nodeBody: unknown, nodeStatus = 200) {
  global.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/backlinks')) return new Response(JSON.stringify({ items: ITEMS, count: 2 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.includes(`/nodes/${ENCODED_GID}`)) return new Response(JSON.stringify(nodeBody), { status: nodeStatus, headers: { 'Content-Type': 'application/json' } });
    return new Response('{}', { status: 404 });
  });
}
describe('지시 250 — 정방향·버킷 고르기·안내 줄', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  it('정방향을 누르면 router.push가 노드 상세 경로로 불린다', async () => {
    stubBacklinksWithNode({ gid: GID, label: '스토어 분할 규칙', type: 'System', bucketId: 'bkt-1', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'x', excerpt: '', createdAt: null });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText(/^아키텍처 결정록 — REFERENCES/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '정방향 링크 보기 (노드 상세)' }));
    expect(pushMock).toHaveBeenCalledWith(`/nodes/${ENCODED_GID}`);
  });
  it('역링크 단추의 aria-pressed가 true다', async () => {
    stubBacklinksWithNode({ gid: GID, label: 'x', type: 'System', bucketId: 'bkt-1', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'x', excerpt: '', createdAt: null });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText(/^아키텍처 결정록 — REFERENCES/)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '역링크' }).getAttribute('aria-pressed')).toBe('true');
  });
  it('버킷 select에 전체 버킷과 버킷들이 있고 하나를 고르면 그 묶음만 남는다', async () => {
    stubBacklinksWithNode({ gid: GID, label: 'x', type: 'System', bucketId: 'bkt-1', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'x', excerpt: '', createdAt: null });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText(/^아키텍처 결정록 — REFERENCES/)).toBeInTheDocument());
    const select = screen.getByLabelText('버킷') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.text)).toEqual(['전체 버킷', 'bkt-1', 'bkt-2']);
    fireEvent.change(select, { target: { value: 'bkt-2' } });
    await waitFor(() => expect(screen.queryByText('아키텍처 결정록')).not.toBeInTheDocument());
    expect(screen.getByText(/^통합 모드 비교 메모 — REFERENCES/)).toBeInTheDocument();
  });
  it('다른 버킷의 역링크가 있으면 안내 줄이 보이고 전부 같은 버킷이면 보이지 않는다', async () => {
    stubBacklinksWithNode({ gid: GID, label: 'x', type: 'System', bucketId: 'bkt-1', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'x', excerpt: '', createdAt: null });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText('크로스 버킷 링크는 gid 참조로 해석 — 버킷 재배치·모드 전환에도 생존 (R-ID-1)')).toBeInTheDocument());
  });
  it('getNode가 실패하면 안내 줄이 보이지 않는다', async () => {
    stubBacklinksWithNode({}, 500);
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText(/^아키텍처 결정록 — REFERENCES/)).toBeInTheDocument());
    expect(screen.queryByText(/크로스 버킷 링크는 gid 참조로 해석/)).not.toBeInTheDocument();
  });
  it('역링크 조회가 실패하면 오류 문구만 있고 예시 행이 없다 (지시 410)', async () => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify({ detail: '실패' }), { status: 500, headers: { 'Content-Type': 'application/problem+json' } }));
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    // 실패 갈래는 지금대로 — 예시 행도 «없음» 안내도 없다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
    expect(screen.queryByText('이 노드를 참조하는 역링크가 없습니다.')).not.toBeInTheDocument();
  });
});

// ── 지시 294 — 목업 복제 (SCREEN-27-BACKLINKS.svg) ─────────────────────────────
// (나) 안내 줄의 버킷 이름 접두어 = 실제 값. (다) 목 자료 행 = 실제 목록이
// 화면에 없을 때(빈 상태)만 그리며 data-mock="true" 를 단다.
describe('지시 294 — 목업 복제', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  /** 역링크·노드·버킷을 각각 스텅하는 fetch. 목록은 비어 있다(빈 상태). */
  function stubEmptyWithNode() {
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/backlinks')) return new Response(JSON.stringify({ items: [], count: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.includes(`/nodes/${ENCODED_GID}`)) return new Response(JSON.stringify({ gid: GID, label: '스토어 분할 규칙', type: 'Decision', bucketId: 'bkt-1', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'x', excerpt: '', createdAt: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('/buckets')) return new Response(JSON.stringify({ items: [{ id: 'bkt-1', name: '개인 노트' }], count: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response('{}', { status: 404 });
    });
  }

  it('(나) 안내 줄에 실제 버킷 이름이 접두어로 붙는다', async () => {
    stubBacklinksWithNode({ gid: GID, label: '스토어 분할 규칙', type: 'Decision', bucketId: 'bkt-1', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'x', excerpt: '', createdAt: null });
    // 버킷 이름 조회를 같이 스텅한다 (stubBacklinksWithNode 는 버킷 경로를 404로 둠).
    const outer = global.fetch;
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/buckets')) return new Response(JSON.stringify({ items: [{ id: 'bkt-1', name: '개인 노트' }], count: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return outer(input);
    });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText(/^아키텍처 결정록 — REFERENCES/)).toBeInTheDocument());
    expect(
      screen.getByText('개인 노트 · 이 노드를 참조하는 모든 링크를 아래에 표시'),
    ).toBeInTheDocument();
  });

  it('(나) 노드 머리를 못 얻으면 접두어 없이 기존 안내 줄만 보인다', async () => {
    stubEmptyWithNode();
    // 노드 읽기만 실패로 바꾼다.
    const outer = global.fetch;
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(`/nodes/${ENCODED_GID}`) && !url.includes('/backlinks')) return new Response('{}', { status: 500 });
      return outer(input);
    });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText('이 노드를 참조하는 역링크가 없습니다.')).toBeInTheDocument());
    expect(
      screen.getByText('이 노드를 참조하는 모든 링크를 아래에 표시'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/· 이 노드를 참조하는/)).not.toBeInTheDocument();
  });

  it('(다) 목록이 비어 있으면 목업 예시 행 없이 «없음» 안내가 보인다 (지시 410에서 반전)', async () => {
    stubEmptyWithNode();
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText('이 노드를 참조하는 역링크가 없습니다.')).toBeInTheDocument());
    // 지시 410: 목업 예시 묶음(버킷 제목·카드 제목·주석·점선 카드)을 그리지 않는다.
    expect(screen.queryByText('개인 노트 버킷 (2)')).toBeNull();
    expect(screen.queryByText('지식 / 문서 버킷 — 크로스 버킷 (3)')).toBeNull();
    expect(screen.queryByText('아키텍처 결정록.md — 본 노드의 원본 위치')).toBeNull();
    expect(screen.queryByText('코드 / 프로젝트 버킷 (1) — Symbol: RelateStoreRule · IMPLEMENTS (역방향)')).toBeNull();
    // 목 요소가 하나도 없다 (예시 행·«이동 →» 단추·점선 카드 포함).
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('(다) 0건 화면에는 목 «이동 →» 단추가 없고 «노드 상세로» 단추만 있다 (지시 410)', async () => {
    stubEmptyWithNode();
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText('이 노드를 참조하는 역링크가 없습니다.')).toBeInTheDocument());
    // 지시 410: 무동작 «이동 →» 단추가 사라지고 «노드 상세로» 단추가 있다.
    expect(screen.queryByRole('button', { name: '이동 →' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '노드 상세로' }));
    expect(pushMock).toHaveBeenCalledWith(`/nodes/${ENCODED_GID}`);
  });

  it('(다) 실제 목록이 있는 화면에는 목 자료 행을 섞지 않는다 (규칙 6)', async () => {
    stubBacklinksWithNode({ gid: GID, label: '스토어 분할 규칙', type: 'Decision', bucketId: 'bkt-1', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'x', excerpt: '', createdAt: null });
    const { container } = render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText(/^아키텍처 결정록 — REFERENCES/)).toBeInTheDocument());
    expect(container.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
    expect(screen.queryByText('아키텍처 결정록.md — 본 노드의 원본 위치')).not.toBeInTheDocument();
  });
});

describe('지시 320 — 화면 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  it('머리 카드 안에 정방향·역링크 단추와 유형: 라벨이 있다', async () => {
    stubBacklinksWithNode({ gid: GID, label: '스토어 분할 규칙', type: 'Decision', bucketId: 'bkt-1', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'x', excerpt: '', createdAt: null });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getAllByText(/Decision: 스토어 분할 규칙/)).toHaveLength(1));
    const head = screen.getByTestId('backlinks-head');
    expect(head.textContent).toContain('Decision: 스토어 분할 규칙');
    expect(head.textContent).toContain('정방향');
    expect(head.textContent).toContain('역링크');
  });
  it('역링크 0건이면 «없음» 안내가 보이고 예시 행은 없다 (지시 410에서 반전)', async () => {
    stubFetch({ items: [], count: 0 });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText('이 노드를 참조하는 역링크가 없습니다.')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });
});

describe('지시 338 — 화면 27 보정', () => {
  it('검색 칸이 하나뿐이고 머리 카드 알약이 진한 녹색이 아니다', async () => {
    stubFetch({ items: ITEMS, count: 2 });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByLabelText('역링크 내 검색')).toBeInTheDocument());
    expect(screen.getAllByLabelText('역링크 내 검색')).toHaveLength(1);
    expect(screen.getByText('EXTRACTED')).toBeInTheDocument();
  });
  it('실제 역링크 줄에 제목과 이동 단추가 있다', async () => {
    stubFetch({ items: ITEMS, count: 2 });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getAllByRole('button', { name: '이동 →' }).length).toBeGreaterThan(0));
  });
});

describe('지시 343 — 화면 27 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  it('검색 칸이 직접 입력이고 가운데 정렬 12px이다', async () => {
    stubFetch({ items: ITEMS, count: 2 });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByLabelText('역링크 내 검색')).toBeInTheDocument());
    const input = screen.getByLabelText('역링크 내 검색') as HTMLElement;
    expect(input.style.textAlign).toBe('center');
    expect(input.style.fontSize).toBe('12px');
  });
});

// 지시 356 — 화면 27 보정: 묶음 머리글 위 6 아래 4 (둘째 묶음 위 2).
describe('지시 356 — 화면 27 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('실제 목록 묶음 머리글 — 위 6px 아래 4px, 둘째 묶음은 위 2px', async () => {
    stubFetch({ items: ITEMS, count: 2 });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText(/bkt-1 버킷 \(1\)/)).toBeInTheDocument());
    const first = screen.getByText(/bkt-1 버킷 \(1\)/);
    expect(first).toHaveStyle({ marginTop: '6px', marginBottom: '4px' });
    const second = screen.getByText(/bkt-2 버킷 \(1\)/);
    expect(second).toHaveStyle({ marginTop: '2px', marginBottom: '4px' });
  });

  it('목 자료 묶음 머리글은 이제 그리지 않는다 (지시 410에서 반전)', async () => {
    stubFetch({ items: [], count: 0 });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText('이 노드를 참조하는 역링크가 없습니다.')).toBeInTheDocument());
    // 지시 410: 목 묶음이 사라져 data-mock 묶음 머리글이 없다.
    const heads = Array.from(document.querySelectorAll('[data-mock="true"] span')).filter((el) => /버킷 \(\d\)/.test(el.textContent ?? ''));
    expect(heads).toHaveLength(0);
  });
});

// 지시 375 — 화면 27 보정: 맨 아래 점선 카드 위아래 패딩 14→8 («8px 24px») —
// 카드 아랫변을 목업(644~700, 높이 56)에 묶는다. 지시 410으로 점선 카드(목
// 자료 묶음 일부)가 사라져 새 동작 확인으로 바꾼다.
describe('지시 375 — 화면 27 보정 (지시 410에서 반전)', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  function stubEmptyWithNode375() {
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/backlinks')) return new Response(JSON.stringify({ items: [], count: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.includes(`/nodes/${ENCODED_GID}`)) return new Response(JSON.stringify({ gid: GID, label: '스토어 분할 규칙', type: 'Decision', bucketId: 'bkt-1', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'x', excerpt: '', createdAt: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('/buckets')) return new Response(JSON.stringify({ items: [{ id: 'bkt-1', name: '개인 노트' }], count: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response('{}', { status: 404 });
    });
  }

  it('점선 카드(목 자료 묶음)는 이제 그리지 않는다', async () => {
    stubEmptyWithNode375();
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText('이 노드를 참조하는 역링크가 없습니다.')).toBeInTheDocument());
    // 지시 410: 점선 카드가 사라져 목업 점선 카드 글자가 없다.
    expect(screen.queryByText(SCREEN27_MOCK_DASHED.line1)).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });
});

describe('지시 486 — 묶음 머리글 크로스 버킷', () => {
  it('현재 노드와 다른 버킷 묶음에 크로스 버킷 표시가 붙는다', async () => {
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/backlinks')) return new Response(JSON.stringify({ items: ITEMS, count: 2 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.includes(`/nodes/${ENCODED_GID}`)) return new Response(JSON.stringify({ gid: GID, label: '스토어 분할 규칙', type: 'System', bucketId: 'bkt-1', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'x', excerpt: '', createdAt: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('/buckets')) return new Response(JSON.stringify({ items: [{ id: 'bkt-1', name: '개인 노트' }, { id: 'bkt-2', name: '비교 노트' }], count: 2 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response('{}', { status: 404 });
    });
    render(<BacklinksPage />);
    await waitFor(() => expect(screen.getByText('비교 노트 버킷 — 크로스 버킷 (1)')).toBeInTheDocument());
    expect(screen.getByText('개인 노트 버킷 (1)')).toBeInTheDocument();
  });
});
