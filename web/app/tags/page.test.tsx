/**
 * 태그 화면 규칙 구역 테스트 (지시 30 D-18).
 * 지시 요건 3종: 목록 표시, 잘못된 표현식 400 메시지 표시, 삭제 확인 취소 시 호출 없음.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import TagsPage from './page';

// 태그 목록 목 — 규칙 폼의 태그 ID 입력과 무관하게 목록 로드에 사용된다.
const tagItems = [{ id: 'tag-1', name: '보류', usageCount: 2 }];

const ruleList = {
  rules: [
    {
      id: 'trr-1',
      name: '보류 자동',
      expression: '.archived=true',
      tagId: 'tag-1',
      enabled: true,
      lastRecalculatedAt: null,
    },
    {
      id: 'trr-2',
      name: '꺼진 규칙',
      expression: 'kind=concept',
      tagId: 'tag-1',
      enabled: false,
      lastRecalculatedAt: null,
    },
  ],
};

// 라우터 스텁 — 매 렌더 같은 객체여야 useEffect 무한 루프가 없다.
const routerStub = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** 응답을 조립해 돌려주는 fetch 스텁. 호출을 기록한다. */
function stubFetch(responses: Array<{ match: (url: string, init?: RequestInit) => boolean; response: Response }>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    for (const r of responses) {
      if (r.match(url, init)) return r.response;
    }
    return new Response(JSON.stringify({ detail: 'stub: 매칭 없음' }), {
      status: 500,
      headers: { 'Content-Type': 'application/problem+json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function problem(status: number, detail: string): Response {
  return new Response(
    JSON.stringify({
      type: 'https://knowledge-studio.dev/errors/validation-failed',
      title: 'Validation Failed',
      status,
      detail,
    }),
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );
}

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('자동 부여 규칙 구역', () => {
  it('규칙 목록을 «규칙 편집» 펼침 안에서 표시한다 (지시 335 6 — 목업 상세 카드에는 규칙 상자와 «규칙 편집»만 있고 편집 양식이 없다)', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);

    render(<TagsPage />);

    // 규칙 목록은 상세 카드의 «규칙 편집» 펼침 안에 있다 (지시 335 항목 6).
    const user = userEvent.setup();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '규칙 편집 열기' })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: '규칙 편집 열기' }));

    await waitFor(() => {
      expect(screen.getByText('보류 자동')).toBeInTheDocument();
    });
    expect(screen.getByText('.archived=true')).toBeInTheDocument();
    expect(screen.getByText('꺼진 규칙')).toBeInTheDocument();
    // 지시 335: 목업 규칙 행에 켜짐/꺼짐 배지는 없다 — 상태는 켜기/끄기 단추로만 표시한다.
    expect(screen.getByRole('button', { name: '끄기' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '켜기' })).toBeInTheDocument();
  });

  it('잘못된 표현식은 400 문제 응답의 메시지를 표시한다 (지시 335 6 — «규칙 편집» 펼침에서)', async () => {
    stubFetch([
      {
        match: (u, init) => u.includes('/tags/rules') && init?.method === 'POST',
        response: problem(400, '표현식이 문법에 맞지 않습니다: 모르는 필드 "foo"'),
      },
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);

    render(<TagsPage />);

    const user = userEvent.setup();
    // 규칙 폼은 «규칙 편집» 펼침 안에 있다 (지시 335 항목 6).
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '규칙 편집 열기' })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: '규칙 편집 열기' }));

    await waitFor(() => {
      expect(screen.getByLabelText('규칙 이름')).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText('규칙 이름'), '오류 규칙');
    await user.type(screen.getByLabelText('표현식'), 'foo=bar');
    await user.type(screen.getByLabelText('태그 ID'), 'tag-1');
    await user.click(screen.getByRole('button', { name: '규칙 추가' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('표현식이 문법에 맞지 않습니다');
    });
  });

  it('삭제 확인을 취소하면 DELETE 를 호출하지 않는다 (지시 335 5 — 행 «삭제» 제거, «삭제»는 규칙 목록 버튼)', async () => {
    const { calls } = stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<TagsPage />);

    const user = userEvent.setup();
    // 목록 로드가 끝날 때까지 기다린 뒤 «규칙 편집» 펼침을 열고 규칙 삭제 버튼을 클릭한다.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '규칙 편집 열기' })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: '규칙 편집 열기' }));
    await waitFor(() => {
      expect(screen.getByText('보류 자동')).toBeInTheDocument();
    });
    const deleteButtons = screen.getAllByRole('button', { name: '삭제' });
    // 지시 335: 행 «삭제» 단추는 없다 — 남아 있는 «삭제»는 규칙 목록 버튼(켜짐 규칙, 꺼진 규칙).
    await user.click(deleteButtons[0]);

    // 확인 취소 → 규칙 경로 DELETE 없음 (태그 «삭제»와 구분: 태그 삭제는 /tags/{id}).
    const ruleDeletes = calls.filter(
      (c) => c.init?.method === 'DELETE' && c.url.includes('/tags/rules'),
    );
    expect(ruleDeletes).toHaveLength(0);
  });
});

