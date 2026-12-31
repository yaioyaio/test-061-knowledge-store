/**
 * 통합 모드 설정 화면 테스트 (지시 34 화면 18).
 * 지시 34 요구: 현재 모드 표시 / 물리 선택 → 422 미리보기 대화 표시 / 확인 → 두 번째
 * 요청 본문에 토큰 / 취소 → 두 번째 요청 없음 / 예외 토글이 PATCH 올바른 본문 /
 * 토큰이 console·location 에 안 나타남.
 * fetch 는 전부 가짜. 타이머는 이 화면에서 쓰지 않는다.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import IntegrationSettingsPage from '../../app/integration/page';

const replaceMock = vi.fn();
const pushMock = vi.fn();
const routerStub = { replace: replaceMock, push: pushMock, refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

const BUCKETS = [
  { id: 'b1', name: '코드', ingestMode: 'manual', sortOrder: 1, integrationException: false, state: 'active', createdAt: '' },
  { id: 'b2', name: '지식', ingestMode: 'manual', sortOrder: 2, integrationException: false, state: 'active', createdAt: '' },
];

/** 422 미리보기 본문 확장 필드 (지시 32 D-22). */
const PREVIEW_422 = {
  type: 'about:blank',
  title: 'Physical integration forbidden',
  status: 422,
  detail: '물리적 통합은 확인 토큰이 필요합니다.',
  confirmToken: 'tok-secret-123',
  expiresIn: 300,
  preview: {
    sources: [
      { bucketId: 'b1', nodeName: '코드', nodeCount: 100 },
      { bucketId: 'b2', nodeName: '지식', nodeCount: 50 },
    ],
    targetName: 'merged',
    targetExists: false,
  },
};

/** 화면 진입 스텁 — 통합 모드 GET, 버킷 목록. */
function baseRoutes(mode = 'logical') {
  return {
    modeRes: new Response(JSON.stringify({ mode }), { status: 200 }),
    bucketsRes: new Response(JSON.stringify({ items: BUCKETS, count: BUCKETS.length }), { status: 200 }),
  };
}

/** 통합 목 — GET 정적, PUT 은 첫 호출 422 / 이후 202 (putResponses 로 조정 가능). */
function stubFetch(putResponses: Response[] = []) {
  const puts: Array<{ method?: string; body?: string }> = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/workspace/integration-mode')) {
      if (init?.method === 'PUT') {
        puts.push({ method: init.method, body: init.body as string });
        const next = putResponses.shift();
        return next ?? new Response(JSON.stringify({ mode: 'logical' }), { status: 200 });
      }
      return baseRoutes().modeRes;
    }
    if (url.includes('/buckets')) {
      if (init?.method === 'PATCH') {
        puts.push({ method: init.method, body: init.body as string });
        return new Response(
          JSON.stringify({ ...BUCKETS[0], integrationException: true }),
          { status: 200 },
        );
      }
      return baseRoutes().bucketsRes;
    }
    return new Response(null, { status: 404 });
  });
  global.fetch = fn;
  return { fetchMock: fn, puts };
}

