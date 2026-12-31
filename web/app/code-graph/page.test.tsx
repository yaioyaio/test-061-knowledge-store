/**
 * 코드 그래프 뷰 화면 테스트 (지시 36 B, 화면 28).
 * 요건: 심볼 헤더, 탭(호출자/피호출/영향 범위), 탭별 본문,
 * API 없는 탭(경로·테스트·계약) 비활성, 심볼 미지정 안내.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import CodeGraphPage from './page';
import { SCREEN28_MOCK_HEADER, SCREEN28_MOCK_PATH_SUMMARY } from '@/src/lib/mock/screen-28';

// useSearchParams 스텁 — 테스트별로 gid 를 바꾼다.
const searchParamsStub: { gid: string | null } = { gid: 'sym-1' };
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => ({
    get: (key: string) => (key === 'gid' ? searchParamsStub.gid : null),
  }),
}));

const callsResponse = {
  gid: 'sym-1',
  callers: [
    { gid: 'sym-a', label: 'handleRequest', type: 'Function', confidenceTag: 'EXTRACTED' },
    { gid: 'sym-b', label: 'main', type: 'Function' },
  ],
  callees: [{ gid: 'sym-c', label: 'parseBody', type: 'Function', confidenceTag: 'INFERRED' }],
  count: 3,
  meta: { note: 'stub' },
};

const impactResponse = {
  gid: 'sym-1',
  impacted: [
    { gid: 'sym-a', label: 'handleRequest', depth: 1, viaCaller: true },
    { gid: 'sym-d', label: 'runServer', depth: 2, viaCaller: true },
  ],
  count: 2,
  depth: 2,
  meta: { note: 'stub' },
};

/** 응답을 조립해 돌려주는 fetch 스텁. 호출을 기록한다. */
function stubFetch(responses: Array<{ match: (url: string) => boolean; response: Response }>) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    for (const r of responses) {
      if (r.match(url)) return r.response;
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

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  searchParamsStub.gid = 'sym-1';
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('코드 그래프 뷰 화면', () => {
  it('심볼 헤더와 호출자·피호출·영향 범위 탭을 표시한다', async () => {
    stubFetch([
      {
        match: (u) => u.includes('/code/symbols/sym-1/calls'),
        response: json(200, callsResponse),
      },
      {
        match: (u) => u.includes('/code/symbols/sym-1/impact'),
        response: json(200, impactResponse),
      },
    ]);

    render(<CodeGraphPage />);

    // 심볼 헤더 (목업) — 소스 보기는 API 없음이라 비활성.
    await waitFor(() => {
      expect(screen.getByText('sym-1')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: '소스 보기' })).toHaveAttribute('aria-disabled', 'true');
    // 탭 라벨에 건수 표시 — 지시 331 3: 글자 꼴은 목업대로 «호출자 (2)» 형식.
    expect(screen.getByRole('tab', { name: /호출자 \(2\)/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /피호출 \(1\)/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /영향 범위 \(2\)/ })).toBeInTheDocument();
    // 기본 탭(호출자) 본문.
    expect(screen.getByText('handleRequest')).toBeInTheDocument();
  });

  it('피호출 탭을 선택하면 피호출 목록으로 전환된다', async () => {
    stubFetch([
      {
        match: (u) => u.includes('/code/symbols/sym-1/calls'),
        response: json(200, callsResponse),
      },
      {
        match: (u) => u.includes('/code/symbols/sym-1/impact'),
        response: json(200, impactResponse),
      },
    ]);

    const user = userEvent.setup();
    render(<CodeGraphPage />);

    await waitFor(() => {
      expect(screen.getByText('handleRequest')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('tab', { name: /피호출 \(1\)/ }));

    await waitFor(() => {
      expect(screen.getByText('피호출 — 이 심볼이 부르는 곳')).toBeInTheDocument();
    });
    expect(screen.getByText('parseBody')).toBeInTheDocument();
    // 호출자 목록은 이제 표시되지 않는다.
    expect(screen.queryByText('handleRequest')).not.toBeInTheDocument();
  });

  it('경로·테스트·계약 탭은 비활성이다 (API 없음)', async () => {
    stubFetch([
      {
        match: (u) => u.includes('/code/symbols/sym-1/calls'),
        response: json(200, callsResponse),
      },
      {
        match: (u) => u.includes('/code/symbols/sym-1/impact'),
        response: json(200, impactResponse),
      },
    ]);

    render(<CodeGraphPage />);

    await waitFor(() => {
      expect(screen.getByText('sym-1')).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: /^경로/ })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('tab', { name: /^테스트/ })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('tab', { name: /^계약/ })).toHaveAttribute('aria-disabled', 'true');
  });

  it('심볼이 지정되지 않으면 안내 카드가 보인다 (지시 410에서 반전)', async () => {
    const { calls } = stubFetch([]);
    searchParamsStub.gid = null;

    render(<CodeGraphPage />);

    // 지시 410: 목업 화면 전체 대신 안내 카드 하나 — «볼 심볼이…» 글자가 보인다.
    await waitFor(() => {
      expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument();
    });
    expect(screen.getByText('노드 상세 화면의 코드 그래프 단추로 들어오거나, 통합 검색에서 심볼을 찾아 여세요.')).toBeInTheDocument();
    // «통합 검색으로» 링크 — /search 로 간다.
    const link = screen.getByRole('link', { name: '통합 검색으로' });
    expect(link).toHaveAttribute('href', '/search');
    // 심볼 없이는 코드 API를 호출하지 않는다.
    expect(calls).toHaveLength(0);
  });
});

describe('지시 187 AG — 빈 상태 카드 (지시 410에서 반전)', () => {
  it('심볼이 없으면 «볼 심볼이…» 안내 카드가 보인다', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 지시 410: 목업 머리 카드 대신 안내 카드가 보인다.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    const card = screen.getByText('볼 심볼이 지정되지 않았습니다.').closest('div[style]');
    expect(card).toBeTruthy();
  });
});

describe('지시 188 AI — 빈 상태 바탕', () => {
  it('빈 상태 바깥 묶음에 바탕 #eef1f5가 있다 (지시 410에서 반전)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 대기 대상을 지시 410의 새 동작(안내 카드)으로 교체 — 바탕 확인은 그대로.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    const outer = document.querySelector('.astryx-stack');
    expect(outer?.getAttribute('style')?.includes('background: rgb(238, 241, 245)')).toBe(true);
  });
});