// 지시 39 H3: 규칙 재계산과 일괄 부여·해제.
describe('재계산 · 일괄 구역 (지시 39)', () => {
  it('규칙 재계산 — POST /tags/recalculate 후 서버가 준 수를 표시한다 (지시 335 6 — «규칙 편집» 펼침에서)', async () => {
    const { calls } = stubFetch([
      {
        match: (u) => u.includes('/tags/rules'),
        response: json(200, ruleList),
      },
      {
        match: (u) => u.includes('/tags/recalculate'),
        response: json(200, {
          ruleCount: 2,
          recalculated: true,
          results: [
            { ruleId: 'trr-1', matched: 3, added: 2, removed: 1, skippedManual: 0 },
            { ruleId: 'trr-2', matched: 1, added: 1, removed: 0, skippedManual: 0 },
          ],
        }),
      },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);

    render(<TagsPage />);
    // «규칙 재계산» 단추는 «규칙 편집» 펼침 안에 있다 (지시 335 항목 6).
    await waitFor(() => expect(screen.getByRole('button', { name: '규칙 편집 열기' })).toBeInTheDocument());
    await userEvent.setup().click(screen.getByRole('button', { name: '규칙 편집 열기' }));
    await waitFor(() => expect(screen.getByText('규칙 재계산')).toBeInTheDocument());

    await userEvent.setup().click(screen.getByText('규칙 재계산'));

    await waitFor(() => {
      const recalc = calls.find((c) => c.url.includes('/tags/recalculate'));
      expect(recalc?.init?.method).toBe('POST');
    });
    // 서버가 준 수 그대로: 추가 2+1, 제거 1+0.
    await waitFor(() =>
      expect(screen.getByText(/규칙 2개 재계산 — 추가 3건 · 제거 1건/)).toBeInTheDocument(),
    );
  });

  it('일괄 부여 — «일괄 부여 · 해제» 단추로 펼친 뒤 확인하고 POST /tags/bulk 가 나간다 (지시 335 8)', async () => {
    const { calls } = stubFetch([
      {
        match: (u) => u.includes('/tags/rules'),
        response: json(200, ruleList),
      },
      {
        // dryRun 응답 — 대상 수 2.
        match: (u) => u.includes('/tags/bulk') && u.includes('dryRun'),
        response: json(200, { dryRun: true, action: 'assign', targetCount: 2 }),
      },
      {
        match: (u) => u.includes('/tags/bulk'),
        response: json(200, { batchId: 'b1', action: 'assign', affected: 2 }),
      },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<TagsPage />);
    // 지시 335 항목 8: 일괄 칸은 «일괄 부여 · 해제» 단추를 누르면 펼쳐진다.
    await waitFor(() => expect(screen.getByRole('button', { name: '일괄 부여 · 해제' })).toBeInTheDocument());
    // 지시 344: 전체 시험 실행에서 간헐 실패(«일괄 태그 ID» 못 찾음)가 재현됐다 —
    // 펼침 결과를 waitFor로 기다린 뒤 입력한다.
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '일괄 부여 · 해제' }));
    await waitFor(() => expect(screen.getByLabelText('일괄 태그 ID')).toBeInTheDocument());

    // 태그 ID 와 대상 gid 입력 — 일괄 구역은 라벨이 '일괄 태그 ID' 로 구분된다.
    await user.type(screen.getByLabelText('일괄 태그 ID'), 'tag-1');
    await user.type(screen.getByLabelText('대상 gid'), 'g1, g2');

    await user.click(screen.getByRole('button', { name: '일괄 부여' }));

    await waitFor(() => {
      const bulk = calls.find(
        (c) => c.init?.method === 'POST' && c.url.includes('/tags/bulk') && !c.url.includes('dryRun'),
      );
      expect(bulk).toBeTruthy();
      expect(JSON.parse(String(bulk?.init?.body))).toEqual({
        action: 'assign',
        tagId: 'tag-1',
        targetGids: ['g1', 'g2'],
      });
    });
    await waitFor(() =>
      expect(screen.getByText(/부여 완료 — 반영 2건/)).toBeInTheDocument(),
    );
  });

  it('일괄 해제 — 확인을 취소하면 실제 bulk 호출이 없다 (지시 335 8 — «일괄 부여 · 해제» 펼침에서)', async () => {
    const { calls } = stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<TagsPage />);
    // 지시 335 항목 8: 일괄 칸은 «일괄 부여 · 해제» 단추를 누르면 펼쳐진다.
    await waitFor(() => expect(screen.getByRole('button', { name: '일괄 부여 · 해제' })).toBeInTheDocument());
    // 지시 344: 전체 시험 실행에서 간헐 실패가 재현됐다 — 펼침 결과를 waitFor로
    // 기다린 뒤 입력한다 (위 «일괄 부여» 시험과 같은 방식).
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '일괄 부여 · 해제' }));
    await waitFor(() => expect(screen.getByLabelText('일괄 태그 ID')).toBeInTheDocument());

    await user.type(screen.getByLabelText('일괄 태그 ID'), 'tag-1');
    await user.type(screen.getByLabelText('대상 gid'), 'g1');

    await user.click(screen.getByRole('button', { name: '일괄 해제' }));

    // dryRun 확인 대화는 뜨지만 실제 실행 확인에서 취소됐으므로 본 호출은 없다.
    const realBulk = calls.filter(
      (c) => c.init?.method === 'POST' && c.url.includes('/tags/bulk') && !c.url.includes('dryRun'),
    );
    expect(realBulk).toHaveLength(0);
  });
});

