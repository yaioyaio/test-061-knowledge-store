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

  it('심볼이 지정되지 않으면 목업 화면 전체를 목 자료로 그린다 (지시 331 1 — 방침 변경)', async () => {
    const { calls } = stubFetch([]);
    searchParamsStub.gid = null;

    render(<CodeGraphPage />);

    // 예전 확인 «심볼이 지정되지 않았습니다» 카드는 지시 331 1 방침(값이 없으면
    // 목업 예시로 그린다)으로 더 이상 그리지 않는다 — 목업 머리 카드가 보인다.
    await waitFor(() => {
      expect(screen.getByText('RelateStoreRule')).toBeInTheDocument();
    });
    expect(screen.queryByText(/심볼이 지정되지 않았습니다/)).not.toBeInTheDocument();
    // 심볼 없이는 코드 API를 호출하지 않는다.
    expect(calls).toHaveLength(0);
  });
});

describe('지시 187 AG — 빈 상태 카드', () => {
  it('심볼이 없으면 목업 머리 카드(흰 카드) 안에 심볼 이름이 있다 (지시 331 — 방침 변경)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 예전 확인 «코드 그래프 뷰» 제목+«심볼이 지정되지 않았습니다» 안내 카드는
    // 지시 331 1 방침으로 더 이상 그리지 않는다 — 목업 머리 카드 안 심볼 이름을 확인한다.
    await waitFor(() => expect(screen.getByText('RelateStoreRule')).toBeInTheDocument());
    expect(screen.queryByText(/심볼이 지정되지 않았습니다/)).not.toBeInTheDocument();
    const card = screen.getByText('RelateStoreRule').closest('[data-mock="true"]');
    expect(card).toBeTruthy();
  });
});