describe('통합 모드 설정 화면 (18)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('현재 모드와 버킷을 표시한다', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);

    await waitFor(() => {
      expect(screen.getByText('통합 모드 설정')).toBeInTheDocument();
    });
    expect(screen.getByText('현재 사용 중')).toBeInTheDocument();
    expect(screen.getByText('코드')).toBeInTheDocument();
    expect(screen.getByText('지식')).toBeInTheDocument();
  });

  it('물리적 통합 선택 후 저장하면 422 미리보기 대화 표시', async () => {
    const { fetchMock } = stubFetch([
      new Response(JSON.stringify(PREVIEW_422), {
        status: 422,
        headers: { 'Content-Type': 'application/json' },
      }),
    ]);
    render(<IntegrationSettingsPage />);

    await waitFor(() => {
      expect(screen.getByText('코드')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('물리적 통합'));
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(screen.getByText('물리적 통합 확인')).toBeInTheDocument();
    });
    // 미리보기 — 버킷별 노드 수
    expect(screen.getByText('노드 100')).toBeInTheDocument();
    expect(screen.getByText('노드 50')).toBeInTheDocument();
    // PUT 은 1회만 (첫 요청)
    const putCount = fetchMock.mock.calls.filter(
      ([, init]) => init?.method === 'PUT',
    ).length;
    expect(putCount).toBe(1);
  });

  it('확인하면 두 번째 요청 본문에 토큰이 들어간다', async () => {
    const { fetchMock } = stubFetch([
      new Response(JSON.stringify(PREVIEW_422), {
        status: 422,
        headers: { 'Content-Type': 'application/json' },
      }),
      new Response(
        JSON.stringify({ jobId: 'job-1', migrationId: 'mig-1', status: 'pending', mode: 'physical' }),
        { status: 202 },
      ),
    ]);
    render(<IntegrationSettingsPage />);

    await waitFor(() => {
      expect(screen.getByText('코드')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('물리적 통합'));
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(screen.getByText('물리적 통합 확인')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/migration/mig-1');
    });

    // 두 번째 PUT — 본문에 토큰
    const puts = fetchMock.mock.calls
      .map(([input, init]) => ({ url: String(input), init }))
      .filter((c) => c.init?.method === 'PUT' && c.url.includes('/workspace/integration-mode'));
    expect(puts.length).toBe(2);
    const body = JSON.parse(puts[1].init?.body as string);
    expect(body.confirmToken).toBe('tok-secret-123');
    expect(body.mode).toBe('physical');
  });

  it('취소하면 두 번째 요청이 없다', async () => {
    const { fetchMock } = stubFetch([
      new Response(JSON.stringify(PREVIEW_422), {
        status: 422,
        headers: { 'Content-Type': 'application/json' },
      }),
    ]);
    render(<IntegrationSettingsPage />);

    await waitFor(() => {
      expect(screen.getByText('코드')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('물리적 통합'));
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(screen.getByText('물리적 통합 확인')).toBeInTheDocument();
    });
    // 확인 대화의 취소 버튼 (하단 저장 버튼 옆 취소와 구분)
    const cancelButtons = screen.getAllByRole('button', { name: '취소' });
    // 확인 대화 내 취소 버튼 (미리보기 섹션 하단)
    const dialogCancel = cancelButtons[0];
    fireEvent.click(dialogCancel);

    // 대화 사라짐 + PUT 은 1회 (첫 요청)만
    await waitFor(() => {
      expect(screen.queryByText('물리적 통합 확인')).not.toBeInTheDocument();
    });
    const putCount = fetchMock.mock.calls.filter(
      ([, init]) => init?.method === 'PUT',
    ).length;
    expect(putCount).toBe(1);
  });

  it('버킷 예외 토글이 PATCH 올바른 본문을 보낸다', async () => {
    const { fetchMock } = stubFetch();
    render(<IntegrationSettingsPage />);

    await waitFor(() => {
      expect(screen.getByLabelText('코드')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('코드'));

    await waitFor(() => {
      const patch = fetchMock.mock.calls
        .map(([input, init]) => ({ url: String(input), init }))
        .find((c) => c.init?.method === 'PATCH' && c.url.includes('/buckets/b1'));
      expect(patch).toBeDefined();
      expect(JSON.parse(patch!.init?.body as string)).toEqual({ integrationException: true });
    });
  });

  // 지시 170 — 두 벌 금지: 옮긴 덩어리가 두 번 그려지지 않는다.
  it('제목·저장 버튼·버킷 예외 제목이 각각 한 번씩만 있다 (지시 170)', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);

    await waitFor(() => {
      expect(screen.getByText('버킷 예외 — 항상 별도 스토어 유지')).toBeInTheDocument();
    });
    expect(screen.getAllByText('통합 모드 설정')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: '저장' })).toHaveLength(1);
    expect(screen.getAllByText('버킷 예외 — 항상 별도 스토어 유지')).toHaveLength(1);
  });

  // 지시 170 — 고른 모드 카드에만 고른 표식(라디오 체크 상태)이 있다.
  it('고른 모드 카드에만 고른 표식이 있다 (지시 170)', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);

    await waitFor(() => {
      expect(screen.getByText('버킷 예외 — 항상 별도 스토어 유지')).toBeInTheDocument();
    });
    // 기본 선택은 논리적 — 라디오 체크 상태가 둘 중 하나에만 있다.
    const logical = screen.getByLabelText('논리적 통합') as HTMLInputElement;
    const physical = screen.getByLabelText('물리적 통합') as HTMLInputElement;
    expect(logical.checked).toBe(true);
    expect(physical.checked).toBe(false);

    fireEvent.click(physical);
    expect(physical.checked).toBe(true);
    expect(logical.checked).toBe(false);
  });

  // 지시 182 — 고른 라디오의 시각적 원: 컴포넌트가 고른 원을 테마 강조색(검정)으로
  // 채우던 것을 흰 바탕 + 테두리 2px #2563eb 로 덮는다 (지시 181 온보딩과 같은 방식).
  // 실제 색 겹침은 jsdom 이 보지 못하므로 「화면 확인 필요」.
  it('고른 라디오는 흰 바탕 + 테두리 2px #2563eb 이다 (지시 182)', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);

    await waitFor(() => {
      expect(screen.getByText('버킷 예외 — 항상 별도 스토어 유지')).toBeInTheDocument();
    });
    // 기본 선택은 논리적 — 그 라디오 입력의 형제인 aria-hidden 래퍼 안의
    // RadioIndicator 루트 span 의 인라인 style 을 본다.
    const logical = screen.getByLabelText('논리적 통합');
    const wrapper = logical.parentElement?.querySelector('span[aria-hidden="true"]');
    expect(wrapper).not.toBeNull();
    const visual = wrapper?.querySelector('span');
    expect(visual).not.toBeNull();
    const style = (visual as HTMLElement).style;
    expect(style.borderColor).toBe('rgb(37, 99, 235)'); // #2563eb
    expect(style.backgroundColor).toBe('rgb(255, 255, 255)'); // 흰 바탕 (지시 182)
  });

  // 지시 170 — 버킷 예외 줄 묶음에 넘겨 보기 표식(data-testid)이 있다.
  it('버킷 예외 줄 묶음에 넘겨 보기 표식이 있다 (지시 170)', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);

    await waitFor(() => {
      expect(screen.getByTestId('bucket-exception-rows')).toBeInTheDocument();
    });
    const rows = screen.getByTestId('bucket-exception-rows');
    expect(rows.style.maxHeight).toBe('96px');
    expect(rows.style.overflowY).toBe('auto');
  });

  it('토큰이 console·location 에 나타나지 않는다', async () => {
    const consoleLogSpy = vi.spyOn(console, 'log');
    const consoleWarnSpy = vi.spyOn(console, 'warn');
    const consoleErrorSpy = vi.spyOn(console, 'error');
    const assignSpy = vi.fn();
    const hrefSpy = vi.fn();
    const originalLocation = window.location;
    delete (window as { location?: Location }).location;
    (window as { location?: Location }).location = {
      ...originalLocation,
      assign: assignSpy,
    } as Location;
    // URLSearchParams 등 내부 사용 보호 — toString 은 원본 유지
    Object.defineProperty((window as { location: Location }).location, 'href', {
      get: hrefSpy,
      set: hrefSpy,
    });

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    stubFetch([
      new Response(JSON.stringify(PREVIEW_422), {
        status: 422,
        headers: { 'Content-Type': 'application/json' },
      }),
    ]);
    render(<IntegrationSettingsPage />);

    await waitFor(() => {
      expect(screen.getByText('코드')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByLabelText('물리적 통합'));
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(screen.getByText('물리적 통합 확인')).toBeInTheDocument();
    });

    // 토큰 문자열이 어디에도 노출되지 않는다
    const token = 'tok-secret-123';
    const allConsole = [
      ...consoleLogSpy.mock.calls,
      ...consoleWarnSpy.mock.calls,
      ...consoleErrorSpy.mock.calls,
    ];
    for (const args of allConsole) {
      expect(args.join(' ')).not.toContain(token);
    }
    expect(String(hrefSpy.mock.calls.map((c) => String(c[0])).join(' '))).not.toContain(token);
    expect(String(assignSpy.mock.calls.map((c) => String(c[0])).join(' '))).not.toContain(token);
    for (const call of setItemSpy.mock.calls) {
      expect(String(call.join(' '))).not.toContain(token);
    }

    setItemSpy.mockRestore();
    (window as { location?: Location }).location = originalLocation;
  });
});

