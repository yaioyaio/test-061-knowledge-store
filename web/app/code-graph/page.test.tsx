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
    expect(outer?.getAttribute('style')?.includes('min-height: 100vh')).toBe(true);
  });
});