describe('지시 188 AI — 빈 상태 바탕', () => {
  it('빈 상태 바깥 묶음에 바탕 #eef1f5가 있다', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 대기 대상만 지시 331 1의 새 동작(목업 머리 카드)으로 교체 — 바탕 확인은 그대로.
    await waitFor(() => expect(screen.getByText('RelateStoreRule')).toBeInTheDocument());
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

  it('헤더에 목업 메타줄·신뢰도 알약·«· 크로스레포 계약 1»이 보인다', async () => {
    stubFetch(bothResponses());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    expect(screen.getByText('src/store/rule.ts:44 · Gortex 실시간 인덱스 · 갱신 2026-12-25 14:02:11')).toBeInTheDocument();
    // 헤더 알약 + 호출자 행 배지(sym-a의 confidenceTag) — EXTRACTED는 두 곳.
    expect(screen.getAllByText('EXTRACTED').length).toBe(2);
    expect(screen.getByText('· 크로스레포 계약 1')).toBeInTheDocument();
    // 개수 확인 (지시 331 배치 보정 후) — 헤더 목 요소 3개(메타줄 + 알약 + 계약 수)
    // + 탭 목업 수 3개(경로·테스트·계약) + 목록 아래 주석 2개 + 영향 범위 카드 목 요소
    // 3개(통계 1 + 계약 줄 1 + Previews 1) + 경로 뷰 3개(제목 + 그래프 + 요약) = 14개.
    // «영향 분석»은 (나)라 제외.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(14);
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

  it('호출자 목록 아래 «호출 체인…» «각 엣지의 해소 방식…»이 보인다', async () => {
    stubFetch(bothResponses());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('handleRequest')).toBeInTheDocument());
    expect(screen.getByText('호출 체인: IngestPipeline.ingest() → StoreManager.validate() → RelateStoreRule')).toBeInTheDocument();
    expect(screen.getByText('각 엣지의 해소 방식(tree-sitter / LSP / 계약 매칭)은 소스 보기에서 확인')).toBeInTheDocument();
    // 실제 목록이 있는 상태 — 예시 행은 없다 (규칙 6).
    expect(screen.queryByText('StoreManager.validate()')).not.toBeInTheDocument();
  });

  it('호출자가 없으면 목업 예시 행 3개가 목 자료로 보인다 (지시 331 5 — «호출자가 없습니다.» 는 안 그림)', async () => {
    stubFetch([
      {
        match: (u) => u.includes('/code/symbols/sym-1/calls'),
        response: json(200, { gid: 'sym-1', callers: [], callees: [], count: 0, meta: { note: 'stub' } }),
      },
      ...bothResponses().slice(1),
    ]);
    render(<CodeGraphPage />);
    // 예전에는 이 자리에서 «호출자가 없습니다.» 를 기다렸지만, 지시 331 5 대로
    // 예시 행을 그릴 때 그 글자는 그리지 않는다 — 예시 행을 직접 기다린다.
    await waitFor(() => expect(screen.getByText('StoreManager.validate()')).toBeInTheDocument());
    expect(screen.queryByText('호출자가 없습니다.')).not.toBeInTheDocument();
    expect(screen.getByText('src/store/manager.ts:120 · 깊이 1')).toBeInTheDocument();
    expect(screen.getByText('MigrationRunner.run()')).toBeInTheDocument();
    // 개수 확인 — 헤더 3 + 탭 목업 수 3 + 예시행 컨테이너 1 + 행 알약 3 + 주석 2
    // + 영향 범위 카드 3 + 경로 뷰 3 = 18개.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(18);
  });

  it('영향 범위 탭에 통계 카드 2개·계약 줄·«변경 Previews»가 보인다', async () => {
    stubFetch(bothResponses());
    const user = userEvent.setup();
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('handleRequest')).toBeInTheDocument());
    await user.click(screen.getByRole('tab', { name: /영향 범위 \(2\)/ }));
    await waitFor(() => expect(screen.getByText('깨지는 호출자')).toBeInTheDocument());
    expect(screen.getByText('매개변수 타입 변경 기준')).toBeInTheDocument();
    expect(screen.getByText('영향받는 테스트')).toBeInTheDocument();
    expect(screen.getByText('크로스레포 계약: HTTP GET /api/stores/{id}')).toBeInTheDocument();
    expect(screen.getByText('변경 Previews (디스크 미변경)')).toBeInTheDocument();
    expect(screen.getByText('· admin-console의 계약 소비자 1곳 — 배포 순서 조율 필요')).toBeInTheDocument();
    // 개수 확인 — 헤더 3 + 탭 목업 수 3 + 왼쪽 카드(통계 1 + 계약 1 + Previews 1)
    // + 경로 뷰 3 = 12개.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(12);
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

  it('① gid 없으면 목업 화면 전체(머리·탭 여섯·호출자 3행·영향 범위·경로 뷰)가 목 자료로 보이고 서버 요청이 0번이다', async () => {
    const { calls } = stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    // 머리 — 목업 «RelateStoreRule» + «Symbol · 코드 / 프로젝트 버킷» + 소스 메타줄.
    await waitFor(() => expect(screen.getByText('RelateStoreRule')).toBeInTheDocument());
    expect(screen.getByText('Symbol · 코드 / 프로젝트 버킷')).toBeInTheDocument();
    expect(screen.getByText('src/store/rule.ts:44 · Gortex 실시간 인덱스 · 갱신 2026-12-25 14:02:11')).toBeInTheDocument();
    // 탭 여섯 — 목업 수 그대로.
    expect(screen.getByRole('button', { name: '호출자 (3)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '피호출 (5)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '영향 범위 (8)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '경로' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '테스트 (5)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '계약 (1)' })).toBeInTheDocument();
    // 호출자 3행 — 예시 행 그대로.
    expect(screen.getByText('StoreManager.validate()')).toBeInTheDocument();
    expect(screen.getByText('IngestPipeline.ingest()')).toBeInTheDocument();
    expect(screen.getByText('MigrationRunner.run()')).toBeInTheDocument();
    // 영향 범위 카드 + 경로 뷰.
    expect(screen.getByText('영향 범위 (Blast Radius) — 시그니처 변경 시')).toBeInTheDocument();
    expect(screen.getByText('깨지는 호출자')).toBeInTheDocument();
    expect(screen.getByText('경로 뷰 — 두 심볼 사이 연결 (예: 프론트엔드 fetch → 핸들러)')).toBeInTheDocument();
    // 서버 요청 0번 — 목업 화면은 어떤 API도 호출하지 않는다.
    expect(calls).toHaveLength(0);
    // «심볼이 지정되지 않았습니다» 는 더 그리지 않는다 (지시 331 1).
    expect(screen.queryByText(/심볼이 지정되지 않았습니다/)).not.toBeInTheDocument();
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

  it('③ 예시 행을 그릴 때 «호출자가 없습니다.»가 없다', async () => {
    stubFetch([
      {
        match: (u) => u.includes('/code/symbols/sym-1/calls'),
        response: json(200, { gid: 'sym-1', callers: [], callees: [], count: 0, meta: { note: 'stub' } }),
      },
      ...bothResponses().slice(1),
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('StoreManager.validate()')).toBeInTheDocument());
    expect(screen.queryByText('호출자가 없습니다.')).not.toBeInTheDocument();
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
    await waitFor(() => expect(screen.getByText('Symbol · 코드 / 프로젝트 버킷')).toBeInTheDocument());
    // 머리 카드 — «Symbol · 코드 / 프로젝트 버킷» 을 담은 카드의 패딩.
    // 지시 349 항목 4 는 «16px 24px» 였으나 지시 399 화면 28 에서 gid 없는
    // 갈래(:114 «14px 24px», 카드 높이 76 = 목업)와 같은 «14px 24px» 로 맞춤 —
    // 비교 문서 «머리 카드 80 → 76». 값만 갱신(이름·까닭은 지시 399 보고 참조).
    let card: HTMLElement | null = screen.getByText('Symbol · 코드 / 프로젝트 버킷').parentElement;
    while (card && !(card.getAttribute('style') ?? '').includes('padding: 14px 24px')) card = card.parentElement;
    expect(card).not.toBeNull();
    // 최상위 묶음 — 카드 사이 간격 18px.
    expect(document.querySelector('.astryx-stack[style*="gap: 18px"]')).not.toBeNull();
  });

  it('호출자 목 행 여백 «13px 20px», 계약 상자 여백 «14px 20px» (항목 5)', async () => {
    stubFetch([
      { match: (u: string) => u.includes('/code/symbols/sym-1/calls'), response: json(200, { gid: 'sym-1', callers: [], callees: [], count: 0, meta: { note: 'stub' } }) },
      { match: (u: string) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('StoreManager.validate()')).toBeInTheDocument());
    // 목 행 — 패딩 «13px 20px» (행 높이 64px).
    let row: HTMLElement | null = screen.getByText('StoreManager.validate()').parentElement;
    while (row && !(row.getAttribute('style') ?? '').includes('padding: 13px 20px')) row = row.parentElement;
    expect(row).not.toBeNull();
    // 계약 상자 — 패딩 «14px 20px».
    let box: HTMLElement | null = screen.getByText('크로스레포 계약: HTTP GET /api/stores/{id}').parentElement;
    while (box && !(box.getAttribute('style') ?? '').includes('padding: 14px 20px')) box = box.parentElement;
    expect(box).not.toBeNull();
  });
});

// 지시 352 — 화면 28 보정: gid 없는 목 자료 분기에도 지시 349 의 4·5·6 값을 넣었다
// (비교 그림은 gid 없는 화면이 찍힘).
describe('지시 352 — 화면 28 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); searchParamsStub.gid = null; });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('머리 카드 패딩 «14px 24px», 카드 사이 간격 18px (지시 352 항목 1 → 지시 356 항목 1)', async () => {
    stubFetch([]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('RelateStoreRule')).toBeInTheDocument());
    // 머리 카드 — 심볼 이름을 담은 data-mock 카드의 패딩. 지시 356 항목 1: 16 → 14.
    const card = screen.getByText('RelateStoreRule').closest('[data-mock="true"]') as HTMLElement;
    expect(card).toHaveStyle({ padding: '14px 24px' });
    // 최상위 묶음 — 카드 사이 간격 18px.
    const outer = document.querySelector('.astryx-stack') as HTMLElement;
    expect(outer).toHaveStyle({ gap: '18px' });
  });

  it('호출자 행 «13px 20px», 계약 상자 «14px 20px», 주석 위 여백 (지시 352 항목 2 → 지시 361 항목 2)', async () => {
    stubFetch([]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('StoreManager.validate()')).toBeInTheDocument());
    // 호출자 행 — 패딩 «13px 20px» (행 높이 64px).
    const row = screen.getByText('StoreManager.validate()').closest('div[style]') as HTMLElement;
    let rowBox: HTMLElement | null = row;
    while (rowBox && !(rowBox.getAttribute('style') ?? '').includes('padding: 13px 20px')) rowBox = rowBox.parentElement;
    expect(rowBox).not.toBeNull();
    // 계약 상자 — 패딩 «14px 20px» (높이 64px).
    const contract = screen.getByText(/크로스레포 계약: HTTP GET/);
    let box: HTMLElement | null = contract;
    while (box && !(box.getAttribute('style') ?? '').includes('padding: 14px 20px')) box = box.parentElement;
    expect(box).not.toBeNull();
    // 주석 두 줄 — 지시 352 에서 둘 다 위 여백 4px 였으나 지시 361 화면 28 항목 2:
    // 첫 주석만 12px (목업 «호출 체인» y=504), 둘째는 그대로 4px.
    expect(screen.getByText(/호출 체인: IngestPipeline/)).toHaveStyle({ marginTop: '12px' });
    expect(screen.getByText(/해소 방식\(tree-sitter/)).toHaveStyle({ marginTop: '4px' });
    // 두 카드가 같은 높이로 (stretch).
    const pair = screen.getByText('호출자 — 이 심볼을 사용하는 곳').closest('div[style*="display: flex"]')?.parentElement as HTMLElement;
    expect(pair).toHaveStyle({ alignItems: 'stretch' });
  });

  it('머리 카드 가운데 묶음 — 이름 사이 36px, 묶음 왼쪽 여백 26px (지시 352 항목 3 → 지시 356 항목 2)', async () => {
    stubFetch([]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('Symbol · 코드 / 프로젝트 버킷')).toBeInTheDocument());
    // 이름과 «Symbol · …» 사이 36px.
    const kind = screen.getByText('Symbol · 코드 / 프로젝트 버킷');
    expect(kind.parentElement).toHaveStyle({ gap: '36px' });
    // «EXTRACTED» 알약 묶음 — 왼쪽 여백 26px (지시 356 항목 2: 16 → 26, 폭 86).
    const pills = screen.getAllByText('EXTRACTED');
    const headPill = pills.find((p) => (p.getAttribute('style') ?? '').includes('min-width: 86px')) as HTMLElement;
    expect(headPill.parentElement).toHaveStyle({ marginLeft: '26px' });
  });
});