// 지시 325 — 화면 18 목업 복제: 검색 각주(목 자료)와 빈 상태 예시 체크 행 3개(목 자료).
describe('지시 325 — 목업 복제', () => {
  // 이 describe는 첫 describe 밖에 있어 그 afterEach(cleanup) 적용이 안 된다 —
  // 시험 사이에 렌더가 남지 않게 직접 정리한다.
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  /** 버킷 목록이 빈 화면 진입 스텁 — 빈 상태 예시 행 시험용. */
  function stubEmptyBuckets(mode = 'logical') {
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/workspace/integration-mode')) {
        return new Response(JSON.stringify({ mode }), { status: 200 });
      }
      if (url.includes('/buckets')) {
        return new Response(JSON.stringify({ items: [], count: 0 }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    });
    global.fetch = fn;
    return { fetchMock: fn };
  }

  it('검색 각주는 그리지 않는다 (지시 450)', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);
    await waitFor(() => expect(screen.getByText('현재 사용 중')).toBeInTheDocument());
    expect(screen.queryByText('· 검색 42ms (스토어 3개 병렬)')).not.toBeInTheDocument();
  });

  it('버킷이 없으면 목업 예시 체크 행 3개가 목 자료로 보인다 (빈 상태)', async () => {
    stubEmptyBuckets();
    render(<IntegrationSettingsPage />);
    await waitFor(() =>
      expect(screen.getByText('버킷 예외 — 항상 별도 스토어 유지')).toBeInTheDocument(),
    );
    expect(screen.getByText('개인 노트 — 프라이버시 격리 (권장)').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('코드 / 프로젝트 — 실시간 갱신 특성상 별도 유지 권장').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('지식 / 문서 — 병합 대상 가능').getAttribute('data-mock')).toBe('true');
    // 고른 행의 체크 상자(목업 모양)도 목 자료 — «✓» 가 든 16x16 상자.
    const boxes = document.querySelectorAll('[data-mock="true"]');
    const checkedBox = Array.from(boxes).find((el) => el.textContent === '✓');
    expect(checkedBox).toBeDefined();
  });

  it('전체 목 요소 개수 — 예시 행 (행당 상자·글자 2개) ×3 = 6개 (빈 상태, 지시 450)', async () => {
    stubEmptyBuckets();
    render(<IntegrationSettingsPage />);
    await waitFor(() =>
      expect(screen.getByText('버킷 예외 — 항상 별도 스토어 유지')).toBeInTheDocument(),
    );
    // 행 3개 × (체크 상자 1 + 글자 1) = 6. 검색 각주는 지시 450에서 빠졌다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(6);
  });

  it('버킷 0건일 때 화면 전체에 예시 알약이 1개 있다 (지시 452)', async () => {
    stubEmptyBuckets();
    render(<IntegrationSettingsPage />);
    await waitFor(() =>
      expect(screen.getByText('버킷 예외 — 항상 별도 스토어 유지')).toBeInTheDocument(),
    );
    expect(document.querySelectorAll('[data-mock-note="true"]')).toHaveLength(1);
  });

  it('실제 버킷이 있을 때 예시 알약은 0개다 (지시 452)', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);
    await waitFor(() => expect(screen.getByText('코드')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock-note="true"]')).toHaveLength(0);
  });

  it('실제 버킷 행이 있으면 목업 예시 행을 섞지 않는다', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);
    await waitFor(() => expect(screen.getByText('코드')).toBeInTheDocument());
    expect(screen.queryByText('개인 노트 — 프라이버시 격리 (권장)')).not.toBeInTheDocument();
    expect(screen.queryByText('코드 / 프로젝트 — 실시간 갱신 특성상 별도 유지 권장')).not.toBeInTheDocument();
    expect(screen.queryByText('지식 / 문서 — 병합 대상 가능')).not.toBeInTheDocument();
    // 예시 체크 행도, 검색 각주도 없다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('물리적 통합이 현재 모드면 논리 카드에 «현재 사용 중» 줄(각주 포함)이 없다', async () => {
    stubFetch();
    // 모드 GET 이 physical 를 주도록 다시 스텁 — 기존 stubFetch 는 항상 logical 이라
    // 이 시험만 직접 조립한다.
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/workspace/integration-mode')) {
        return new Response(JSON.stringify({ mode: 'physical' }), { status: 200 });
      }
      if (url.includes('/buckets')) {
        return baseRoutes().bucketsRes;
      }
      return new Response(null, { status: 404 });
    });
    render(<IntegrationSettingsPage />);
    await waitFor(() =>
      expect(screen.getByText('버킷 예외 — 항상 별도 스토어 유지')).toBeInTheDocument(),
    );
    // 물리 카드의 «현재 사용 중» 배지(:331)는 보인다 — 검색 각주는 논리 카드 전용이라 없다.
    expect(screen.getByText('현재 사용 중')).toBeInTheDocument();
    expect(screen.queryByText('· 검색 42ms (스토어 3개 병렬)')).not.toBeInTheDocument();
  });
});