describe('지시 298 — 목업 복제', () => {
  // Response 본문은 한 번만 읽힌다 — 테스트마다 새로 만든다.
  const bothResponses = () => [
    { match: (u: string) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
    { match: (u: string) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
  ];

  it('헤더의 목업 메타줄·신뢰도 알약·«· 크로스레포 계약 1»이 없다 (지시 413 — 지시 298 목업 복제 대체)', async () => {
    stubFetch(bothResponses());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    // 지시 413: 파일 위치·인덱스·갱신 시각(메타줄)·«EXTRACTED» 알약·«· 크로스레포
    // 계약 1»은 주는 API 가 없는 가짜 고정 글이라 제거됨. «호출자 N · 피호출 M»만 유지.
    expect(screen.queryByText('src/store/rule.ts:44 · Gortex 실시간 인덱스 · 갱신 2026-12-25 14:02:11')).toBeNull();
    expect(screen.getByText('호출자 2 · 피호출 1')).toBeInTheDocument();
    // 헤더의 «EXTRACTED»는 호출자 행 배지(sym-a의 confidenceTag) 하나뿐 — 헤더 알약 제거.
    expect(screen.getAllByText('EXTRACTED').length).toBe(1);
    expect(screen.queryByText('· 크로스레포 계약 1')).toBeNull();
    // 개수 확인 (지시 413) — 남은 목 요소는 경로 뷰 3개(제목 + 그래프 + 요약)뿐:
    // 헤더 0 + 탭 목 건수 0(라벨은 TAB_LABELS 만) + 주석 0(CALL_CHAIN 제거,
    // RESOLVE_NOTE는 설명 글) + 영향 범위 카드 0(통계 둘째·계약·Previews 제거)
    // + 경로 뷰 3 = 3개. «영향 분석»은 (나)라 제외.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(3);
  });

  it('(나) «영향 분석» 단추는 눌러도 호출이 없고 영향 범위 탭으로 간다', async () => {
    const { fn } = stubFetch(bothResponses());
    const user = userEvent.setup();
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    const before = fn.mock.calls.length;
    await user.click(screen.getByRole('button', { name: '영향 분석' }));
    expect(fn.mock.calls.length).toBe(before);
    // 지시 331 4: «영향 범위 (Blast Radius)…» 제목은 호출자 탭의 오른쪽 카드에도
    // 있어서, 영향 범위 탭에만 있는 깊이 배지(«깊이 1»)로 전환을 확인한다.
    await waitFor(() => expect(screen.getByText('깊이 1')).toBeInTheDocument());
  });

  it('호출자 목록 아래 «호출 체인…»은 없고 «각 엣지의 해소 방식…»만 있다 (지시 413 — CALL_CHAIN 주석 제거)', async () => {
    stubFetch(bothResponses());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('handleRequest')).toBeInTheDocument());
    // 지시 413: «호출 체인: …»는 예시 심볼 이름으로 이어 붙인 가짜 체인이라 제거.
    expect(screen.queryByText('호출 체인: IngestPipeline.ingest() → StoreManager.validate() → RelateStoreRule')).toBeNull();
    // «각 엣지의 해소 방식…»은 해소 방식을 설명하는 설명 글(지시 413 (D))이라 유지.
    expect(screen.getByText('각 엣지의 해소 방식(tree-sitter / LSP / 계약 매칭)은 소스 보기에서 확인')).toBeInTheDocument();
    // 실제 목록이 있는 상태 — 예시 행은 없다 (규칙 6).
    expect(screen.queryByText('StoreManager.validate()')).not.toBeInTheDocument();
  });

  it('호출자가 없으면 «호출자가 없습니다.»가 보이고 예시 행이 없다 (지시 410에서 반전)', async () => {
    stubFetch([
      {
        match: (u) => u.includes('/code/symbols/sym-1/calls'),
        response: json(200, { gid: 'sym-1', callers: [], callees: [], count: 0, meta: { note: 'stub' } }),
      },
      ...bothResponses().slice(1),
    ]);
    render(<CodeGraphPage />);
    // 지시 410: 예시 행 3개를 그리지 않고 «호출자가 없습니다.» 만 보인다.
    await waitFor(() => expect(screen.getByText('호출자가 없습니다.')).toBeInTheDocument());
    expect(screen.queryByText('StoreManager.validate()')).toBeNull();
    expect(screen.queryByText('MigrationRunner.run()')).toBeNull();
    // 개수 확인 (지시 413) — 남은 목 요소는 경로 뷰 3개뿐 = 3개.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(3);
  });

  it('영향 범위 탭에 통계 카드 1개(실제 값)만 있고 «영향받는 테스트»·계약 줄·«변경 Previews»가 없다 (지시 413)', async () => {
    stubFetch(bothResponses());
    const user = userEvent.setup();
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('handleRequest')).toBeInTheDocument());
    await user.click(screen.getByRole('tab', { name: /영향 범위 \(2\)/ }));
    await waitFor(() => expect(screen.getByText('깨지는 호출자')).toBeInTheDocument());
    // 통계 첫째는 실제 값 — 응답 count 2.
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('매개변수 타입 변경 기준')).toBeInTheDocument();
    // 지시 413: 둘째 «영향받는 테스트»·크로스레포 계약 상자·«변경 Previews» 제거.
    expect(screen.queryByText('영향받는 테스트')).toBeNull();
    expect(screen.queryByText('크로스레포 계약: HTTP GET /api/stores/{id}')).toBeNull();
    expect(screen.queryByText('변경 Previews (디스크 미변경)')).toBeNull();
    expect(screen.queryByText('· admin-console의 계약 소비자 1곳 — 배포 순서 조율 필요')).toBeNull();
    // 개수 확인 (지시 413) — 남은 목 요소는 경로 뷰 3개뿐 = 3개.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(3);
  });

  it('하단 «경로 뷰» 카드는 항상 보이고 원 4개·선 3개 목업 그래프를 가진다', async () => {
    stubFetch(bothResponses());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    // 기본 탭(호출자)에서도 보인다 — 목업은 탭과 별개 하단 카드.
    expect(screen.getByText('경로 뷰 — 두 심볼 사이 연결 (예: 프론트엔드 fetch → 핸들러)')).toBeInTheDocument();
    expect(screen.getByText('경로 요약: 4홉 · 전체 신뢰도 = 가장 약한 홉 (INFERRED 0.85)')).toBeInTheDocument();
    const svg = document.querySelector('svg[data-mock="true"]');
    expect(svg).toBeTruthy();
    expect(svg?.querySelectorAll('circle')).toHaveLength(4);
    expect(svg?.querySelectorAll('line')).toHaveLength(3);
    // 목업 좌표(카드 x·y 20,566을 뺀 값) 그대로 — 첫 원 cx=100, fill #2563eb.
    const first = svg?.querySelector('circle');
    expect(first?.getAttribute('cx')).toBe('100');
    expect(first?.getAttribute('fill')).toBe('#2563eb');
  });
});