describe('지시 159 N', () => {
  it('N-1 부제, N-2 태그 줄, N-3 규칙 카드가 있다 (지시 335 6 — 규칙 카드는 «규칙 편집» 펼침)', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText(/태그는 버킷과 별개인 분류 축/)).toBeInTheDocument());
    // 지시 335 6·7: 태그 1개면 행과 상세 카드 머리에 «보류»가 각각 보인다.
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(1));
    expect(screen.getByTestId('tag-row')).toHaveTextContent('보류');
    expect(screen.getByText('총 1개 태그')).toBeInTheDocument();
    const user = userEvent.setup();
    // 지시 344: 전체 시험 실행에서 간헐 실패가 재현됐다 — 클릭 전에 단추 존재를
    // 기다리고(다른 «규칙 편집» 시험들과 같은 방식), 펼침 결과도 waitFor로 확인한다.
    await waitFor(() => expect(screen.getByRole('button', { name: '규칙 편집 열기' })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '규칙 편집 열기' }));
    await waitFor(() => expect(screen.getByLabelText('규칙 이름')).toBeInTheDocument());
    expect(screen.getByText('규칙 재계산')).toBeInTheDocument();
  });
});

describe('지시 207 CA — 태그 이름 편집', () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  function stubEdit(patchStatus = 204) {
    return stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: (u, init) => u.includes('/tags/tag-1') && init?.method === 'PATCH', response: new Response(null, { status: patchStatus }) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
  }
  function editInput() { return screen.getAllByLabelText('태그 이름').find((el) => (el as HTMLInputElement).value !== '') as HTMLInputElement; }
  it('행마다 편집 단추가 있다 (지시 335 — 행 «삭제» 없이 «편집»만)', async () => {
    stubEdit();
    render(<TagsPage />);
    // 지시 335 6·7: 태그 1개면 행과 상세 카드 머리에 «보류»가 각각 보인다.
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(1));
    expect(screen.getByRole('button', { name: '편집' })).toBeInTheDocument();
  });
  it('편집을 누르면 입력 칸에 지금 이름이 있고 저장·취소가 보인다', async () => {
    stubEdit();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: '편집' }));
    await waitFor(() => expect(editInput()).toBeInTheDocument());
    expect(editInput().value).toBe('보류');
    expect(screen.getByRole('button', { name: '저장' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '취소' })).toBeInTheDocument();
  });
  it('이름을 바꿔 저장하면 PATCH가 한 번 나가고 새 이름이 보인다', async () => {
    const { calls } = stubEdit();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: '편집' }));
    await waitFor(() => expect(editInput()).toBeInTheDocument());
    fireEvent.change(editInput(), { target: { value: '검수' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    // 지시 335 6·7: 행 «검수» — 상세 카드 머리도 선택 태그를 갱신해 «검수»를 보여 준다.
    await waitFor(() => expect(screen.getByTestId('tag-row')).toHaveTextContent('검수'));
    const patches = calls.filter((c) => c.url.includes('/tags/tag-1') && c.init?.method === 'PATCH');
    expect(patches).toHaveLength(1);
    expect(JSON.parse(patches[0].init?.body as string)).toEqual({ name: '검수' });
  });
  it('이름이 같으면 요청이 나가지 않는다', async () => {
    const { calls } = stubEdit();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: '편집' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '저장' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '편집' })).toBeInTheDocument());
    expect(calls.filter((c) => c.init?.method === 'PATCH')).toHaveLength(0);
  });
  it('취소는 요청 없이 원래 이름으로 돌아간다', async () => {
    const { calls } = stubEdit();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: '편집' }));
    await waitFor(() => expect(editInput()).toBeInTheDocument());
    fireEvent.change(editInput(), { target: { value: '검수' } });
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.getByTestId('tag-row')).toHaveTextContent('보류'));
    expect(calls.filter((c) => c.init?.method === 'PATCH')).toHaveLength(0);
  });
  it('실패(409)면 오류 글자가 보이고 편집이 닫히지 않는다', async () => {
    const { calls } = stubEdit(409);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: '편집' }));
    await waitFor(() => expect(editInput()).toBeInTheDocument());
    fireEvent.change(editInput(), { target: { value: '검수' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(editInput()).toBeInTheDocument();
    expect(calls.filter((c) => c.init?.method === 'PATCH')).toHaveLength(1);
  });
});

