/**
 * 검수 큐 화면 컴포넌트 테스트 (지시 29).
 * fetch 는 전부 가짜로 대체 — 실제 서버·네트워크 호출 금지.
 * next/navigation 은 vi.mock 으로 대체한다.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ReviewQueuePage from '../../app/review/page';

// next/navigation 모의 — useRouter 는 항상 같은 객체를 반환해야 한다.
// (페이지의 useEffect 의존성이 라우터라, 매 렌더 새 객체면 무한 재로드가 된다.)
const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** fetch 스텁 — 경로별 응답을 정한다. */
function stubFetch(routes: Record<string, { status: number; body: unknown }>) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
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
  return fn;
}

const itemA = {
  id: 'rv-1',
  bucketId: 'bkt-1',
  targetGid: 'ws01:bkt-1:node-a',
  targetKind: 'concept',
  confidenceAtSubmit: 0.87,
  promotedTag: 'EXTRACTED',
  createdAt: '2026-12-28T00:00:00Z',
};

const itemB = {
  ...itemA,
  id: 'rv-2',
  targetGid: 'ws01:bkt-1:node-b',
  confidenceAtSubmit: null, // 서버는 스냅샷 없으면 null (스키마상 NULL 가능)
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('검수 큐 화면', () => {
  it('목록을 표시한다', async () => {
    stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA, itemB], count: 2 } },
      '/review/queue/stats': { status: 200, body: { pending: 2, threshold: 5, overThreshold: false } },
    });
    render(<ReviewQueuePage />);
    // 지시 35: 행이 노드 맥락(22) 진입 링크가 되어 링크 스타일 버튼으로 표시된다.
    await waitFor(() => expect(screen.getAllByRole('button').length).toBeGreaterThanOrEqual(2));
    expect(screen.getByText('검수 큐')).toBeInTheDocument();
    expect(screen.getByText('score 0.87')).toBeInTheDocument();
  });

  it('신뢰도가 null 이어도 깨지지 않고 "신뢰도 없음" 으로 표시된다', async () => {
    stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemB], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
    });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('score —')).toBeInTheDocument());
  });

  it('승인 클릭 시 올바른 경로로 POST 한다', async () => {
    const fn = stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
      '/review/items/': { status: 200, body: { gid: itemA.targetGid, confidenceTag: 'EXTRACTED', confidence: 0.9 } },
    });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('승인')).toBeInTheDocument());

    fireEvent.click(screen.getByText('승인'));

    await waitFor(() => {
      const post = fn.mock.calls
        .map((c) => c[0])
        .some((u) => String(u).includes(`/review/items/${itemA.targetGid}/approve`));
      expect(post).toBe(true);
    });
    // 승인 성공 후 목록에서 사라진다.
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: itemA.targetGid }),
      ).not.toBeInTheDocument(),
    );
  });

  it('502 면 오류를 표시하고 항목은 유지된다', async () => {
    stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
      '/review/items/': {
        status: 502,
        body: { type: 'about:blank', title: 'store-busy', status: 502, detail: '그래프 반영 실패' },
      },
    });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('승인')).toBeInTheDocument());

    fireEvent.click(screen.getByText('승인'));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('승인에 실패했습니다.'));
    // 항목 유지 — 목록에 남아 있다 (행은 노드 맥락 진입 링크).
    expect(screen.getByRole('button', { name: itemA.targetGid })).toBeInTheDocument();
  });

  it('스토어 잠김(502 store-busy)이면 스토어 문구를 보여 준다 (지시 65 D-51)', async () => {
    stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
      '/review/items/': {
        status: 502,
        body: {
          type: 'https://knowledge-studio.dev/errors/store-busy',
          title: '스토어 사용 중',
          status: 502,
        },
      },
    });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('승인')).toBeInTheDocument());

    fireEvent.click(screen.getByText('승인'));

    await waitFor(() =>
      expect(
        screen.getByRole('alert'),
      ).toHaveTextContent('그래프 스토어가 다른 작업을 처리 중입니다. 잠시 뒤 다시 시도하세요.'),
    );
    // 항목 유지 — 목록에 남아 있다.
    expect(screen.getByRole('button', { name: itemA.targetGid })).toBeInTheDocument();
  });

  // 지시 39 H1: 고쳐서 승인 (POST /review/items/{gid}/edit).
  it('고쳐서 승인 — 편집 양식을 열고 수정 승인 시 edit 경로로 POST 한다', async () => {
    const fn = stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
      '/review/items/': { status: 200, body: { gid: itemA.targetGid, confidenceTag: 'INFERRED', confidence: 0.7 } },
    });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('고쳐서 승인')).toBeInTheDocument());

    fireEvent.click(screen.getByText('고쳐서 승인'));

    // 편집 양식이 열린다 — 명세에 있는 세 필드만.
    await waitFor(() => expect(screen.getByText('신뢰도·유형 수정 후 승인')).toBeInTheDocument());
    fireEvent.click(screen.getByText('수정 승인'));

    await waitFor(() => {
      const post = fn.mock.calls
        .map((c) => String(c[0]))
        .some((u) => u.includes('/api/v1/review/items/') && u.endsWith('/edit'));
      expect(post).toBe(true);
    });
    // 성공 후 목록에서 사라진다.
    await waitFor(() =>
      expect(screen.queryByText('신뢰도·유형 수정 후 승인')).not.toBeInTheDocument(),
    );
  });

  it('고쳐서 승인 502 — 서버 detail 을 표시하고 항목은 유지된다', async () => {
    stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
      '/review/items/': {
        status: 502,
        body: {
          type: 'about:blank',
          title: 'store-busy',
          status: 502,
          detail: '그래프 반영에 실패했습니다. 항목은 대기 상태로 남아 있습니다.',
        },
      },
    });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('고쳐서 승인')).toBeInTheDocument());

    fireEvent.click(screen.getByText('고쳐서 승인'));
    await waitFor(() => expect(screen.getByText('수정 승인')).toBeInTheDocument());
    fireEvent.click(screen.getByText('수정 승인'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('그래프 반영에 실패했습니다'),
    );
    // 항목 유지 — 편집 양식은 열려 있고 목록 행도 남아 있다.
    expect(screen.getByText('신뢰도·유형 수정 후 승인')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: itemA.targetGid })).toBeInTheDocument();
  });

  it('수정 승인 502 store-busy (서버 detail 없음) — 한국어 안내 문구가 보인다 (지시 178)', async () => {
    stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
      '/review/items/': {
        status: 502,
        body: {
          type: 'https://knowledge-studio.dev/errors/store-busy',
          title: 'Store Busy',
          status: 502,
        },
      },
    });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('고쳐서 승인')).toBeInTheDocument());

    fireEvent.click(screen.getByText('고쳐서 승인'));
    await waitFor(() => expect(screen.getByText('수정 승인')).toBeInTheDocument());
    fireEvent.click(screen.getByText('수정 승인'));

    await waitFor(() =>
      expect(
        screen.getByRole('alert'),
      ).toHaveTextContent('그래프 스토어가 다른 작업을 처리 중입니다. 잠시 뒤 다시 시도하세요.'),
    );
  });

  it('고쳐서 승인 — 신뢰도가 0~1 밖이면 서버를 부르지 않고 안내한다', async () => {
    const fn = stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
    });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('고쳐서 승인')).toBeInTheDocument());

    fireEvent.click(screen.getByText('고쳐서 승인'));
    await waitFor(() => expect(screen.getByText('신뢰도 (0~1)')).toBeInTheDocument());

    // 신뢰도 칸에 범위 밖 값을 넣고 제출한다 — 검증은 서버와 같은 규칙(0~1)이라
    // 클라이언트에서 먼저 막는다. 값 편집은 입력 요소에 직접 바꾼다.
    const confidenceInput = screen.getByLabelText('신뢰도 (0~1)');
    fireEvent.change(confidenceInput, { target: { value: '5' } });
    fireEvent.click(screen.getByText('수정 승인'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('신뢰도는 0~1 사이 숫자여야 합니다.'),
    );
    const editCalls = fn.mock.calls.filter((c) => String(c[0]).includes('/edit'));
    expect(editCalls).toHaveLength(0);
  });
});