describe('지시 331 — 화면 28 배치 보정', () => {
  // Response 본문은 한 번만 읽힌다 — 테스트마다 새로 만든다.
  const bothResponses = () => [
    { match: (u: string) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
    { match: (u: string) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
  ];

  it('① gid 없으면 안내 카드만 보인다 (지시 410에서 반전 — 서버 요청 0번)', async () => {
    const { calls } = stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 지시 410: 목업 화면 전체 대신 안내 카드 하나.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    // 탭 여섯·호출자 예시 행·영향 범위 카드·경로 뷰를 그리지 않는다.
    expect(screen.queryByRole('button', { name: '호출자 (3)' })).toBeNull();
    expect(screen.queryByText('StoreManager.validate()')).toBeNull();
    expect(screen.queryByText('깨지는 호출자')).toBeNull();
    expect(screen.queryByText('경로 뷰 — 두 심볼 사이 연결 (예: 프론트엔드 fetch → 핸들러)')).toBeNull();
    // 서버 요청 0번 — 안내 카드도 어떤 API도 호출하지 않는다.
    expect(calls).toHaveLength(0);
    // 목 요소가 하나도 없다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('② gid 있으면 머리에 실제 값(gid 마지막 마디)이 들어가고 호출자·영향 범위 두 카드가 함께 있다', async () => {
    stubFetch(bothResponses());
    render(<CodeGraphPage />);
    // 머리 실제 값 — 라벨 API가 없어 gid «sym-1»의 마지막 마디가 제목 자리.
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    expect(screen.getByText('호출자 2 · 피호출 1')).toBeInTheDocument();
    // 두 카드 나란히 — 호출자 탭(처음 상태)에서Both 보인다.
    expect(screen.getByText('호출자 — 이 심볼을 사용하는 곳')).toBeInTheDocument();
    expect(screen.getByText('영향 범위 (Blast Radius) — 시그니처 변경 시')).toBeInTheDocument();
    // 실제 호출자 행은 실제 자료라 예시 행과 섞이지 않는다 (규칙 6).
    expect(screen.getByText('handleRequest')).toBeInTheDocument();
    expect(screen.queryByText('StoreManager.validate()')).not.toBeInTheDocument();
  });

  it('③ 호출자 0건이면 «호출자가 없습니다.»가 보이고 예시 행이 없다 (지시 410에서 반전)', async () => {
    stubFetch([
      {
        match: (u) => u.includes('/code/symbols/sym-1/calls'),
        response: json(200, { gid: 'sym-1', callers: [], callees: [], count: 0, meta: { note: 'stub' } }),
      },
      ...bothResponses().slice(1),
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('호출자가 없습니다.')).toBeInTheDocument());
    // 지시 410: 예시 행 3개를 그리지 않는다.
    expect(screen.queryByText('StoreManager.validate()')).toBeNull();
  });
});

// 지시 349 — 화면 28 보정: 경로 뷰 그림 원 크기, 요약 줄바꿈 해제, 머리 카드
// 높이, 호출자 행·계약 상자 여백.
describe('지시 349 — 화면 28 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const bothResponses349 = () => [
    { match: (u: string) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
    { match: (u: string) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
  ];

  it('경로 뷰 그림은 원 크기 — viewBox «24 52 716 92», svg 716×92 (항목 1)', async () => {
    stubFetch(bothResponses349());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByTestId('path-view-card')).toBeInTheDocument());
    const svg = screen.getByRole('img', { name: '경로 뷰 그래프 (목 자료)' });
    expect(svg.getAttribute('viewBox')).toBe('24 52 716 92');
    expect(svg).toHaveStyle({ width: '716px', height: '92px', flex: '0 0 716px' });
  });

  it('경로 요약 묶음은 남은 폭을 쓰고 줄은 줄바꿈 없다 (항목 2)', async () => {
    stubFetch(bothResponses349());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByTestId('path-view-card')).toBeInTheDocument());
    const first = screen.getByText('경로 요약: 4홉 · 전체 신뢰도 = 가장 약한 홉 (INFERRED 0.85)');
    const box = first.parentElement as HTMLElement;
    expect(box).toHaveStyle({ flex: '1 1 auto', minWidth: '0px' });
    expect(first).toHaveStyle({ whiteSpace: 'nowrap' });
    // 넷째 줄(예전에 접힌 줄)도 줄바꿈 없다.
    const last = screen.getByText('코드 그래프 뷰는 코드 버킷(Gortex 실시간 인덱스) 기준 — 실시간 갱신 보장');
    expect(last).toHaveStyle({ whiteSpace: 'nowrap' });
  });

  it('머리 카드 패딩 «14px 24px», 카드 사이 간격 18px (항목 4 — 지시 399 에서 값 갱신)', async () => {
    stubFetch(bothResponses349());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('Symbol')).toBeInTheDocument());
    // 머리 카드 — «Symbol» 을 담은 카드의 패딩.
    // 지시 349 항목 4 는 «16px 24px» 였으나 지시 399 화면 28 에서 gid 없는
    // 갈래(:114 «14px 24px», 카드 높이 76 = 목업)와 같은 «14px 24px» 로 맞춤 —
    // 비교 문서 «머리 카드 80 → 76». 값만 갱신(이름·까닭은 지시 399 보고 참조).
    let card: HTMLElement | null = screen.getByText('Symbol').parentElement;
    while (card && !(card.getAttribute('style') ?? '').includes('padding: 14px 24px')) card = card.parentElement;
    expect(card).not.toBeNull();
    // 최상위 묶음 — 카드 사이 간격 18px.
    expect(document.querySelector('.astryx-stack[style*="gap: 18px"]')).not.toBeNull();
  });

  it('호출자 0건이면 목 행 없이 «호출자가 없습니다.»만 있고 계약 상자가 없다 (지시 410·413에서 반전)', async () => {
    stubFetch([
      { match: (u: string) => u.includes('/code/symbols/sym-1/calls'), response: json(200, { gid: 'sym-1', callers: [], callees: [], count: 0, meta: { note: 'stub' } }) },
      { match: (u: string) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
    ]);
    render(<CodeGraphPage />);
    // 지시 410: 예시 행을 그리지 않고 «호출자가 없습니다.» 가 보인다.
    await waitFor(() => expect(screen.getByText('호출자가 없습니다.')).toBeInTheDocument());
    expect(screen.queryByText('StoreManager.validate()')).toBeNull();
    // 지시 413: 크로스레포 계약 상자(«14px 20px»)는 제거됨 — 계약 매칭 API 가 없는
    // 가짜 고정 글이다. 지시 349 항목 5의 계약 상자 여백 확인은 지시 413 로 대체된다.
    expect(screen.queryByText(/크로스레포 계약: HTTP GET/)).toBeNull();
  });
});