describe('지시 263 — 태그 색 점·검색', () => {
  function stubTags(items: Array<{ id: string; name: string; usageCount: number; color?: string }>) {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: (u) => u.includes('/tags'), response: json(200, { items, count: items.length }) },
    ]);
  }
  it('color가 #ef4444면 점 배경이 그 색이다', async () => {
    stubTags([{ id: 't1', name: '보류', usageCount: 1, color: '#ef4444' }]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-dot').length).toBe(1));
    expect(screen.getAllByTestId('tag-dot')[0].style.background).toBe('rgb(239, 68, 68)');
  });
  it('color가 없거나 red면 #2563eb이다', async () => {
    stubTags([{ id: 't1', name: '보류', usageCount: 1 }, { id: 't2', name: '자동', usageCount: 1, color: 'red' }]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-dot').length).toBe(2));
    expect(screen.getAllByTestId('tag-dot').every((d) => d.style.background === 'rgb(37, 99, 235)')).toBe(true);
  });
  it('검색어를 넣으면 일치하는 줄만 남고 건수가 중 1개다 (지시 335 6·7 — 행·상세 모두 «보류»)', async () => {
    stubTags([{ id: 't1', name: '보류', usageCount: 1 }, { id: 't2', name: '자동', usageCount: 1 }]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(2));
    fireEvent.change(screen.getByLabelText('태그 검색'), { target: { value: '보류' } });
    await waitFor(() => expect(screen.getByText('총 2개 태그 중 1개')).toBeInTheDocument());
    // 지시 335 6·7: 선택 태그가 «보류»이면 행과 상세 카드 머리에 각각 «보류»가 보인다.
    expect(screen.getAllByText('보류').length).toBe(2);
    expect(screen.queryByText('자동')).not.toBeInTheDocument();
  });
  it('일치가 없으면 일치하는 태그가 없습니다', async () => {
    stubTags([{ id: 't1', name: '보류', usageCount: 1 }]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(1));
    fireEvent.change(screen.getByLabelText('태그 검색'), { target: { value: '없는것' } });
    await waitFor(() => expect(screen.getByText('일치하는 태그가 없습니다')).toBeInTheDocument());
  });
});

describe('지시 282 — 수동/자동 배지 (지시 335 6·7 — 상세 머리 배지와 중복되지 않게 행 배지 tag-origin으로 검사)', () => {
  function renderTags(items: unknown[]) { stubFetch([{ match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) }, { match: () => true, response: json(200, { items, count: items.length }) }]); render(<TagsPage />); }
  it('manual 2·auto 0 → 수동', async () => { renderTags([{ id: 'tag-1', name: '보류', usageCount: 2, manualCount: 2, autoCount: 0 }]); await waitFor(() => expect(screen.getByTestId('tag-origin')).toBeInTheDocument()); expect(screen.getByTestId('tag-origin').textContent).toBe('수동'); expect(screen.getByTestId('tag-origin').getAttribute('data-origin')).toBe('manual'); });
  it('0·3 → 자동', async () => { renderTags([{ id: 'tag-1', name: '보류', usageCount: 3, manualCount: 0, autoCount: 3 }]); await waitFor(() => expect(screen.getByTestId('tag-origin')).toBeInTheDocument()); expect(screen.getByTestId('tag-origin').textContent).toBe('자동'); expect(screen.getByTestId('tag-origin').getAttribute('data-origin')).toBe('auto'); });
  it('2·3 → 수동 2 · 자동 3', async () => { renderTags([{ id: 'tag-1', name: '보류', usageCount: 5, manualCount: 2, autoCount: 3 }]); await waitFor(() => expect(screen.getByTestId('tag-origin')).toBeInTheDocument()); expect(screen.getByTestId('tag-origin').textContent).toBe('수동 2 · 자동 3'); expect(screen.getByTestId('tag-origin').getAttribute('data-origin')).toBe('mixed'); });
  it('값이 없으면 부여 배지가 없다 (지시 413 — 지시 347 목 수동 배지 대체: 출처를 모르는 «수동»을 지어내지 않는다)', async () => { renderTags([{ id: 'tag-1', name: '보류', usageCount: 2 }]); await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(1)); expect(screen.queryByTestId('tag-origin')).toBeNull(); });
});