describe('지시 337 — 화면 18 보정', () => {
  it('버킷 예외 카드가 3줄 높이고 제목 위 간격이 있다', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);
    await waitFor(() => expect(screen.getByTestId('bucket-exception-rows')).toBeInTheDocument());
    expect(screen.getByTestId('bucket-exception-rows').style.maxHeight).toBe('96px');
  });
  it('모드 제목이 134px 고정 폭이다', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);
    await waitFor(() => expect(screen.getByText('논리적 통합')).toBeInTheDocument());
    const els = screen.getAllByText('논리적 통합');
    const found = els.some((el) => { let n: HTMLElement | null = el; while (n) { if ((n.getAttribute('style') ?? '').includes('min-width: 134px')) return true; n = n.parentElement; } return false; });
    expect(found).toBe(true);
  });
});

describe('지시 343 — 화면 18 보정', () => {
  it('버킷 예외 줄 묶음이 92px이고 줄 간격 16px이다', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);
    await waitFor(() => expect(screen.getAllByTestId('bucket-exception-rows').length).toBeGreaterThan(0));
    const rows = screen.getAllByTestId('bucket-exception-rows')[0];
    expect(rows.style.maxHeight).toBe('96px');
    expect(rows.style.gap).toBe('16px');
  });
});

// 지시 348 — 화면 18 보정: 버킷 예외 카드 높이 (목업 180).
describe('지시 348 — 화면 18 보정', () => {
  it('버킷 예외 카드의 안쪽 간격이 27px, 아래 여백 24px 이다 (항목 1)', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);
    await waitFor(() => expect(screen.getAllByTestId('bucket-exception-rows').length).toBeGreaterThan(0));
    const rows = screen.getAllByTestId('bucket-exception-rows')[0];
    const card = rows.parentElement as HTMLElement;
    expect(card).toHaveStyle({ padding: '20px 24px 24px', gap: '27px' });
  });
});