// 지시 352 — 화면 28 보정: gid 없는 목 자료 분기에도 지시 349 의 4·5·6 값을 넣었다
// (비교 그림은 gid 없는 화면이 찍힘).
describe('지시 352 — 화면 28 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); searchParamsStub.gid = null; });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('머리 카드 패딩 «14px 24px», 카드 사이 간격 18px (지시 352 항목 1 → 지시 410에서 반전)', async () => {
    stubFetch([]);
    render(<CodeGraphPage />);
    // 지시 410: gid 없는 갈래는 안내 카드 하나 — 목업 머리 카드가 없다.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    // 안내 카드 — 지시 349 항목 4 의 카드 틀(패딩 «16px 24px»)로 새 동작 확인.
    const card = screen.getByText('볼 심볼이 지정되지 않았습니다.').closest('div[style]') as HTMLElement;
    expect(card).toHaveStyle({ padding: '16px 24px' });
    // 최상위 묶음 — 카드 사이 간격 18px.
    const outer = document.querySelector('.astryx-stack') as HTMLElement;
    expect(outer).toHaveStyle({ gap: '18px' });
  });

  it('호출자 예시 행·계약 상자·주석을 그리지 않는다 (지시 352 항목 2 → 지시 410에서 반전)', async () => {
    stubFetch([]);
    render(<CodeGraphPage />);
    // 지시 410: gid 없는 갈래는 안내 카드 하나 — 목업 호출자 행·계약 상자·주석·
    // 두 카드 배치을 그리지 않는다.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    expect(screen.queryByText('StoreManager.validate()')).toBeNull();
    expect(screen.queryByText(/크로스레포 계약: HTTP GET/)).toBeNull();
    expect(screen.queryByText(/호출 체인: IngestPipeline/)).toBeNull();
    expect(screen.queryByText('호출자 — 이 심볼을 사용하는 곳')).toBeNull();
    // 목 요소가 하나도 없다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('머리 카드 가운데 묶음을 그리지 않는다 (지시 352 항목 3 → 지시 410에서 반전)', async () => {
    stubFetch([]);
    render(<CodeGraphPage />);
    // 지시 410: 머리 카드(이름·«Symbol ·…»·«EXTRACTED» 알약)를 그리지 않는다.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    expect(screen.queryByText('Symbol · 코드 / 프로젝트 버킷')).toBeNull();
    expect(screen.queryByText('EXTRACTED')).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });
});