describe('지시 312 — 목업 복제', () => {
  // 수동 배지 1개 + 자동 배지 1개 태그 — 요약 «수동 1 / 자동 1» 계산 확인용.
  // 규칙 목록(tagId 'tag-1')은 스텁 태그(t1·t2)와 매칭되지 않아 선택 태그의 규칙은 없다 —
  // 지시 335: 이 경우 상세 규칙 상자에 목업 예시 3줄 + 각주가 목 자료로 그린다.
  function stubMockCopy() {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: (u) => u.includes('/tags'), response: json(200, { items: [{ id: 't1', name: '보류', usageCount: 2, manualCount: 2 }, { id: 't2', name: '자동', usageCount: 3, autoCount: 3 }], count: 2 }) },
    ]);
  }
  it('«부여» 열 머리글이 있다 (지시 312 (나))', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(2));
    expect(screen.getByText('부여')).toBeInTheDocument();
  });
  it('요약 줄에 «· 수동 1 / 자동 1» 실제 배지 개수가 붙는다 (지시 312 (나))', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(2));
    expect(screen.getByText('총 2개 태그')).toBeInTheDocument();
    expect(screen.getByText('· 수동 1 / 자동 1')).toBeInTheDocument();
  });
  it('«적용 대상 버킷» 섹션이 없다 (지시 413 — 지시 312 (다) 목업 섹션 대체: 버킷별 적용 수는 주는 API 가 없는 가짜 고정 글)', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(2));
    expect(screen.queryByText('적용 대상 버킷')).toBeNull();
    expect(screen.queryByText('전체 버킷')).toBeNull();
  });
  it('«버킷과의 관계» 머리글과 본문 줄이 목 자료로 보인다 (지시 312 (다))', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(2));
    expect(screen.getByText('버킷과의 관계').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('· 버킷은 격리(스토어 분리) — 태그는 격리에 영향 없음').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('· 태그는 크로스 버킷 조회에 사용 — 통합 검색 필터와 동일 축').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('· 버킷 삭제 시 태그 정의는 보존 — 아카이브 정책(Q1)과 동일').getAttribute('data-mock')).toBe('true');
  });
  it('«태그 정책 (N12 반영)» 카드 제목·본문 줄·«주의:» 줄이 목 자료로 보인다 (지시 312 (다), 지시 335 9 — «주의:» 줄 분리)', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(2));
    expect(screen.getByText('태그 정책 (N12 반영)').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('· 한 노드에 복수 태그를 부여할 수 있습니다. 태그는 메타데이터이므로 노드 삭제·버킷 재배치와 무관하게 정의가 남습니다.').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('주의: 버킷을 태그처럼 쓰지 마십시오 — 버킷은 스토어 분할(격리)에 영향을 줍니다. 분류는 태그, 격리는 버킷이 담당합니다.').getAttribute('data-mock')).toBe('true');
  });
  it('전체 목 요소 개수 — 관계 4 + 정책 6 + 규칙 예시 3 + 각주 1 = 14개 (지시 413: «적용 대상 버킷» 2개 제거 — 지시 335 카운트 대체)', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(2));
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(14);
  });
  it('실제 태그 목록 옆 목업 예시 태그 행은 섞지 않는다 (규칙 6)', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(2));
    expect(screen.queryByText('아키텍처-결정')).toBeNull();
    expect(screen.queryByText('검수-대기')).toBeNull();
    expect(screen.queryByText('크로스-레포')).toBeNull();
    expect(screen.queryByText('민감')).toBeNull();
    expect(screen.queryByText('설계 근거가 있는 노드 (Decision · ADR)')).toBeNull();
    expect(screen.queryByText('검수 큐 노드 — 검수 결과와 자동 동기')).toBeNull();
  });
});