describe('지시 153 H', () => {
  it('H-1 부제와 H-3 표 머리와 H-5 정책 하나가 있다', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('신뢰도 게이트 (R-SEA-4) · AMBIGUOUS 노드는 승인 후 기본 그래프에 포함')).toBeInTheDocument());
    expect(screen.getByText('노드 / 관계')).toBeInTheDocument();
    expect(screen.getByText('신뢰도')).toBeInTheDocument();
    expect(screen.getAllByText('검수 정책')).toHaveLength(1);
  });
  it('H-4 신뢰도 알약과 score — 가 있다', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemB], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('score —')).toBeInTheDocument());
    expect(screen.getByText('승인')).toBeInTheDocument();
    expect(screen.getByText('거부')).toBeInTheDocument();
    expect(screen.getByText('고쳐서 승인')).toBeInTheDocument();
  });
});

describe('지시 156 J', () => {
  it('네 칸 data-testid와 신뢰도 알약 글자가 있다', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } }, '/buckets': { status: 200, body: { items: [{ id: 'bkt-1', name: '지식 / 문서' }], count: 1 } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByTestId('review-col-target')).toBeInTheDocument());
    expect(screen.getByTestId('review-col-confidence')).toBeInTheDocument();
    expect(screen.getByTestId('review-col-source')).toBeInTheDocument();
    expect(screen.getByTestId('review-col-actions')).toBeInTheDocument();
    expect(screen.getByText('승인 시 EXTRACTED')).toBeInTheDocument();
  });
});