// 지시 356 — 화면 28 보정: 머리 카드 세로 패딩 14, 왼쪽 카드 «16px 24px 12px»,
// 경로 뷰 카드 «16px 24px 32px», 가운데 묶음 간격 12, 탭 직접 tablist(검은 띠 없음).
describe('지시 356 — 화면 28 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('머리 카드·왼쪽 카드·가운데 묶음을 그리지 않는다 (항목 1·2 — 지시 410에서 반전)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 지시 410: gid 없는 갈래는 안내 카드 하나.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    expect(screen.queryByText('RelateStoreRule')).toBeNull();
    expect(screen.queryByText('호출자 — 이 심볼을 사용하는 곳')).toBeNull();
    expect(screen.queryByText('EXTRACTED')).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('경로 뷰 카드를 그리지 않는다 (항목 1 — 지시 410에서 반전)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 지시 410: 경로 뷰 카드(목 자료)를 그리지 않는다.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    expect(screen.queryByTestId('path-view-card')).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('gid 분기 탭 — 고른 탭은 검은 알약 하나, 밑줄 없는 직접 tablist 버튼 (항목 3)', async () => {
    stubFetch([
      { match: (u) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
      { match: (u) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('handleRequest')).toBeInTheDocument());
    // 고른 탭 («호출자 (2)») — 검은 알약, 높이 24, 부품 밑줄이 아니다.
    const sel = screen.getByRole('tab', { name: /호출자 \(2\)/ });
    expect(sel).toHaveAttribute('aria-selected', 'true');
    expect(sel).toHaveStyle({ height: '24px', background: 'rgb(17, 24, 39)' });
    // 직접 그린 tablist 컨테이너 — 부품(astryx) 클래스가 아니다.
    const list = sel.closest('[role="tablist"]') as HTMLElement;
    expect(list).not.toBeNull();
    expect(list?.className).not.toContain('astryx-tab');
    // 고른 표시(검은 알약)는 탭 줄에서 이 버튼 하나뿐 — 밑줄·띠 요소가 없다.
    const blacks = Array.from(list.querySelectorAll('button')).filter((b) => (b.getAttribute('style') ?? '').includes('background: rgb(17, 24, 39)'));
    expect(blacks).toHaveLength(1);
    // 비활성 탭 3개는 그대로 비활성.
    expect(screen.getByRole('tab', { name: /^경로/ })).toHaveAttribute('aria-disabled', 'true');
  });
});

