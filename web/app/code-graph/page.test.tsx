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
    // 탭 라벨에 건수 표시.
    expect(screen.getByRole('button', { name: /호출자 2/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /피호출 1/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /영향 범위 2/ })).toBeInTheDocument();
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

    await user.click(screen.getByRole('button', { name: /피호출 1/ }));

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
    expect(screen.getByRole('button', { name: /^경로/ })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: /^테스트/ })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: /^계약/ })).toHaveAttribute('aria-disabled', 'true');
  });

  it('심볼이 지정되지 않으면 안내 문구를 표시한다', async () => {
    const { calls } = stubFetch([]);
    searchParamsStub.gid = null;

    render(<CodeGraphPage />);

    await waitFor(() => {
      expect(screen.getByText(/심볼이 지정되지 않았습니다/)).toBeInTheDocument();
    });
    // 심볼 없이는 코드 API를 호출하지 않는다.
    expect(calls.filter((u) => u.includes('/code/symbols/'))).toHaveLength(0);
  });
});

describe('지시 187 AG — 빈 상태 카드', () => {
  it('심볼이 없으면 제목과 안내가 흰 카드 안에 있다', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText(/심볼이 지정되지 않았습니다/)).toBeInTheDocument());
    const card = document.querySelector('.astryx-card');
    expect(card).toBeTruthy();
    expect(card?.contains(screen.getByText('코드 그래프 뷰'))).toBe(true);
    expect(card?.contains(screen.getByText(/심볼이 지정되지 않았습니다/))).toBe(true);
  });
});

describe('지시 188 AI — 빈 상태 바탕', () => {
  it('빈 상태 바깥 묶음에 바탕 #eef1f5가 있다', async () => {
    stubFetch([]);
    searchParamsStub.gid = null;
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText(/심볼이 지정되지 않았습니다/)).toBeInTheDocument());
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
    // 개수 확인 — 헤더 목 요소 3개(메타줄 + 알약 + 계약 수) + 목록 아래 주석 2개
    // + 경로 뷰 3개(제목 + 그래프 + 요약). «영향 분석»은 (나)라 제외.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(8);
  });

  it('(나) «영향 분석» 단추는 눌러도 호출이 없고 영향 범위 탭으로 간다', async () => {
    const { fn } = stubFetch(bothResponses());
    const user = userEvent.setup();
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('sym-1')).toBeInTheDocument());
    const before = fn.mock.calls.length;
    await user.click(screen.getByRole('button', { name: '영향 분석' }));
    expect(fn.mock.calls.length).toBe(before);
    await waitFor(() => expect(screen.getByText('영향 범위 (Blast Radius) — 시그니처 변경 시')).toBeInTheDocument());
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

  it('호출자가 없으면 목업 예시 행 3개가 목 자료로 보인다', async () => {
    stubFetch([
      {
        match: (u) => u.includes('/code/symbols/sym-1/calls'),
        response: json(200, { gid: 'sym-1', callers: [], callees: [], count: 0, meta: { note: 'stub' } }),
      },
      ...bothResponses().slice(1),
    ]);
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('호출자가 없습니다.')).toBeInTheDocument());
    expect(screen.getByText('StoreManager.validate()')).toBeInTheDocument();
    expect(screen.getByText('src/store/manager.ts:120 · 깊이 1')).toBeInTheDocument();
    expect(screen.getByText('MigrationRunner.run()')).toBeInTheDocument();
    // 개수 확인 — 헤더 3 + 주석 2 + 예시행 컨테이너 1 + 행 알약 3 + 경로 뷰 3 = 12개.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(12);
  });

  it('영향 범위 탭에 통계 카드 2개·계약 줄·«변경 Previews»가 보인다', async () => {
    stubFetch(bothResponses());
    const user = userEvent.setup();
    render(<CodeGraphPage />);
    await waitFor(() => expect(screen.getByText('handleRequest')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /영향 범위 2/ }));
    await waitFor(() => expect(screen.getByText('깨지는 호출자')).toBeInTheDocument());
    expect(screen.getByText('매개변수 타입 변경 기준')).toBeInTheDocument();
    expect(screen.getByText('영향받는 테스트')).toBeInTheDocument();
    expect(screen.getByText('크로스레포 계약: HTTP GET /api/stores/{id}')).toBeInTheDocument();
    expect(screen.getByText('변경 Previews (디스크 미변경)')).toBeInTheDocument();
    expect(screen.getByText('· admin-console의 계약 소비자 1곳 — 배포 순서 조율 필요')).toBeInTheDocument();
    // 개수 확인 — 헤더 3 + 통계 2 + 계약 1 + Previews 1 + 경로 뷰 3 = 10개.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(10);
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