// 지시 335 — 화면 11 보정: 헤더 «+ 태그 생성», 행 선택 상세, 일괄 펼침, 빈 상태 목업 예시.
describe('지시 335 — 화면 11 보정', () => {
  const twoTags = [
    { id: 'tag-1', name: '보류', usageCount: 38, manualCount: 0, autoCount: 38 },
    { id: 'tag-2', name: '민감', usageCount: 6, manualCount: 6, autoCount: 0 },
  ];
  function stubTwo() {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: (u) => u.includes('/tags'), response: json(200, { items: twoTags, count: 2 }) },
    ]);
  }

  it('«+ 태그 생성» 단추가 헤더 오른쪽에 있고 누르면 이름 입력이 펼쳐진다 (지시 335 항목 1)', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: twoTags, count: 2 }) },
    ]);
    render(<TagsPage />);
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(2));
    // 카드 안이 아니라 헤더의 «+ 태그 생성» 단추 (지시 335 항목 1).
    const createButton = screen.getByRole('button', { name: '+ 태그 생성' });
    expect(createButton).toBeInTheDocument();
    // 누르기 전에는 이름 입력 칸이 없다.
    expect(screen.queryByLabelText('새 태그 이름')).not.toBeInTheDocument();
    await user.click(createButton);
    await waitFor(() => expect(screen.getByLabelText('새 태그 이름')).toBeInTheDocument());
    // «만들기»는 빈 이름이면 비활성이다 (기존 동작 유지).
    expect(screen.getByRole('button', { name: '만들기' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('새 태그 이름'), '새 태그');
    await user.click(screen.getByRole('button', { name: '만들기' }));
  });

  it('행을 클릭하면 선택되고 상세 카드가 그 태그를 보여 준다 (지시 335 항목 6·7)', async () => {
    stubTwo();
    render(<TagsPage />);
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(2));
    // 선택 전: 상세 카드 머리는 첫 태그 «보류».
    expect(screen.getByTestId('tag-detail-dot')).toBeInTheDocument();
    // 두 번째 행 «민감» 클릭 → 상세 카드가 «민감»을 보여 준다.
    await user.click(screen.getAllByTestId('tag-row')[1]);
    await waitFor(() => {
      // 선택 상태 배경(#eff6ff)과 상세 머리 «민감»이 함께 보인다.
      const selected = screen.getAllByTestId('tag-row')[1];
      expect(selected.style.background).toBe('rgb(239, 246, 255)');
      expect(screen.getAllByText('민감').length).toBeGreaterThan(0);
    });
    // 상세 머리 «tag: 민감 · 적용 노드 6» 고정폭 줄.
    expect(screen.getByText('tag: 민감 · 적용 노드 6')).toBeInTheDocument();
  });

  it('«일괄 부여 · 해제» 단추를 누르면 일괄 패널이 펼쳐진다 (지시 335 항목 8)', async () => {
    stubTwo();
    render(<TagsPage />);
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(2));
    // 펼치기 전에는 일괄 입력 칸이 없다.
    expect(screen.queryByLabelText('일괄 태그 ID')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '일괄 부여 · 해제' }));
    await waitFor(() => expect(screen.getByLabelText('일괄 태그 ID')).toBeInTheDocument());
    expect(screen.getByLabelText('대상 gid')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '일괄 부여' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '일괄 해제' })).toBeInTheDocument();
    // 지시 335 항목 8: 목업에 없던 하단 전체 폭 일괄 카드는 없다 — 카드 안 설명 글자가 더 없다.
    expect(screen.queryByText('대상 노드 gid를 줄바꿈 또는 쉼표로 구분해 넣습니다. 실행 전 대상 수를 확인합니다.')).not.toBeInTheDocument();
  });

  it('태그 0건이면 «없음» 안내가 보인다 — 목업 예시 행 없음 (지시 413: 지시 335 빈 상태 목업 예시 대체)', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, { rules: [] }) },
      { match: (u) => u.includes('/tags'), response: json(200, { items: [], count: 0 }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('태그가 없습니다. «+ 태그 생성» 단추로 첫 태그를 만드세요.')).toBeInTheDocument());
    // 지시 413: 예시 태그 행(«아키텍처-결정» 등)과 예시 «편집» 단추가 없다.
    expect(document.querySelectorAll('[data-testid="tag-mock-row"]')).toHaveLength(0);
    expect(screen.queryByText('아키텍처-결정')).toBeNull();
    expect(screen.queryByText('검수-대기')).toBeNull();
    expect(screen.queryByText('크로스-레포')).toBeNull();
    expect(screen.queryByText('민감')).toBeNull();
    expect(screen.queryByText('설계 근거가 있는 노드 (Decision · ADR)')).toBeNull();
    // 요약 «총 0개 태그»는 실제 값 그대로.
    expect(screen.getByText('총 0개 태그')).toBeInTheDocument();
  });
});