// 지시 361 — 화면 28 보정: 오른쪽 «영향 범위» 카드 패딩 «16px 24px 12px», 수치
// 상자 «4px 16px 12px», 주석 위 4px, Previews 묶음 간격 4+위 8, 첫 주석 위 12.
describe('지시 361 — 화면 28 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  // 지시 370 화면 28 항목 3: 오른쪽 카드 오른쪽 여백이 24px → 40px 로 바뀌었다
  // («16px 40px 12px 24px» — 숫자 칸·계약 상자가 카드 오른쪽 변에서 40px 안쪽).
  it('오른쪽 카드·수치 상자·주석을 그리지 않는다 (지시 410에서 반전)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 지시 410: gid 없는 갈래는 안내 카드 하나 — 오른쪽 «영향 범위» 카드·수치
    // 상자·«깨지는 호출자» 주석을 그리지 않는다.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    expect(screen.queryByText('영향 범위 (Blast Radius) — 시그니처 변경 시')).toBeNull();
    expect(screen.queryByText('깨지는 호출자')).toBeNull();
    expect(screen.queryByText(/매개변수 타입 변경 기준/)).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('«변경 Previews» 묶음을 그리지 않는다 (지시 410에서 반전)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 지시 410: «변경 Previews (디스크 미변경)»(목 자료)를 그리지 않는다.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    expect(screen.queryByText('변경 Previews (디스크 미변경)')).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('주석 두 줄을 그리지 않는다 (항목 2 — 지시 410에서 반전)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 지시 410: gid 없는 갈래는 안내 카드 하나 — «호출 체인…» «해소 방식…»
    // 주석(목 자료)을 그리지 않는다.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    expect(screen.queryByText(/호출 체인: IngestPipeline/)).toBeNull();
    expect(screen.queryByText(/해소 방식\(tree-sitter/)).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });
});

// 지시 370 — 화면 28 보정: 머리 카드 묶음(알약·건수 줄)을 14px 내림(목 자료
// 분기·심볼 분기 둘 다), 경로 뷰 요약 넷째 줄 위 여백 6px·묶음 간격 5px,
// 영향 범위 카드 여백 «16px 40px 12px 24px» (양 분기).
describe('지시 370 — 화면 28 보정', () => {
  beforeEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); searchParamsStub.gid = 'sym-1'; });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); searchParamsStub.gid = 'sym-1'; });

  it('머리 카드 묶음 내림 0px — 심볼 분기 (항목 1)', async () => {
    stubFetch([
      { match: (u) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
      { match: (u) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    // 건수 줄 «호출자 2 · 피호출 1» 의 묶음 — position relative + top 0px.
    const count = screen.getByText('호출자 2 · 피호출 1');
    let group: HTMLElement | null = count;
    while (group && !(group.getAttribute('style') ?? '').includes('top: 0px')) group = group.parentElement;
    expect(group).not.toBeNull();
  });

  it('머리 카드 묶음 내림 — 목 자료 분기에는 머리 카드가 없다 (항목 1 — 지시 410에서 반전)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 지시 410: gid 없는 갈래는 안내 카드 하나 — 머리 카드(건수 줄 묶음)가 없다.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    expect(screen.queryByText(SCREEN28_MOCK_HEADER.countLine)).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('경로 뷰 요약을 그리지 않는다 (항목 2 — 지시 410에서 반전)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 지시 410: 경로 뷰 카드(목 자료)를 그리지 않는다.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    expect(screen.queryByText(SCREEN28_MOCK_PATH_SUMMARY[0])).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('영향 범위 카드 여백 «16px 40px 12px 24px» — 심볼 분기 (항목 3)', async () => {
    stubFetch([
      { match: (u) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
      { match: (u) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('영향 범위 (Blast Radius) — 시그니처 변경 시')).toBeInTheDocument());
    let card: HTMLElement | null = screen.getByText('영향 범위 (Blast Radius) — 시그니처 변경 시').parentElement;
    while (card && !(card.getAttribute('style') ?? '').includes('padding: 16px 40px 12px 24px')) card = card.parentElement;
    expect(card).not.toBeNull();
  });
});

// 지시 375 — 화면 28 보정: 경로 뷰 요약 묶음을 아래로 9px (position relative —
// 양 분기共用 부품 PathViewCard).
describe('지시 375 — 화면 28 보정', () => {
  beforeEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); searchParamsStub.gid = 'sym-1'; });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); searchParamsStub.gid = 'sym-1'; });

  it('경로 뷰 요약 묶음 내림 — 목 자료 분기에는 경로 뷰가 없다 (항목 1 — 지시 410에서 반전)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 지시 410: gid 없는 갈래는 안내 카드 하나 — 경로 뷰 카드가 없다.
    await waitFor(() => expect(screen.getByText('볼 심볼이 지정되지 않았습니다.')).toBeInTheDocument());
    expect(screen.queryByText(SCREEN28_MOCK_PATH_SUMMARY[0])).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('경로 뷰 요약 묶음 내림 9px — 심볼 분기 (항목 1)', async () => {
    stubFetch([
      { match: (u) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
      { match: (u) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText(SCREEN28_MOCK_PATH_SUMMARY[0])).toBeInTheDocument());
    const group = screen.getByText(SCREEN28_MOCK_PATH_SUMMARY[0]).parentElement as HTMLElement;
    expect(group).toHaveStyle({ position: 'relative', top: '9px' });
  });
});

// 지시 399 — 화면 28 gid 상태 보정: (1) 머리 카드 «소스 보기»·«영향 분석» 단추를
// 지시 410 이전 gid 없는 갈래와 같은 크기·모양으로 (너비 100·92, 높이 30, 글 12px,
// 테두리, 둥근 6px — 소스 보기 계속 비활성, 색만 흐림). 지시 410으로 gid 없는 갈래는
// 안내 카드 하나로 바뀌어 «소스 보기»가 사라졌지만, 이 묶음은 심볼 분기(gid 있음)
// 배치라 대상이 그대로다. (2) 머리 카드 패딩 «14px 24px», 호출자 카드 «16px 24px
// 12px».
describe('지시 399 — 화면 28 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const bothResponses399 = () => [
    { match: (u: string) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
    { match: (u: string) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
  ];

  it('«소스 보기» 단추는 너비 100·높이 30·비활성(색만 흐림) — gid 없는 갈래와 같은 꼴', async () => {
    stubFetch(bothResponses399());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    const source = screen.getByRole('button', { name: '소스 보기' });
    expect(source).toHaveAttribute('aria-disabled', 'true');
    expect(source).toHaveStyle({ width: '100px', height: '30px', fontSize: '12px', border: '1px solid rgb(209, 213, 219)', borderRadius: '6px', background: 'rgb(249, 250, 251)', color: 'rgb(156, 163, 175)' });
  });

  it('«영향 분석» 단추는 너비 92·높이 30 — 기존 동작(영향 범위 탭 전환) 그대로', async () => {
    stubFetch(bothResponses399());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    const impactBtn = screen.getByRole('button', { name: '영향 분석' });
    expect(impactBtn).toHaveStyle({ width: '92px', height: '30px', fontSize: '12px', borderRadius: '6px', background: 'rgb(37, 99, 235)' });
    // 동작 확인 — 눌러도 호출이 없고 영향 범위 탭으로 간다.
    const user = userEvent.setup();
    await user.click(impactBtn);
    await waitFor(() => expect(screen.getByRole('tab', { name: /영향 범위/ })).toHaveAttribute('aria-selected', 'true'));
  });

  it('머리 카드 패딩 «14px 24px» — gid 없는 갈래(:114)·목업 높이 76과 같은 값', async () => {
    stubFetch(bothResponses399());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('Symbol')).toBeInTheDocument());
    const head = screen.getByText('Symbol').closest('[style*="padding: 14px 24px"]') as HTMLElement;
    expect(head).not.toBeNull();
  });

  it('호출자 카드 패딩 «16px 24px 12px» — 지시 410 이전 갈래(:181)와 같은 값', async () => {
    stubFetch(bothResponses399());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('호출자 — 이 심볼을 사용하는 곳')).toBeInTheDocument());
    let card: HTMLElement | null = screen.getByText('호출자 — 이 심볼을 사용하는 곳').parentElement;
    while (card && !(card.getAttribute('style') ?? '').includes('padding: 16px 24px 12px')) card = card.parentElement;
    expect(card).not.toBeNull();
  });
});