describe('지시 309 — 목업 복제', () => {
  it('«AMBIGUOUS»·«INFERRED» 칩이 실제 카운트로 보인다', async () => {
    const ambiguous = { ...itemA, id: 'rv-3', targetGid: 'ws01:bkt-1:node-c', promotedTag: 'EXTRACTED', confidenceTag: 'AMBIGUOUS' };
    const inferred = { ...itemA, id: 'rv-4', targetGid: 'ws01:bkt-1:node-d', promotedTag: 'EXTRACTED', confidenceTag: 'INFERRED' };
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA, ambiguous, inferred], count: 3 } }, '/review/queue/stats': { status: 200, body: { pending: 3, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText(/전체 3/)).toBeInTheDocument());
    expect(screen.getByTestId('chip-ambiguous')).toHaveTextContent('AMBIGUOUS 1');
    expect(screen.getByTestId('chip-inferred')).toHaveTextContent('INFERRED 1');
  });

  it('지시 467: 서버가 준 노드 이름·지금 신뢰도 표기를 행에 보여 준다', async () => {
    const named = { ...itemA, id: 'rv-9', targetGid: 'ws01:bkt-1:node-z', label: '그래프 저장소', confidenceTag: 'AMBIGUOUS' };
    stubFetch({ '/review/queue?': { status: 200, body: { items: [named], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('그래프 저장소')).toBeInTheDocument());
    expect(screen.getByTestId('chip-ambiguous')).toHaveTextContent('AMBIGUOUS 1');
    expect(screen.getByText('AMBIGUOUS')).toBeInTheDocument();
    expect(screen.queryByText('승인 시 EXTRACTED')).not.toBeInTheDocument();
    expect(screen.queryByText('ws01:bkt-1:node-z')).not.toBeInTheDocument();
  });

  it('지시 467: 이름·지금 표기가 null 이면 gid 와 «승인 시 …» 를 보인다', async () => {
    const bare = { ...itemA, id: 'rv-10', targetGid: 'ws01:bkt-1:node-y', label: null, confidenceTag: null };
    stubFetch({ '/review/queue?': { status: 200, body: { items: [bare], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('ws01:bkt-1:node-y')).toBeInTheDocument());
    expect(screen.getByText('승인 시 EXTRACTED')).toBeInTheDocument();
    expect(screen.getByTestId('chip-ambiguous')).toHaveTextContent('AMBIGUOUS 0');
  });

  it('승인률 글은 그리지 않는다 (지시 444)', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('검수 대기 1건')).toBeInTheDocument());
    expect(screen.queryByText(/승인률/)).not.toBeInTheDocument();
  });

  it('«검수 정책» 카드와 표 머리는 기존 그대로다 (목 자료가 아니다)', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('승인')).toBeInTheDocument());
    expect(screen.getByText('검수 정책').getAttribute('data-mock')).toBeNull();
    expect(screen.getByText('노드 / 관계').getAttribute('data-mock')).toBeNull();
    expect(screen.getByText('전체 1').getAttribute('data-mock')).toBeNull();
  });

  it('전체 목 요소 개수 — «일괄 승인» 단추', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('검수 대기 1건')).toBeInTheDocument());
    // 지시 334 4: «일괄 승인» 1개. 지시 382 화면 06: «일괄 승인»이 목업
    // 카드 행(행 4)으로 바뀌며 그 행 안 목 자료 4개(안내 글·점수 범위·«혼합»·
    // «전 버킷»)가 더해져 총 5개가 된다 — 지시 444에서 승인률, 지시 447에서
    // 스토어 이름 목 요소가 빠져 정확한 값 갱신(지시 334 주석 기준).
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(5);
  });

  it('목록이 있어도 목업 예시 행(통합 모드 파사드 등)은 섞지 않는다', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('승인')).toBeInTheDocument());
    // 실제 목록(row 1건) 옆에 목업 예시 행 글자가 없다 (규칙 6).
    expect(screen.queryByText('통합 모드 파사드 → 스토어 분할 규칙')).toBeNull();
    expect(screen.queryByText('RelateStoreRule → 아키텍처 결정록')).toBeNull();
    expect(screen.queryByText('멀티유저 보류 → 스토어 분할 규칙')).toBeNull();
    // 지시 334 4: «일괄 승인»은 예시 행이 아니라 무동작 목 단추로 그린다 —
    // 행이 아니라 목록 아래의 data-mock 단추다.
    const bulk = screen.getByText('일괄 승인');
    expect(bulk.getAttribute('data-mock')).toBe('true');
    expect(bulk.closest('button')?.getAttribute('type')).toBe('button');
  });
});

