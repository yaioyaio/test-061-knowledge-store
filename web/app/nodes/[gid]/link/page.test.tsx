/**
 * 수동 링크 생성 화면 테스트 (지시 35 화면 23).
 * 지시 35 요구: 유형·대상 선택 POST 본문 / 409(중복) 메시지 / 성공 후 노드 상세 이동.
 * fetch 는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LinkCreatePage from './page';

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

const TARGET = {
  gid: 'ws-01:test:node-0099',
  label: 'Symbol: RelateStoreRule',
  type: 'Symbol',
  bucketId: 'bkt-1',
  bucketName: '지식 버킷',
  confidenceTag: 'EXTRACTED',
  confidence: 1.0,
};

/** 검색·제안 스텁 라우트. 링크 생성 응답은 호출별로 정한다. */
function stubFetch(linkResponse?: { status: number; body: unknown }) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';

    // 대상 노드 검색
    if (url.includes('/search') && method === 'GET') {
      return new Response(
        JSON.stringify({
          items: [TARGET],
          nextCursor: null,
          hasMore: false,
          meta: { storesQueried: 1, tookMs: 5, excludedAmbiguous: 0, transitioning: false },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.includes(`/nodes/${ENCODED_GID}`) && method === 'GET') {
      return new Response(JSON.stringify({ gid: GID, label: '스토어 분할 규칙', type: 'Concept', bucketId: 'bkt-1', confidenceTag: 'EXTRACTED', confidence: 0.9, source: 'test', excerpt: '', createdAt: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    // 링크 생성
    if (url.includes('/links') && method === 'POST') {
      return new Response(
        JSON.stringify(
          linkResponse?.body ?? {
            sourceGid: GID,
            targetGid: TARGET.gid,
            linkType: 'REFERENCES',
            recorded: 'bkt-1.md',
            note: '그래프 재색인 시 반영 예정 (명세 §4.4)',
          },
        ),
        {
          status: linkResponse?.status ?? 201,
          headers: { 'Content-Type': 'application/json' },
        },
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

/** 대상 검색 → 후보 클릭까지 진행. */
async function pickTarget() {
  fireEvent.change(screen.getByLabelText('대상 노드 검색'), {
    target: { value: 'RelateStoreRule' },
  });
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Symbol: RelateStoreRule' })).toBeInTheDocument();
  });
  fireEvent.click(screen.getByRole('button', { name: 'Symbol: RelateStoreRule' }));
  await waitFor(() => {
    expect(screen.getByText(/선택됨: Symbol: RelateStoreRule/)).toBeInTheDocument();
  });
}

describe('수동 링크 생성 화면 (23)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('유형·대상·메모를 골라 POST 본문이 맞는지 확인한다', async () => {
    const fetchMock = stubFetch();
    render(<LinkCreatePage />);

    // 유형 선택 — 기본값 REFERENCES에서 DECIDES로 변경 (네이티브 <select>)
    const typeSelect = screen.getByLabelText('관계 타입') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'DECIDES' } });

    // 대상 선택
    await pickTarget();

    // 메모 입력
    fireEvent.change(screen.getByLabelText('링크 메모'), {
      target: { value: '결정 근거 링크' },
    });

    // 미리보기 표시
    expect(screen.getByText(/—DECIDES→/)).toBeInTheDocument();

    // 생성
    fireEvent.click(screen.getByRole('button', { name: '링크 생성' }));

    // POST 본문 확인 — 유형·대상·메모가 실려 간다
    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
      );
      expect(postCall).toBeDefined();
    });
    const postCall = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    )!;
    const postUrl = String(postCall[0]);
    expect(postUrl).toContain(`/nodes/${ENCODED_GID}/links`);
    const body = JSON.parse(String((postCall[1] as RequestInit).body));
    expect(body).toMatchObject({
      targetGid: TARGET.gid,
      linkType: 'DECIDES',
      note: '결정 근거 링크',
    });
  });

  it('중복 링크(409)면 서버 메시지를 표시한다', async () => {
    stubFetch({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        detail: '같은 링크(소스·대상·유형)가 이미 기록돼 있습니다.',
      },
    });
    render(<LinkCreatePage />);

    await pickTarget();
    fireEvent.click(screen.getByRole('button', { name: '링크 생성' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        '같은 링크(소스·대상·유형)가 이미 기록돼 있습니다.',
      );
    });
    // 이동하지 않는다
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('생성 성공 시 노드 상세로 돌아간다 (목록 갱신은 재조회)', async () => {
    stubFetch();
    render(<LinkCreatePage />);

    await pickTarget();
    fireEvent.click(screen.getByRole('button', { name: '링크 생성' }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith(`/nodes/${ENCODED_GID}`);
    });
  });
});
describe('지시 204 AZ — 검색 결과 행의 버킷 이름', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  it('bucketName 이 있으면 식별자 · 버킷 이름이 보인다', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    fireEvent.change(screen.getByLabelText('대상 노드 검색'), { target: { value: 'RelateStoreRule' } });
    await waitFor(() => expect(screen.getByText('ws-01:test:node-0099 · 지식 버킷')).toBeInTheDocument());
  });
  it('bucketName 이 빈 글자면 식별자만 보인다', async () => {
    global.fetch = vi.fn(async () => new Response(
      JSON.stringify({ items: [{ ...TARGET, bucketName: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 5, excludedAmbiguous: 0, transitioning: false } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    render(<LinkCreatePage />);
    fireEvent.change(screen.getByLabelText('대상 노드 검색'), { target: { value: 'RelateStoreRule' } });
    await waitFor(() => expect(screen.getByText('ws-01:test:node-0099')).toBeInTheDocument());
    expect(screen.queryByText(/· 지식 버킷/)).toBeNull();
  });
});

describe('지시 240 — 시작 노드·미리보기 이름', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  it('getNode가 이름을 돌려주면 시작 노드 칸에 이름과 유형이 보인다', async () => {
    stubFetch(); render(<LinkCreatePage />);
    // 지시 340 항목 5: 유형 Badge 는 목업에 없어 지웠다 — 유형은 이름 앞 글자로
    // «Concept: 스토어 분할 규칙» 한 텍스트로 보인다 («스토어 분할 규칙» 단독은
    // 대상 선택 후 미리보기에만 나온다).
    await waitFor(() => expect(screen.getAllByText('Concept: 스토어 분할 규칙').length).toBeGreaterThanOrEqual(1));
    expect(screen.getAllByText(GID).length).toBeGreaterThanOrEqual(1);
  });
  it('getNode가 실패해도 gid가 보이고 화면이 깨지지 않는다', async () => {
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(`/nodes/${ENCODED_GID}`)) return new Response('{}', { status: 500 });
      if (url.includes('/search')) return new Response(JSON.stringify({ items: [TARGET], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 5, excludedAmbiguous: 0, transitioning: false } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response('{}', { status: 404 });
    });
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getAllByText(GID).length).toBeGreaterThanOrEqual(1));
    expect(screen.getByText('현재 보고 있는 노드')).toBeInTheDocument();
  });
  it('대상을 고르면 미리보기에 두 이름이 보인다', async () => {
    stubFetch(); render(<LinkCreatePage />);
    await pickTarget();
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    expect(screen.getByText(/—REFERENCES→/)).toBeInTheDocument();
    expect(screen.getAllByText(/Symbol: RelateStoreRule/).length).toBeGreaterThanOrEqual(1);
  });
});