// 지시 356 — 화면 28 보정: 머리 카드 세로 패딩 14, 왼쪽 카드 «16px 24px 12px»,
// 경로 뷰 카드 «16px 24px 32px», 가운데 묶음 간격 12, 탭 직접 tablist(검은 띠 없음).
describe('지시 356 — 화면 28 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('머리 카드 «14px 24px», 왼쪽 카드 «16px 24px 12px», 가운데 묶음 간격 12px (항목 1·2)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('RelateStoreRule')).toBeInTheDocument());
    // 머리 카드 — 세로 14 (지시 356 항목 1).
    const head = screen.getByText('RelateStoreRule').closest('[data-mock="true"]') as HTMLElement;
    expect(head).toHaveStyle({ padding: '14px 24px' });
    // 왼쪽 호출자 카드 — «16px 24px 12px» (항목 1).
    let left: HTMLElement | null = screen.getByText('호출자 — 이 심볼을 사용하는 곳').parentElement;
    while (left && !(left.getAttribute('style') ?? '').includes('padding: 16px 24px 12px')) left = left.parentElement;
    expect(left).not.toBeNull();
    // 가운데 묶음 — 간격 12px, 왼쪽 여백 26px (항목 2).
    const pills = screen.getAllByText('EXTRACTED');
    const headPill = pills.find((p) => (p.getAttribute('style') ?? '').includes('min-width: 86px')) as HTMLElement;
    expect(headPill.parentElement).toHaveStyle({ gap: '12px', marginLeft: '26px' });
  });

  it('경로 뷰 카드 위 여백 «16px 24px 32px» — 제목이 위 변에서 25px (항목 1)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByTestId('path-view-card')).toBeInTheDocument());
    expect(screen.getByTestId('path-view-card')).toHaveStyle({ padding: '16px 24px 32px' });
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
  it('오른쪽 카드 패딩 «16px 40px 12px 24px», 수치 상자 «4px 16px 12px», 주석 위 4px (지시 370)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('영향 범위 (Blast Radius) — 시그니처 변경 시')).toBeInTheDocument());
    // 오른쪽 카드 — PANEL_STYLE(24) 대신 «16px 40px 12px 24px».
    let card: HTMLElement | null = screen.getByText('영향 범위 (Blast Radius) — 시그니처 변경 시').parentElement;
    while (card && !(card.getAttribute('style') ?? '').includes('padding: 16px 40px 12px 24px')) card = card.parentElement;
    expect(card).not.toBeNull();
    // 수치 상자 두 개 — «4px 16px 12px».
    const stat = screen.getByText('깨지는 호출자').closest('div[style]') as HTMLElement;
    expect(stat).toHaveStyle({ padding: '4px 16px 12px' });
    // 상자 안 주석 줄 — 위 여백 4px.
    expect(screen.getByText(/매개변수 타입 변경 기준/)).toHaveStyle({ marginTop: '4px' });
  });

  it('변경 Previews 묶음 — 간격 4px, 위 여백 8px (항목 1)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('변경 Previews (디스크 미변경)')).toBeInTheDocument());
    const title = screen.getByText('변경 Previews (디스크 미변경)');
    expect(title.parentElement).toHaveStyle({ gap: '4px', marginTop: '8px' });
  });

  it('왼쪽 카드 첫 주석 위 여백 12px, 둘째는 4px (항목 2)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText(/호출 체인: IngestPipeline/)).toBeInTheDocument());
    expect(screen.getByText(/호출 체인: IngestPipeline/)).toHaveStyle({ marginTop: '12px' });
    expect(screen.getByText(/해소 방식\(tree-sitter/)).toHaveStyle({ marginTop: '4px' });
  });
});