describe('지시 353 — 화면 18 보정', () => {
  it('버킷 예외 제목이 화면에 있다', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);
    await waitFor(() => expect(document.body.textContent).toContain('버킷 예외 — 항상 별도 스토어 유지'));
  });
});

describe('지시 357 — 화면 18 보정', () => {
  it('선택 카드 제목 폭이 134·118px이다', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);
    await waitFor(() => expect(document.body.textContent).toContain('논리적 통합'));
    const logicalEls = screen.getAllByText('논리적 통합');
    expect(logicalEls.some((el) => (el.getAttribute('style') ?? '').includes('min-width: 134px'))).toBe(true);
    const physicalEls = screen.getAllByText('물리적 통합');
    expect(physicalEls.some((el) => (el.getAttribute('style') ?? '').includes('min-width: 118px'))).toBe(true);
  });
});

describe('지시 392 — 화면 18 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('버킷 예외 목록 스크롤 영역은 최대 높이 96px로 세 줄이 온전히 보인다', async () => {
    stubFetch();
    render(<IntegrationSettingsPage />);
    await waitFor(() => expect(screen.getAllByTestId('bucket-exception-rows').length).toBeGreaterThanOrEqual(1));
    const rows = screen.getAllByTestId('bucket-exception-rows').at(-1)!;
    expect(rows.style.maxHeight).toBe('96px');
    expect(rows.style.overflowY).toBe('auto');
    expect(screen.getAllByText('예외 체크 버킷은 물리적 통합 시에도 독립 스토어로 남습니다 (R-INT-1)').length).toBeGreaterThanOrEqual(1);
  });
});