// 지시 326 — 화면 23 목업 복제: 시작 노드 힌트 뒷부분·검색 안내(목 자료)와
// 후보 목록이 비어 있을 때의 목업 검색 결과 예시 행(목 자료).
describe('지시 326 — 목업 복제', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('«현재 보고 있는 노드» 줄에 목업 힌트 뒷부분이 목 자료로 붙는다', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('현재 보고 있는 노드')).toBeInTheDocument());
    const suffix = screen.getByText('— 클릭 변경으로 다른 노드 시작도 가능');
    expect(suffix.getAttribute('data-mock')).toBe('true');
  });

  it('시작 노드 칸에 목업 검색 안내가 목 자료로 보인다', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('현재 보고 있는 노드')).toBeInTheDocument());
    const hint = screen.getByText('검색: 이름 · gid · 버킷으로 노드 찾기');
    expect(hint.getAttribute('data-mock')).toBe('true');
  });

  it('검색 전(후보 목록이 비어 있을 때) 목업 결과 예시 행이 목 자료로 보인다', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('현재 보고 있는 노드')).toBeInTheDocument());
    const title = screen.getByText('Concept: 버킷 = 스토어 = 프로세스');
    expect(title.getAttribute('data-mock')).toBe('true');
    const sub = screen.getByText('ws-local:knowledge:node-0117 · 지식 버킷');
    expect(sub.getAttribute('data-mock')).toBe('true');
  });

  it('전체 목 요소 개수 — 힌트 뒷부분 1 + 검색 안내 1 + 예시 행 (제목·부제 2개) + 고르기 «▾» 1 + «단방향 →» 1 = 6개', async () => {
    // 지시 340 항목 5·6: 시작 노드 고르기 상자의 «▾» 와 관계 타입 칸의
    // «단방향 →» 상자가 목 자료로 추가돼 4 → 6이 됐다.
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('현재 보고 있는 노드')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(6);
  });

  it('후보 0건일 때 예시 행 제목 안에 예시 알약 1개가 있다 (지시 455)', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('Concept: 버킷 = 스토어 = 프로세스')).toBeInTheDocument());
    expect(screen.getByText('Concept: 버킷 = 스토어 = 프로세스').parentElement?.querySelectorAll('[data-mock-note="true"]')).toHaveLength(1);
  });

  it('실제 후보 행이 있으면 목업 결과 예시 행을 섞지 않는다', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await pickTarget();
    // 실제 후보 행(버튼)이 보인다 — 목업 예시 행의 제목·부제는 없다.
    expect(screen.getByRole('button', { name: 'Symbol: RelateStoreRule' })).toBeInTheDocument();
    expect(screen.queryByText('Concept: 버킷 = 스토어 = 프로세스')).not.toBeInTheDocument();
    expect(screen.queryByText('ws-local:knowledge:node-0117 · 지식 버킷')).not.toBeInTheDocument();
    // 지시 340: «▾»·«단방향 →» 상자는 평시 목 자료 — 예시 행 없이 4개.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(4);
  });
});