describe('지시 334 — 화면 06 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('1: 행 칸 폭이 목업에 가깝다 (노드 364 · 신뢰도 120 · 출처 230)', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('검수 대기 1건')).toBeInTheDocument());
    const target = screen.getByTestId('review-col-target');
    expect(target.style.width).toBe('364px');
    expect(target.style.paddingRight).toBe('16px');
    expect(screen.getByTestId('review-col-confidence').style.width).toBe('120px');
    expect(screen.getByTestId('review-col-source').style.width).toBe('230px');
  });

  it('스토어 이름 글은 그리지 않는다 (지시 447)', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } }, '/buckets': { status: 200, body: { items: [{ id: 'bkt-1', name: '개인 노트' }], count: 1 } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('검수 대기 1건')).toBeInTheDocument());
    expect(screen.queryByText('knowledge.rl')).not.toBeInTheDocument();
    // 버킷명(첫째 줄)은 행 안에 같이 있다.
    const source = screen.getByTestId('review-col-source');
    expect(source.textContent).toContain('개인 노트');
  });

  it('4: «일괄 승인» 무동작 목 단추가 목록 아래에 있다', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('검수 대기 1건')).toBeInTheDocument());
    const bulk = screen.getByText('일괄 승인');
    expect(bulk.getAttribute('data-mock')).toBe('true');
    expect(bulk.closest('button')?.getAttribute('type')).toBe('button');
    // 목록의 첫 행 카드 바깥이다.
    const firstCard = screen.getByTestId('review-col-target').closest('div[style*="988px"]');
    expect(firstCard).not.toContainElement(bulk.closest('button') as HTMLElement);
  });

  it('5: 칩은 고정 폭(minWidth)·가운데 글자로 목업 폭을 유지한다', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('검수 대기 1건')).toBeInTheDocument());
    expect(screen.getByText(/전체 1\b/).style.minWidth).toBe('80px');
    expect(screen.getByTestId('chip-ambiguous').style.minWidth).toBe('120px');
    expect(screen.getByTestId('chip-inferred').style.minWidth).toBe('110px');
  });
});