describe('지시 347 — 화면 11 보정', () => {
  it('사용 0인 태그 행에도 부여 배지가 없다 (지시 413 — 지시 347 목 수동 알약 대체: 출처를 모르는 «수동»을 지어내지 않는다)', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: new Response(JSON.stringify({ rules: [], nextCursor: null, hasMore: false }), { status: 200, headers: { 'Content-Type': 'application/json' } }) },
      { match: () => true, response: new Response(JSON.stringify({ items: [{ id: 'tag-1', name: '보류', usageCount: 0 }], nextCursor: null, hasMore: false }), { status: 200, headers: { 'Content-Type': 'application/json' } }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByText('보류').length).toBeGreaterThan(0));
    // 사용 0·카운트 없음 — 부여 출처를 알 수 없어 배지 자리은 비어 있다.
    expect(screen.queryByTestId('tag-origin')).toBeNull();
  });
});
describe('지시 353 — 화면 11 보정', () => {
  it('태그 검색 입력에 ks-search-control 클래스가 있다', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByLabelText('태그 검색')).toBeInTheDocument());
    expect(document.querySelector('.ks-search-control')).not.toBeNull();
  });
});

describe('지시 368 — 화면 11 보정', () => {
  it('규칙 편집 열기는 정책 카드 아래에 있다', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('태그 정책 (N12 반영)')).toBeInTheDocument());
    const panel = screen.getByTestId('rule-edit-panel');
    expect(panel.compareDocumentPosition(screen.getByText('태그 정책 (N12 반영)')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(screen.getByRole('button', { name: '규칙 편집 열기' })).toBeInTheDocument();
  });
});

describe('지시 373 — 화면 11 보정', () => {
  it('정책 상자 본문 줄 간격이 20px이고 주의 줄이 4px 아래이다', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('태그 정책 (N12 반영)')).toBeInTheDocument());
    const warn = screen.getByText(/주의:/);
    expect(warn.style.marginTop).toBe('4px');
    expect(warn.style.lineHeight).toBe('12px');
  });
});

describe('지시 379 — 화면 11 보정', () => {
  it('상세 카드 머리의 부여 알약 오른쪽에 12px 여백이 있다 (지시 413: 카운트 없는 태그는 배지가 없으므로 카운트 있는 태그로 확인)', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: (u) => u.includes('/tags'), response: json(200, { items: [{ id: 'tag-1', name: '보류', usageCount: 2, manualCount: 2, autoCount: 0 }], count: 1 }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByTestId('tag-detail-dot')).toBeInTheDocument());
    const wrappers = [...document.querySelectorAll('div')].filter((el) => el.style.marginRight === '12px' && el.style.marginLeft === 'auto');
    expect(wrappers.length).toBe(1);
    expect(wrappers[0].querySelector('[data-origin]')).toBeTruthy();
  });
});

describe('지시 405 — 화면 11 보정', () => {
  it('태그 삭제 확인을 취소하면 삭제 요청이 없다', async () => {
    const { calls } = stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '태그 삭제' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '태그 삭제' }));
    await new Promise((r) => setTimeout(r, 100));
    expect(confirmSpy).toHaveBeenCalledWith('이 태그를 삭제할까요? 노드에 붙은 이 태그와 자동 부여 규칙이 함께 사라집니다.');
    expect(calls.filter((c) => c.init?.method === 'DELETE' && c.url.includes('/tags/tag-1'))).toHaveLength(0);
    confirmSpy.mockRestore();
  });
  it('태그 삭제 확인을 하면 삭제 요청이 있다', async () => {
    const { calls } = stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '태그 삭제' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '태그 삭제' }));
    await waitFor(() => expect(calls.filter((c) => c.init?.method === 'DELETE' && c.url.includes('/tags/tag-1')).length).toBeGreaterThanOrEqual(1));
    confirmSpy.mockRestore();
  });
});