// 지시 340 — 화면 23 보정: 2×2 격자·동그라미 단계 번호·한 줄 관계 타입·파란 안내 상자.
describe('지시 340 — 화면 23 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('네 카드가 2×2 격자에 흰 바탕으로 놓인다 (항목 1·2)', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('현재 보고 있는 노드')).toBeInTheDocument());
    // 격자 컨테이너 — 두 칸 484px.
    const grid = document.querySelector('div[style*="grid-template-columns"]') as HTMLElement;
    expect(grid).toBeTruthy();
    expect(grid.getAttribute('style')).toContain('grid-template-columns: 484px 484px');
    // 카드 4개 — 흰 바탕 (#ffffff).
    const cards = [...grid.children] as HTMLElement[];
    expect(cards).toHaveLength(4);
    for (const card of cards) {
      expect(card.getAttribute('style')).toContain('background: rgb(255, 255, 255)');
    }
  });

  it('단계 번호는 파란 동그라미(28px) 안 흰 숫자, 옆 제목은 15px 700 (항목 4)', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('현재 보고 있는 노드')).toBeInTheDocument());
    // 동그라미 «1» — 파란 배경, 지름 28.
    const one = screen.getByText('1').closest('span') as HTMLElement;
    expect(one.getAttribute('style')).toContain('background: rgb(37, 99, 235)');
    expect(one.getAttribute('style')).toContain('width: 28px');
    // 제목 «시작 노드» — 15px 700.
    const title = screen.getByText('시작 노드');
    expect(title.getAttribute('style')).toContain('font-size: 15px');
    expect(title.getAttribute('style')).toContain('font-weight: 700');
  });

  it('관계 타입 칸은 한 줄 — 고르기(200폭)·«방향»·«단방향 →» 상자 (항목 6)', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('현재 보고 있는 노드')).toBeInTheDocument());
    // 고르기 select — 200폭 36높이.
    const select = screen.getByLabelText('관계 타입') as HTMLSelectElement;
    expect(select.getAttribute('style')).toContain('width: 200px');
    expect(select.getAttribute('style')).toContain('height: 36px');
    // «방향» 글자와 «단방향 →» 상자 (data-mock).
    expect(screen.getByText('방향')).toBeInTheDocument();
    const arrow = screen.getByText('단방향 →');
    expect(arrow.getAttribute('data-mock')).toBe('true');
    expect(arrow.getAttribute('style')).toContain('width: 176px');
  });

  it('안내 상자는 파란 바탕, 취소·링크 생성 단추는 목업 크기 (항목 10·11)', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('현재 보고 있는 노드')).toBeInTheDocument());
    // 안내 상자 첫 줄 — 파란 계열 글자.
    const notice = screen.getByText('수동 링크는 링크 스토어(F3)에 gid 참조로 기록됩니다');
    expect(notice.getAttribute('style')).toContain('color: rgb(29, 78, 216)');
    // 단추 — 취소 84×34 흰 바탕, 링크 생성 92×34 파란 바탕.
    const cancel = screen.getByRole('button', { name: '취소' });
    expect(cancel.getAttribute('style')).toContain('width: 84px');
    expect(cancel.getAttribute('style')).toContain('height: 34px');
    const create = screen.getByRole('button', { name: '링크 생성' });
    expect(create.getAttribute('style')).toContain('width: 92px');
    expect(create.getAttribute('style')).toContain('background: rgb(37, 99, 235)');
  });
});

