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
  it('규칙 목록을 표시한다', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);

    render(<TagsPage />);

    await waitFor(() => {
      expect(screen.getByText('보류 자동')).toBeInTheDocument();
    });
    expect(screen.getByText('.archived=true')).toBeInTheDocument();
    expect(screen.getByText('꺼진 규칙')).toBeInTheDocument();
    // 켜짐/꺼짐 배지.
    expect(screen.getByText('켜짐')).toBeInTheDocument();
    expect(screen.getByText('꺼짐')).toBeInTheDocument();
  });

  it('잘못된 표현식은 400 문제 응답의 메시지를 표시한다', async () => {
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

  it('삭제 확인을 취소하면 DELETE 를 호출하지 않는다', async () => {
    const { calls } = stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<TagsPage />);

    const user = userEvent.setup();
    // 목록 로드가 끝날 때까지 기다린 뒤 규칙 삭제 버튼을 클릭한다.
    await waitFor(() => {
      expect(screen.getByText('보류 자동')).toBeInTheDocument();
    });
    const deleteButtons = screen.getAllByRole('button', { name: '삭제' });
    // 규칙 구역의 삭제 버튼 (마지막 2개: 켜짐 규칙, 꺼진 규칙).
    await user.click(deleteButtons[deleteButtons.length - 2]);

    // 확인 취소 → 규칙 경로 DELETE 없음 (태그 삭제 버튼과 구분: 태그 삭제는 /tags/{id}).
    const ruleDeletes = calls.filter(
      (c) => c.init?.method === 'DELETE' && c.url.includes('/tags/rules'),
    );
    expect(ruleDeletes).toHaveLength(0);
  });
});

// 지시 39 H3: 규칙 재계산과 일괄 부여·해제.
describe('재계산 · 일괄 구역 (지시 39)', () => {
  it('규칙 재계산 — POST /tags/recalculate 후 서버가 준 수를 표시한다', async () => {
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

  it('일괄 부여 — 확인 후 POST /tags/bulk 가 나가고 반영 수를 표시한다', async () => {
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
    await waitFor(() => expect(screen.getByText('일괄 부여')).toBeInTheDocument());

    // 태그 ID 와 대상 gid 입력 — 일괄 구역은 라벨이 '일괄 태그 ID' 로 구분된다.
    await userEvent.setup().type(screen.getByLabelText('일괄 태그 ID'), 'tag-1');
    await userEvent.setup().type(screen.getByLabelText('대상 gid'), 'g1, g2');

    await userEvent.setup().click(screen.getByText('일괄 부여'));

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

  it('일괄 해제 — 확인을 취소하면 실제 bulk 호출이 없다', async () => {
    const { calls } = stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('일괄 해제')).toBeInTheDocument());

    await userEvent.setup().type(screen.getByLabelText('일괄 태그 ID'), 'tag-1');
    await userEvent.setup().type(screen.getByLabelText('대상 gid'), 'g1');

    await userEvent.setup().click(screen.getByText('일괄 해제'));

    // dryRun 확인 대화는 뜨지만 실제 실행 확인에서 취소됐으므로 본 호출은 없다.
    const realBulk = calls.filter(
      (c) => c.init?.method === 'POST' && c.url.includes('/tags/bulk') && !c.url.includes('dryRun'),
    );
    expect(realBulk).toHaveLength(0);
  });
});

describe('지시 159 N', () => {
  it('N-1 부제, N-2 태그 줄, N-3 규칙 카드가 있다', async () => {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: () => true, response: json(200, { items: tagItems, count: 1 }) },
    ]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText(/태그는 버킷과 별개인 분류 축/)).toBeInTheDocument());
    expect(screen.getByText('보류')).toBeInTheDocument();
    expect(screen.getByText('총 1개 태그')).toBeInTheDocument();
    expect(screen.getByLabelText('규칙 이름')).toBeInTheDocument();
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
  it('행마다 편집 단추가 있다', async () => {
    stubEdit();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '편집' })).toBeInTheDocument();
  });
  it('편집을 누르면 입력 칸에 지금 이름이 있고 저장·취소가 보인다', async () => {
    stubEdit();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '편집' }));
    await waitFor(() => expect(editInput()).toBeInTheDocument());
    expect(editInput().value).toBe('보류');
    expect(screen.getByRole('button', { name: '저장' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '취소' })).toBeInTheDocument();
  });
  it('이름을 바꿔 저장하면 PATCH가 한 번 나가고 새 이름이 보인다', async () => {
    const { calls } = stubEdit();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '편집' }));
    await waitFor(() => expect(editInput()).toBeInTheDocument());
    fireEvent.change(editInput(), { target: { value: '검수' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.getByText('검수')).toBeInTheDocument());
    const patches = calls.filter((c) => c.url.includes('/tags/tag-1') && c.init?.method === 'PATCH');
    expect(patches).toHaveLength(1);
    expect(JSON.parse(patches[0].init?.body as string)).toEqual({ name: '검수' });
  });
  it('이름이 같으면 요청이 나가지 않는다', async () => {
    const { calls } = stubEdit();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '편집' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '저장' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '편집' })).toBeInTheDocument());
    expect(calls.filter((c) => c.init?.method === 'PATCH')).toHaveLength(0);
  });
  it('취소는 요청 없이 원래 이름으로 돌아간다', async () => {
    const { calls } = stubEdit();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '편집' }));
    await waitFor(() => expect(editInput()).toBeInTheDocument());
    fireEvent.change(editInput(), { target: { value: '검수' } });
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    expect(calls.filter((c) => c.init?.method === 'PATCH')).toHaveLength(0);
  });
  it('실패(409)면 오류 글자가 보이고 편집이 닫히지 않는다', async () => {
    const { calls } = stubEdit(409);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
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
  it('검색어를 넣으면 일치하는 줄만 남고 건수가 중 1개다', async () => {
    stubTags([{ id: 't1', name: '보류', usageCount: 1 }, { id: 't2', name: '자동', usageCount: 1 }]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('태그 검색'), { target: { value: '보류' } });
    await waitFor(() => expect(screen.getByText('총 2개 태그 중 1개')).toBeInTheDocument());
    expect(screen.queryByText('자동')).not.toBeInTheDocument();
  });
  it('일치가 없으면 일치하는 태그가 없습니다', async () => {
    stubTags([{ id: 't1', name: '보류', usageCount: 1 }]);
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('태그 검색'), { target: { value: '없는것' } });
    await waitFor(() => expect(screen.getByText('일치하는 태그가 없습니다')).toBeInTheDocument());
  });
});