// 지시 382 — 화면 06 보정: 목록 끝의 «일괄 승인»을 목업 행 4(SCREEN-06
// :104-113)처럼 카드 행(폭 988 · 높이 72)으로 — 왼쪽 «… 외 N건 (스크롤)» +
// «검수 큐는 신뢰도 순 정렬 · 일괄 승인 지원» 두 줄, 작업 칸에 «일괄 승인»
// 단추(무동작 목 단추 그대로).
describe('지시 382 — 화면 06 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('일괄 승인 행은 카드 행이다 — «외 N건»·안내 글·단추 한 행에 있다', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('검수 대기 1건')).toBeInTheDocument());
    const bulkRow = screen.getByTestId('review-bulk-target');
    // 안내 글 두 줄이 같은 칸에 있다 (목업 행 4 왼쪽).
    expect(bulkRow).toHaveTextContent('… 외 0건 (스크롤)');
    expect(bulkRow).toHaveTextContent('검수 큐는 신뢰도 순 정렬 · 일괄 승인 지원');
    // «일괄 승인» 단추는 작업 칸(testId) 안 — 무동작 목 단추(type="button").
    const actions = screen.getByTestId('review-bulk-actions');
    const bulkBtn = actions.querySelector('button');
    expect(bulkBtn).not.toBeNull();
    expect(bulkBtn?.getAttribute('type')).toBe('button');
    expect(screen.getByText('일괄 승인')).toBeInTheDocument();
  });

  it('행 카드는 목업대로 폭 988 · 높이 72 minHeight다', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('검수 대기 1건')).toBeInTheDocument());
    // 일괄 승인 칸의 조상 카드 — 실제 행 카드와 같은 규격.
    let card: HTMLElement | null = screen.getByTestId('review-bulk-target');
    while (card && !(card.getAttribute('style') ?? '').includes('988px')) card = card.parentElement;
    expect(card).not.toBeNull();
    expect(card).toHaveStyle({ minHeight: '72px' });
    // 칸 폭은 실제 행과 같은 값 (노드 364 · 신뢰도 120 · 출처 230).
    expect(screen.getByTestId('review-bulk-target').style.width).toBe('364px');
    expect(screen.getByTestId('review-bulk-confidence').style.width).toBe('120px');
    expect(screen.getByTestId('review-bulk-source').style.width).toBe('230px');
  });

  it('«일괄 승인» 단추는 눌러도 아무 일 없다 — 승인 요청이 나가지 않는다 (지시 425: 예시 비활성)', async () => {
    const fn = stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('검수 대기 1건')).toBeInTheDocument());
    const before = fn.mock.calls.length;
    fireEvent.click(screen.getByText('일괄 승인').closest('button') as HTMLElement);
    // 목업대로 무동작 — 새 요청이 없다 (기존 조회 요청분만).
    expect(fn.mock.calls.length).toBe(before);
    // 지시 425 (다): 예시 묶음 안 단추 — 비활성 + title «예시 화면의 단추입니다».
    expect(screen.getByTestId('review-bulk-actions').querySelector('button')?.hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('review-bulk-actions').querySelector('button')).toHaveAttribute('title', '예시 화면의 단추입니다');
  });
});

describe('지시 392 — 화면 06 보정', () => {
  it('목록 행의 신뢰도 배지는 최소 폭 86px이고 글자가 가운데 정렬이다', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [{ ...itemA, promotedTag: 'INFERRED' }], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getAllByText('INFERRED').length).toBeGreaterThanOrEqual(1));
    const pill = screen.getAllByText('INFERRED').find((el) => el.style.minWidth === '86px');
    expect(pill).toBeTruthy();
    expect(pill!.style.textAlign).toBe('center');
  });
});

describe('지시 405 — 화면 06 보정', () => {
  it('거부 확인을 취소하면 거부 요청이 없다', async () => {
    const fn = stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
    });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('거부')).toBeInTheDocument());
    fireEvent.click(screen.getByText('거부'));
    await new Promise((r) => setTimeout(r, 100));
    expect(confirmSpy).toHaveBeenCalledWith('이 항목을 거부할까요? 거부하면 그래프에 포함되지 않습니다.');
    expect(fn.mock.calls.filter((c) => String(c[0]).includes('/reject'))).toHaveLength(0);
    confirmSpy.mockRestore();
  });
  it('거부 확인을 하면 거부 요청이 있다', async () => {
    const fn = stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
      '/review/items/': { status: 200, body: {} },
    });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('거부')).toBeInTheDocument());
    fireEvent.click(screen.getByText('거부'));
    await waitFor(() => expect(fn.mock.calls.filter((c) => String(c[0]).includes('/reject')).length).toBeGreaterThanOrEqual(1));
    confirmSpy.mockRestore();
  });
  it('승인은 확인 창 없이 바로 요청한다', async () => {
    const fn = stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
      '/review/items/': { status: 200, body: { gid: itemA.targetGid, confidenceTag: 'EXTRACTED', confidence: 0.9 } },
    });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('승인')).toBeInTheDocument());
    fireEvent.click(screen.getByText('승인'));
    await waitFor(() => expect(fn.mock.calls.filter((c) => String(c[0]).includes('/approve')).length).toBeGreaterThanOrEqual(1));
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});