// 지시 349 — 화면 23 보정: 안내 상자 폭, ① 칸 줄 간격, ③·④ 직접 입력, 미리보기
// 글자, ② 관계 목록 줄 간격.
describe('지시 349 — 화면 23 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('최상위 폭 maxWidth 1020px (항목 1)', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('수동 링크 생성')).toBeInTheDocument());
    expect(document.querySelector('.astryx-stack[style*="max-width: 1020px"]')).not.toBeNull();
    expect(document.querySelector('.astryx-stack[style*="max-width: 1004px"]')).toBeNull();
  });

  it('① 칸 줄 간격 — 상자 위 6px, gid 위 10px, 안내 줄 위 6px·10px (항목 2)', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('시작 노드')).toBeInTheDocument());
    // 고르기 상자(«▾» 장식) — 제목 아래 6px.
    const caret = screen.getByText('▾');
    const picker = caret.closest('div') as HTMLElement;
    expect(picker).toHaveStyle({ marginTop: '6px' });
    // gid 줄 — 상자 아래 10px.
    const gidLine = screen.getByText(GID);
    expect(gidLine).toHaveStyle({ marginTop: '10px' });
    // «현재 보고 있는 노드» 묶음 — 6px, 검색 안내 — 10px.
    expect(screen.getByText('현재 보고 있는 노드').parentElement).toHaveStyle({ marginTop: '6px' });
    expect(screen.getByText(/버킷으로 노드 찾기/)).toHaveStyle({ marginTop: '10px' });
  });

  it('③ 대상 검색은 직접 input(13px) ④ 메모는 직접 textarea(12px) (항목 3)', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('대상 노드')).toBeInTheDocument());
    const search = screen.getByLabelText('대상 노드 검색');
    expect(search.tagName).toBe('INPUT');
    expect(search).toHaveStyle({ fontSize: '13px', height: '36px' });
    const note = screen.getByLabelText('링크 메모');
    expect(note.tagName).toBe('TEXTAREA');
    expect(note).toHaveStyle({ fontSize: '12px', height: '56px', resize: 'none' });
    // 동작 유지 — 입력이 먹는다.
    fireEvent.change(search, { target: { value: '스토어' } });
    expect((search as HTMLInputElement).value).toBe('스토어');
    fireEvent.change(note, { target: { value: '메모' } });
    expect((note as HTMLTextAreaElement).value).toBe('메모');
  });

  it('④ 미리보기 자리 안내 글자 13px (항목 4)', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    expect(screen.getByText('대상을 선택하면 미리보기가 표시됩니다.')).toHaveStyle({ fontSize: '13px' });
  });

  it('② 관계 목록 줄 간격 — 머리글 위 8px, 줄간격 16px (항목 5)', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('관계 타입')).toBeInTheDocument());
    const heading = screen.getByText('사용 가능 관계 (스키마 §5.5)');
    expect(heading).toHaveStyle({ marginTop: '8px', lineHeight: '16px' });
    expect(screen.getByText('USES · DECIDES · DOCUMENTS · ABOUT · OWNED_BY')).toHaveStyle({ lineHeight: '16px' });
    expect(screen.getByText('IMPLEMENTS · CALLS · IMPORTS · REFERENCES · SIMILAR_TO')).toHaveStyle({ lineHeight: '16px' });
    expect(screen.getByText('스키마 외 관계는 확장 시 정의 필요')).toHaveStyle({ lineHeight: '16px' });
  });
});

// 지시 352 — 화면 23 보정: 격자 위 여백, ② 관계 줄 간격 20px.
describe('지시 352 — 화면 23 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('2×2 격자에 위 여백 12px (항목 1)', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('시작 노드')).toBeInTheDocument());
    // 격자 — «시작 노드» 카드를 감싼 grid div.
    const title = screen.getByText('시작 노드');
    let grid: HTMLElement | null = title.parentElement;
    let found = '';
    while (grid) {
      const s = grid.getAttribute('style') ?? '';
      if (s.includes('grid-template-columns')) { found = s; break; }
      grid = grid.parentElement;
    }
    expect(found).toContain('margin-top: 12px');
  });

  it('② 관계 세 줄에 위 여백 -4px — 줄 간격 20px (항목 2)', async () => {
    stubFetch();
    render(<LinkCreatePage />);
    await waitFor(() => expect(screen.getByText('관계 타입')).toBeInTheDocument());
    expect(screen.getByText('USES · DECIDES · DOCUMENTS · ABOUT · OWNED_BY')).toHaveStyle({ marginTop: '-4px' });
    expect(screen.getByText('IMPLEMENTS · CALLS · IMPORTS · REFERENCES · SIMILAR_TO')).toHaveStyle({ marginTop: '-4px' });
    expect(screen.getByText('스키마 외 관계는 확장 시 정의 필요')).toHaveStyle({ marginTop: '-4px' });
  });
});