describe('지시 282 — 수동/자동 배지', () => {
  function renderTags(items: unknown[]) { stubFetch([{ match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) }, { match: () => true, response: json(200, { items, count: items.length }) }]); render(<TagsPage />); }
  it('manual 2·auto 0 → 수동', async () => { renderTags([{ id: 'tag-1', name: '보류', usageCount: 2, manualCount: 2, autoCount: 0 }]); await waitFor(() => expect(screen.getByText('수동')).toBeInTheDocument()); expect(screen.getByTestId('tag-origin').getAttribute('data-origin')).toBe('manual'); });
  it('0·3 → 자동', async () => { renderTags([{ id: 'tag-1', name: '보류', usageCount: 3, manualCount: 0, autoCount: 3 }]); await waitFor(() => expect(screen.getByText('자동')).toBeInTheDocument()); expect(screen.getByTestId('tag-origin').getAttribute('data-origin')).toBe('auto'); });
  it('2·3 → 수동 2 · 자동 3', async () => { renderTags([{ id: 'tag-1', name: '보류', usageCount: 5, manualCount: 2, autoCount: 3 }]); await waitFor(() => expect(screen.getByText('수동 2 · 자동 3')).toBeInTheDocument()); expect(screen.getByTestId('tag-origin').getAttribute('data-origin')).toBe('mixed'); });
  it('값이 없으면 tag-origin이 없다', async () => { renderTags([{ id: 'tag-1', name: '보류', usageCount: 2 }]); await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument()); expect(screen.queryByTestId('tag-origin')).toBeNull(); });
});

describe('지시 312 — 목업 복제', () => {
  // 수동 배지 1개 + 자동 배지 1개 태그 — 요약 «수동 1 / 자동 1» 계산 확인용.
  function stubMockCopy() {
    stubFetch([
      { match: (u) => u.includes('/tags/rules'), response: json(200, ruleList) },
      { match: (u) => u.includes('/tags'), response: json(200, { items: [{ id: 't1', name: '보류', usageCount: 2, manualCount: 2 }, { id: 't2', name: '자동', usageCount: 3, autoCount: 3 }], count: 2 }) },
    ]);
  }
  it('«부여» 열 머리글이 있다 (지시 312 (나))', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    expect(screen.getByText('부여')).toBeInTheDocument();
  });
  it('요약 줄에 «· 수동 1 / 자동 1» 실제 배지 개수가 붙는다 (지시 312 (나))', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    expect(screen.getByText('총 2개 태그')).toBeInTheDocument();
    expect(screen.getByText('· 수동 1 / 자동 1')).toBeInTheDocument();
  });
  it('«적용 대상 버킷»·«전체 버킷»이 목 자료로 보인다 (지시 312 (다))', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    expect(screen.getByText('적용 대상 버킷').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('전체 버킷').getAttribute('data-mock')).toBe('true');
  });
  it('«버킷과의 관계» 머리글과 본문 줄이 목 자료로 보인다 (지시 312 (다))', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    expect(screen.getByText('버킷과의 관계').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('· 버킷은 격리(스토어 분리) — 태그는 격리에 영향 없음').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('· 태그는 크로스 버킷 조회에 사용 — 통합 검색 필터와 동일 축').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('· 버킷 삭제 시 태그 정의는 보존 — 아카이브 정책(Q1)과 동일').getAttribute('data-mock')).toBe('true');
  });
  it('«태그 정책 (N12 반영)» 카드 제목과 본문 줄이 목 자료로 보인다 (지시 312 (다))', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    expect(screen.getByText('태그 정책 (N12 반영)').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('· 한 노드에 복수 태그를 부여할 수 있습니다. 태그는 메타데이터이므로 노드 삭제·버킷 재배치와 무관하게 정의가 남습니다.').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('주의: 버킷을 태그처럼 쓰지 마십시오 — 버킷은 스토어 분할(격리)에 영향을 줍니다. 분류는 태그, 격리는 버킷이 담당합니다.').getAttribute('data-mock')).toBe('true');
  });
  it('전체 목 요소 개수 — 적용 대상 2 + 관계 4 + 정책 6 = 12개', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(12);
  });
  it('실제 태그 목록 옆 목업 예시 태그 행은 섞지 않는다 (규칙 6)', async () => {
    stubMockCopy();
    render(<TagsPage />);
    await waitFor(() => expect(screen.getByText('보류')).toBeInTheDocument());
    expect(screen.queryByText('아키텍처-결정')).toBeNull();
    expect(screen.queryByText('검수-대기')).toBeNull();
    expect(screen.queryByText('크로스-레포')).toBeNull();
    expect(screen.queryByText('민감')).toBeNull();
    expect(screen.queryByText('설계 근거가 있는 노드 (Decision · ADR)')).toBeNull();
    expect(screen.queryByText('검수 큐 노드 — 검수 결과와 자동 동기')).toBeNull();
  });
});