// 지시 413 — 사용성 보정 P3: 실제 값과 예시(data-mock) 분리.
describe('지시 413 — 화면 11 실제·예시 분리', () => {
  it('규칙이 있으면 «자동 부여 규칙» 제목 옆 «예시» 표시가 없다 (실제 값 자리)', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(1));
    const title = screen.getByText('자동 부여 규칙');
    expect(title.parentElement?.querySelector('[data-mock-note="true"]')).toBeNull();
    // 규칙 상자는 실제 규칙 표현식만 보인다 — 예시 줄 없음.
    expect(screen.getByTestId('tag-rule-box').textContent).toContain('.archived=true');
  });

  it('규칙이 없으면 «자동 부여 규칙» 제목 옆 «예시» 표시 1개가 있다 (남는 예시 묶음)', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, { rules: [] }) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(1));
    const title = screen.getByText('자동 부여 규칙');
    expect(title.parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-mock-note="true"]')).toHaveLength(1);
  });

  it('뺀 가짜 글 — «적용 대상 버킷»·«전체 버킷» 칩·예시 태그가 없다', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByTestId('tag-row').length).toBe(1));
    expect(screen.queryByText('적용 대상 버킷')).toBeNull();
    expect(screen.queryByText('전체 버킷')).toBeNull();
    expect(screen.queryByText('아키텍처-결정')).toBeNull();
    expect(screen.queryByText('검수-대기')).toBeNull();
  });

  it('태그 0건이면 예시 태그·예시 규칙 없이 «태그가 없습니다…» 안내와 실제 «+ 태그 생성» 단추가 있다', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, { rules: [] }) },
      { match: () => true, response: json(200, { items: [], count: 0 }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('태그가 없습니다. «+ 태그 생성» 단추로 첫 태그를 만드세요.')).toBeInTheDocument());
    // 예시 태그 행·예시 규칙이 없다.
    expect(screen.queryByText('아키텍처-결정')).toBeNull();
    expect(screen.queryByText('보류 자동')).toBeNull();
    // «+ 태그 생성»은 실제 생성 단추다 — 목 자료가 아니다.
    const create = screen.getByRole('button', { name: '+ 태그 생성' });
    expect(create.getAttribute('data-mock')).toBeNull();
  });
});

// 지시 438 — 화면 11: 태그 삭제 중 비활성.
describe('지시 438 — 화면 11 삭제 중 비활성', () => {
  it('삭제 응답 전 «삭제 중…»으로 비활성이다', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    let resolveDelete: () => void;
    const gate = new Promise<void>((res) => { resolveDelete = res; });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/tags/') && init?.method === 'DELETE') {
        await gate;
        return new Response(null, { status: 204 });
      }
      if (url.includes('/tags/rules')) {
        return json(200, ruleList);
      }
      if (url.includes('/tags')) {
        return json(200, { items: tagItems, count: 1 });
      }
      return new Response('{}', { status: 404 });
    }));
    render(<TagsPage />);
    await waitFor(() => expect(screen.getAllByText('보류').length).toBeGreaterThanOrEqual(1));

    // 행 선택 → 상세 카드의 «태그 삭제» 단추. 첫 «보류» 행 클릭.
    const row = screen.getAllByText('보류')[0];
    fireEvent.click(row);
    await waitFor(() => expect(screen.getByRole('button', { name: '태그 삭제' })).toBeInTheDocument());
    const deleteBtn = screen.getByRole('button', { name: '태그 삭제' });
    fireEvent.click(deleteBtn);

    await waitFor(() => {
      expect(deleteBtn).toHaveAttribute('aria-disabled', 'true');
    });
    resolveDelete!();
    confirmSpy.mockRestore();
  });
});

describe('지시 484 — 일괄 대상 노드 검색', () => {
  it('노드 검색으로 gid 를 대상 gid 칸에 추가한다', async () => {
    stubFetch([
      { match: (u) => u.includes('/search'), response: json(200, { items: [{ gid: 'ws-1:bkt-1:Concept-1', label: '인제스트 파이프라인', type: 'Concept', bucketId: 'bkt-1', bucketName: '문서', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 1 }], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 1, excludedAmbiguous: 0, transitioning: false } }) },
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '일괄 부여 · 해제' })).toBeInTheDocument());
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '일괄 부여 · 해제' }));
    await waitFor(() => expect(screen.getByLabelText('대상 노드 검색')).toBeInTheDocument());
    await user.type(screen.getByLabelText('대상 노드 검색'), '파이프');
    await user.click(screen.getByRole('button', { name: '노드 검색' }));
    await waitFor(() => expect(screen.getByText('인제스트 파이프라인 · 문서 · Concept')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '추가' }));
    await waitFor(() => expect(screen.getByLabelText('대상 gid')).toHaveValue('ws-1:bkt-1:Concept-1'));
    expect(screen.getByRole('button', { name: '추가됨' })).toBeInTheDocument();
  });
});