// 지시 425 — 사용성 보정 P4: 화면 06 반응 없는 단추 처리.
describe('지시 425 — 사용성 보정 (화면 06)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('«일괄 승인» 목 단추와 목 카드 묶음에 «예시» 표시가 붙는다', async () => {
    stubFetch({ '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } }, '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } } });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('검수 대기 1건')).toBeInTheDocument());
    const bulk = screen.getByTestId('review-bulk-actions').querySelector('button') as HTMLElement;
    expect(bulk).toHaveAttribute('disabled');
    expect(bulk).toHaveAttribute('aria-disabled', 'true');
    expect(bulk).toHaveAttribute('title', '예시 화면의 단추입니다');
    // «… 외 0건 (스크롤)» 머리글 줄에 «예시» 표시.
    expect(screen.getByText('… 외 0건 (스크롤)').parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });
});

// 지시 437 — 판정 중 비활성 · 성공 뒤 셸 갱신 이벤트.
describe('지시 437 — 판정 중 비활성 · 셸 갱신', () => {
  it('승인 응답이 올 때까지 그 행의 승인·거부 단추가 비활성이다', async () => {
    let resolveApprove: () => void;
    const approveGate = new Promise<void>((res) => { resolveApprove = res; });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/review/queue?')) {
        return new Response(JSON.stringify({ items: [itemA], count: 1 }), { status: 200 });
      }
      if (url.includes('/review/queue/stats')) {
        return new Response(JSON.stringify({ pending: 1, threshold: 5, overThreshold: false }), { status: 200 });
      }
      if (url.includes('/approve')) {
        await approveGate;
        return new Response(JSON.stringify({ gid: itemA.targetGid }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('승인')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: '승인' }));
    await new Promise((r) => setTimeout(r, 50));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '승인' })).toHaveAttribute('aria-disabled', 'true');
    });
    resolveApprove!();
  });

  it('승인 성공 뒤 knowledge:shell-refresh 이벤트가 나간다', async () => {
    const refreshListener = vi.fn();
    window.addEventListener('knowledge:shell-refresh', refreshListener);
    stubFetch({
      '/review/queue?': { status: 200, body: { items: [itemA], count: 1 } },
      '/review/queue/stats': { status: 200, body: { pending: 1, threshold: 5, overThreshold: false } },
      '/review/items/': { status: 200, body: { gid: itemA.targetGid } },
    });
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('승인')).toBeInTheDocument());

    fireEvent.click(screen.getByText('승인'));

    await waitFor(() => expect(refreshListener).toHaveBeenCalledTimes(1));
    window.removeEventListener('knowledge:shell-refresh', refreshListener);
  });

  it('거부 응답 전 거부 단추가 비활성이다', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    let resolveReject: () => void;
    const gate = new Promise<void>((res) => { resolveReject = res; });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/reject')) {
        await gate;
        return new Response(JSON.stringify({ gid: itemA.targetGid }), { status: 200 });
      }
      if (url.includes('/review/queue?')) {
        return new Response(JSON.stringify({ items: [itemA], count: 1 }), { status: 200 });
      }
      if (url.includes('/review/queue/stats')) {
        return new Response(JSON.stringify({ pending: 1, threshold: 5, overThreshold: false }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }));
    render(<ReviewQueuePage />);
    await waitFor(() => expect(screen.getByText('거부')).toBeInTheDocument());

    const rejectBtn = screen.getByRole('button', { name: '거부' });
    fireEvent.click(rejectBtn);

    // 거부 버튼 클릭 — Astryx 버튼이 자체 로딩을 켠다 (aria-disabled).
    await waitFor(() => {
      expect(rejectBtn).toHaveAttribute('aria-disabled', 'true');
    });
    resolveReject!();
    confirmSpy.mockRestore();
  });
});
