/**
 * 온보딩 화면 컴포넌트 테스트 (지시 61 B2).
 * 계정 설정 동작을 검증한다. fetch는 전부 가짜.
 * 주의: 비밀번호 값은 테스트 출력·스냅숏에 남기면 안 된다 — 가짜 값만 쓴다.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import OnboardingPage from './page';
import { fatalErrors, watchUnhandledErrors } from '@/src/test-utils/unhandled';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** 가짜 비밀번호 — 실제 값을 출력·스냅숏에 남기지 않는다. */
const FAKE_PASSWORD = 'test-pw-000';

/** fetch 스텁 — POST /auth/setup만 받아본다. */
function stubFetch(routes: Record<string, { status: number; body?: unknown }>) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    for (const [path, res] of Object.entries(routes)) {
      if (url.includes(path)) {
        return new Response(res.body ? JSON.stringify(res.body) : null, {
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
  return { fn, calls };
}

describe('온보딩 화면', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    replaceMock.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('비밀번호가 같으면 계정 설정 후 로그인으로 이동한다', async () => {
    const { calls } = stubFetch({ '/auth/setup': { status: 201 } });
    const watch = watchUnhandledErrors();
    render(<OnboardingPage />);

    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: FAKE_PASSWORD } });
    fireEvent.change(screen.getByLabelText('비밀번호 확인'), { target: { value: FAKE_PASSWORD } });
    const setupButton = () => screen.getByText('계정 설정').closest('button');
    await waitFor(() => expect(setupButton()?.getAttribute('aria-disabled')).not.toBe('true'));
    fireEvent.click(screen.getByText('계정 설정'));

    await waitFor(() => expect(calls.filter((c) => c.includes('/auth/setup'))).toHaveLength(1));
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/login'));
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('비밀번호가 다르면 설정 버튼을 누를 수 없다', async () => {
    stubFetch({ '/auth/setup': { status: 201 } });
    render(<OnboardingPage />);

    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: FAKE_PASSWORD } });
    fireEvent.change(screen.getByLabelText('비밀번호 확인'), { target: { value: 'different' } });
    const setupButton = () => screen.getByText('계정 설정').closest('button');
    expect(setupButton()?.getAttribute('aria-disabled')).toBe('true');
  });

  it('계정이 이미 있으면(409) 안내 문구를 보인다', async () => {
    stubFetch({ '/auth/setup': { status: 409, body: { type: 'about:blank', title: 'Conflict', status: 409 } } });
    const watch = watchUnhandledErrors();
    render(<OnboardingPage />);

    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: FAKE_PASSWORD } });
    fireEvent.change(screen.getByLabelText('비밀번호 확인'), { target: { value: FAKE_PASSWORD } });
    fireEvent.click(screen.getByText('계정 설정'));

    await waitFor(() =>
      expect(screen.getByText('계정이 이미 설정되어 있습니다. 로그인하세요.')).toBeInTheDocument(),
    );
    expect(replaceMock).not.toHaveBeenCalled();
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('서버 오류(500)에서 죽지 않고 오류 문구를 보인다', async () => {
    stubFetch({ '/auth/setup': { status: 500, body: { type: 'about:blank', title: 'Error', status: 500 } } });
    const watch = watchUnhandledErrors();
    render(<OnboardingPage />);

    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: FAKE_PASSWORD } });
    fireEvent.change(screen.getByLabelText('비밀번호 확인'), { target: { value: FAKE_PASSWORD } });
    fireEvent.click(screen.getByText('계정 설정'));

    await waitFor(() =>
      expect(screen.getByText('계정 설정에 실패했습니다.')).toBeInTheDocument(),
    );
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });
});