// 지시 410 — 화면 28 사용성 보정: 조회 실패 때 예시 행 없음, «노드 상세로» 링크.
describe('지시 410 — 화면 28 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('조회 실패면 오류 문구만 보이고 호출자 예시 행이 없다', async () => {
    stubFetch([
      { match: (u) => u.includes('/code/symbols/sym-1/calls'), response: json(500, { detail: '실패' }) },
      { match: (u) => u.includes('/code/symbols/sym-1/impact'), response: json(500, { detail: '실패' }) },
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    // 실패 갈래는 지금대로 — 예시 행도 «호출자가 없습니다.» 도 없다.
    expect(screen.queryByText('StoreManager.validate()')).toBeNull();
    expect(screen.queryByText('호출자가 없습니다.')).toBeNull();
  });

  it('gid 있으면 «노드 상세로» 링크가 /nodes/{gid} 로 간다', async () => {
    stubFetch([
      { match: (u) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
      { match: (u) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    const link = screen.getByRole('link', { name: '노드 상세로' });
    expect(link).toHaveAttribute('href', `/nodes/${encodeURIComponent('sym-1')}`);
  });
});

// 지시 413 — 사용성 보정 P3: 실제 값과 예시(data-mock) 분리.
describe('지시 413 — 화면 28 실제·예시 분리', () => {
  const both = () => [
    { match: (u: string) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
    { match: (u: string) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
  ];

  it('남은 예시 묶음 — 경로 뷰 카드 제목 옆 «예시» 표시 1개뿐 (화면 전체)', async () => {
    stubFetch(both());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByTestId('path-view-card')).toBeInTheDocument());
    // 경로 뷰가 유일한 남는 예시 묶음 — 묶음마다 1개, 합계 1개.
    expect(document.querySelectorAll('[data-mock-note="true"]')).toHaveLength(1);
    expect(screen.getByTestId('path-view-card').querySelector('[data-mock-note="true"]')).not.toBeNull();
  });

  it('뺀 가짜 글 — 메타줄·«EXTRACTED» 머리 알약·«· 크로스레포 계약 1»·«호출 체인…»·«영향받는 테스트»·«변경 Previews»가 없다', async () => {
    stubFetch(both());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    expect(screen.queryByText('src/store/rule.ts:44 · Gortex 실시간 인덱스 · 갱신 2026-12-25 14:02:11')).toBeNull();
    expect(screen.queryByText('· 크로스레포 계약 1')).toBeNull();
    expect(screen.queryByText('호출 체인: IngestPipeline.ingest() → StoreManager.validate() → RelateStoreRule')).toBeNull();
    expect(screen.queryByText('영향받는 테스트')).toBeNull();
    expect(screen.queryByText('변경 Previews (디스크 미변경)')).toBeNull();
    expect(screen.queryByText('크로스레포 계약: HTTP GET /api/stores/{id}')).toBeNull();
    // 탭 라벨 — 없는 탭의 목업 건수 («테스트 (5)»·«계약 (1)»)가 없다.
    expect(screen.queryByText('테스트 (5)')).toBeNull();
    expect(screen.queryByText('계약 (1)')).toBeNull();
  });

  it('실제 값 자리 — «호출자 2 · 피호출 M»는 응답 건수, 통계 첫째는 영향 범위 count, RESOLVE_NOTE 설명 글은 있다', async () => {
    stubFetch(both());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    // 머리 건수 — 호출자 2건·피호출 1건 (callsResponse 실제 값).
    expect(screen.getByText('호출자 2 · 피호출 1')).toBeInTheDocument();
    // 탭 라벨은 실제 수 — «호출자 (2)».
    expect(screen.getByRole('tab', { name: /호출자 \(2\)/ })).toBeInTheDocument();
    // 통계 첫째 «깨지는 호출자» — 영향 범위 응답이 있으면 실제 count(2).
    expect(screen.getByText('깨지는 호출자')).toBeInTheDocument();
    // RESOLVE_NOTE(«각 엣지의 해소 방식…» — 해소 방식 설명 글)는 유지되고
    // data-mock 도 없다 (설명 글 — 지시 413 (D)).
    const note = screen.getByText('각 엣지의 해소 방식(tree-sitter / LSP / 계약 매칭)은 소스 보기에서 확인');
    expect(note.getAttribute('data-mock')).toBeNull();
  });
});

describe('지시 420 — 화면 28 준비 중 안내', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const bothResponses420 = () => [
    { match: (u: string) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
    { match: (u: string) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
  ];

  it('«소스 보기» 단추에 준비 중 안내가 붙는다', async () => {
    stubFetch(bothResponses420());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '소스 보기' })).toHaveAttribute('title', '준비 중인 기능입니다');
  });
  it('비활성 탭 셋에 준비 중 안내가 붙고, 쓸 수 있는 탭에는 없다', async () => {
    stubFetch(bothResponses420());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    expect(screen.getByRole('tab', { name: /^경로/ })).toHaveAttribute('title', '준비 중인 기능입니다');
    expect(screen.getByRole('tab', { name: /^테스트/ })).toHaveAttribute('title', '준비 중인 기능입니다');
    expect(screen.getByRole('tab', { name: /^계약/ })).toHaveAttribute('title', '준비 중인 기능입니다');
    expect(screen.getByRole('tab', { name: /^호출자/ })).not.toHaveAttribute('title');
  });
});

describe('지시 426 — 화면 28 머리 카드 글 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const bothResponses426 = () => [
    { match: (u: string) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
    { match: (u: string) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
  ];

  it('심볼이 있는 진입에서 «코드 / 프로젝트 버킷» 글이 화면에 없다', async () => {
    stubFetch(bothResponses426());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    expect(screen.getByText('Symbol')).toBeInTheDocument();
    expect(screen.queryByText('코드 / 프로젝트 버킷')).toBeNull();
    expect(screen.queryByText('Symbol · 코드 / 프로젝트 버킷')).toBeNull();
  });
});

// 지시 434 — 머리 카드 이름을 실제 심볼 이름으로 (노드 상세 화면이 쓰는
// graph.getNode, 제목 필드는 label).
describe('지시 434 — 머리 카드 실제 심볼 이름 (화면 28)', () => {
  const nodeResponse = {
    gid: 'sym-1',
    label: 'IngestPipeline.run()',
    type: 'Function',
    bucketId: 'bkt-1',
    confidenceTag: 'EXTRACTED',
    confidence: 0.9,
    source: 'src/store/pipeline.ts',
    excerpt: '',
    createdAt: null,
  };

  it('노드 조회가 성공하면 머리 카드 이름은 실제 라벨, 옆 글은 실제 종류다', async () => {
    stubFetch([
      { match: (u) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
      { match: (u) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
      { match: (u) => u.includes('/nodes/sym-1'), response: json(200, nodeResponse) },
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('IngestPipeline.run()')).toBeInTheDocument());
    expect(screen.getByText('Function')).toBeInTheDocument();
    // 내부 ID 는 더 이상 이름 자리에 없다.
    expect(screen.queryByText('sym-1')).toBeNull();
  });

  it('노드 조회가 실패하면 이름은 내부 ID 를 유지한다 — 새 오류 줄은 없다', async () => {
    stubFetch([
      { match: (u) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
      { match: (u) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
      { match: (u) => u.includes('/nodes/sym-1'), response: json(500, { detail: '조회 실패' }) },
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('handleRequest')).toBeInTheDocument());
    // 이름 자리 — 내부 ID 그대로.
    expect(screen.getByText('sym-1')).toBeInTheDocument();
    // 옆 글 — «Symbol» 그대로.
    expect(screen.getByText('Symbol')).toBeInTheDocument();
    // 새 오류 줄 없음 — 본문(호출자)은 그대로 보인다.
    expect(screen.queryByText('조회 실패')).toBeNull();
  });
});
