/**
 * 로그인 화면 테스트 (지시 43 D-36 — 온보딩 자동 진입).
 * 로그인 성공 뒤 버킷 수로 판정한다: 버킷 0개 → /onboarding, 1개 이상 → 홈,
 * 버킷 조회 실패 → 홈 (로그인을 막지 않는다),
 * 인자(next)가 있으면 외부 주소 거부 — 같은 출처 '/' 경로만 허용.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LoginPage, { resolvePostLoginPath } from './page';

const pushMock = vi.fn();
const refreshMock = vi.fn();
const searchParamsStub: { next: string | null } = { next: null };
const routerStub = {
  replace: vi.fn(),
  push: pushMock,
  refresh: refreshMock,
};
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
  useSearchParams: () => ({
    get: (key: string) => (key === 'next' ? searchParamsStub.next : null),
  }),
}));

/** 응답을 조립해 돌려주는 fetch 스텁 — 버킷 목록은 인자로 조립한다. */
function stubFetch(bucketBody: unknown, bucketStatus = 200) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/auth/login')) {
      return new Response(JSON.stringify({ authenticated: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/buckets') && !url.includes('/stats')) {
      return new Response(JSON.stringify(bucketBody), {
        status: bucketStatus,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  searchParamsStub.next = null;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 로그인 폼을 채우고 제출한다. */
async function submitLogin() {
  const input = screen.getByLabelText('비밀번호');
  fireEvent.change(input, { target: { value: 'test-password' } });
  fireEvent.click(screen.getByText('로그인'));
}

describe('로그인 후 진입 판정 (지시 43 D-36)', () => {
  it('버킷 0개 — 온보딩으로 보낸다', async () => {
    stubFetch({ items: [], count: 0 });
    render(<LoginPage />);
    await submitLogin();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/onboarding'));
  });

  it('버킷 1개 이상 — 홈으로 보낸다', async () => {
    stubFetch({
      items: [
        { id: 'b1', name: '버킷', ingestMode: 'manual', sortOrder: 1, integrationException: false, state: 'active', createdAt: 'x' },
      ],
      count: 1,
    });
    render(<LoginPage />);
    await submitLogin();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/'));
  });

  it('버킷 조회 실패 — 홈으로 보낸다 (로그인을 막지 않는다)', async () => {
    stubFetch({ type: 'about:blank', title: 'Boom', status: 500 }, 500);
    render(<LoginPage />);
    await submitLogin();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/'));
    // 오류 화면이 뜨지 않아야 한다 — 로그인은 성공했다.
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('인자가 있으면 외부 주소는 거부한다 — 같은 출처 경로만 허용', async () => {
    // 열려 있는 리다이렉트 방지 단위 검증.
    expect(resolvePostLoginPath('/repos', 0)).toBe('/repos');
    expect(resolvePostLoginPath('https://evil.example.com', 0)).toBe('/onboarding');
    expect(resolvePostLoginPath('//evil.example.com', 0)).toBe('/onboarding');
    expect(resolvePostLoginPath('/a', 0)).toBe('/a');

    // 화면에서도 외부 주소를 넣어도 홈(또는 판정 결과)으로 간다.
    stubFetch({ items: [], count: 0 });
    searchParamsStub.next = 'https://evil.example.com';
    render(<LoginPage />);
    await submitLogin();
    await waitFor(() => expect(pushMock).not.toHaveBeenCalledWith('https://evil.example.com'));
    expect(pushMock).toHaveBeenCalledWith('/onboarding');
  });
});