// 지시 370 — 화면 28 보정: 머리 카드 묶음(알약·건수 줄)을 14px 내림(목 자료
// 분기·심볼 분기 둘 다), 경로 뷰 요약 넷째 줄 위 여백 6px·묶음 간격 5px,
// 영향 범위 카드 여백 «16px 40px 12px 24px» (양 분기).
describe('지시 370 — 화면 28 보정', () => {
  beforeEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); searchParamsStub.gid = 'sym-1'; });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); searchParamsStub.gid = 'sym-1'; });

  it('머리 카드 묶음 내림 14px — 심볼 분기 (항목 1)', async () => {
    stubFetch([
      { match: (u) => u.includes('/code/symbols/sym-1/calls'), response: json(200, callsResponse) },
      { match: (u) => u.includes('/code/symbols/sym-1/impact'), response: json(200, impactResponse) },
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    // 건수 줄 «호출자 2 · 피호출 1» 의 묶음 — position relative + top 14px.
    const count = screen.getByText('호출자 2 · 피호출 1');
    let group: HTMLElement | null = count;
    while (group && !(group.getAttribute('style') ?? '').includes('top: 14px')) group = group.parentElement;
    expect(group).not.toBeNull();
  });

  it('머리 카드 묶음 내림 14px — 목 자료 분기 (항목 1)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText(SCREEN28_MOCK_HEADER.countLine)).toBeInTheDocument());
    const count = screen.getByText(SCREEN28_MOCK_HEADER.countLine);
    let group: HTMLElement | null = count;
    while (group && !(group.getAttribute('style') ?? '').includes('top: 14px')) group = group.parentElement;
    expect(group).not.toBeNull();
  });

  it('경로 뷰 요약 넷째 줄 위 여백 6px — 묶음 간격 5px (항목 2)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText(SCREEN28_MOCK_PATH_SUMMARY[0])).toBeInTheDocument());
    const last = screen.getByText(SCREEN28_MOCK_PATH_SUMMARY[3]);
    expect(last).toHaveStyle({ marginTop: '6px' });
    const group = last.parentElement as HTMLElement;
    expect(group).toHaveStyle({ gap: '5px' });
    // 첫째 줄은 위 여백 없다.
    expect(screen.getByText(SCREEN28_MOCK_PATH_SUMMARY[0])).toHaveStyle({ marginTop: '0px' });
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

  it('경로 뷰 요약 묶음 내림 9px — 목 자료 분기 (항목 1)', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText(SCREEN28_MOCK_PATH_SUMMARY[0])).toBeInTheDocument());
    const group = screen.getByText(SCREEN28_MOCK_PATH_SUMMARY[0]).parentElement as HTMLElement;
    expect(group).toHaveStyle({ position: 'relative', top: '9px' });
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
// gid 없는 갈래와 같은 크기·모양으로 (너비 100·92, 높이 30, 글 12px, 테두리,
// 둥근 6px — 소스 보기 계속 비활성, 색만 흐림). (2) 머리 카드 패딩 «14px 24px»,
// 호출자 카드 «16px 24px 12px» — gid 없는 갈래와 같은 값.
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
    await waitFor(() => expect(screen.getByText('Symbol · 코드 / 프로젝트 버킷')).toBeInTheDocument());
    const head = screen.getByText('Symbol · 코드 / 프로젝트 버킷').closest('[style*="padding: 14px 24px"]') as HTMLElement;
    expect(head).not.toBeNull();
  });

  it('호출자 카드 패딩 «16px 24px 12px» — gid 없는 갈래(:181)와 같은 값', async () => {
    stubFetch(bothResponses399());
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('호출자 — 이 심볼을 사용하는 곳')).toBeInTheDocument());
    let card: HTMLElement | null = screen.getByText('호출자 — 이 심볼을 사용하는 곳').parentElement;
    while (card && !(card.getAttribute('style') ?? '').includes('padding: 16px 24px 12px')) card = card.parentElement;
    expect(card).not.toBeNull();
  });
});
