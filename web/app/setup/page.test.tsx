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
/** 지시 125 결정 3: 서버 검사와 같은 8자 경계 — 화면 검사는 보조다. */
const SHORT_PASSWORD = 'test-12'; // 8자 미만 (7자)
const LONG_PASSWORD = 'test-123'; // 8자

/** 지시 125: 세션 조회를 답게 하는 스텁 설치 — setupRequired 값만 조립한다.
 *  설정 화면은 이미 계정이 있으면(SetupRequired=false) 로그인으로 보낸다. */
function stubSession(setupRequired: boolean) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/auth/session')) {
      return new Response(
        JSON.stringify({ authenticated: false, setupRequired }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    for (const [path, res] of Object.entries(setupRoutes)) {
      if (url.includes(path)) {
        return new Response(res.body ? JSON.stringify(res.body) : null, {
          status: res.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    return new Response(
      JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }),
      { status: 404, headers: { 'Content-Type': 'application/json' } },
    );
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

/** 계정 설정 응답 스텁 — 시험마다 바꾼다. */
let setupRoutes: Record<string, { status: number; body?: unknown }> = {};

/** fetch 스텁 — POST /auth/setup만 받아본다. 지시 125: 세션 조회도 함께 답한다. */
function stubFetch(routes: Record<string, { status: number; body?: unknown }>) {
  setupRoutes = routes;
  const calls: string[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    // 지시 125 결정 2: 화면이 '계정이 아직 없다'고 알아야 이 자리에 머문다.
    // 기본값은 true — 계정 설정 동작을 보는 시험들이 그대로 쓸 수 있게 한다.
    // 이미 계정이 있는 경우(false)는 아래 별도 시험이 본다.
    if (url.includes('/auth/session')) {
      return new Response(
        JSON.stringify({ authenticated: false, setupRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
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

  // ── 지시 125 D-111 결정 3 — 실패 사유 표시·8자 안내 ──────────────────────

  it('400 의 detail 을 그대로 보여 준다 (비밀번호가 짧을 때)', async () => {
    // 서버 실측: 비밀번호 8자 미만 → 400 + detail '비밀번호는 8자 이상이어야 합니다.'
    // 고치기 전에는 이 문구가 화면에 안 나오고 '계정 설정에 실패했습니다.' 만 떴다.
    stubFetch({
      '/auth/setup': {
        status: 400,
        body: {
          type: 'https://knowledge-studio.dev/errors/validation-failed',
          title: 'Validation Failed',
          status: 400,
          detail: '비밀번호는 8자 이상이어야 합니다.',
        },
      },
    });
    const watch = watchUnhandledErrors();
    render(<OnboardingPage />);

    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: SHORT_PASSWORD } });
    fireEvent.change(screen.getByLabelText('비밀번호 확인'), { target: { value: SHORT_PASSWORD } });
    fireEvent.click(screen.getByText('계정 설정'));

    await waitFor(() =>
      expect(screen.getByText('비밀번호는 8자 이상이어야 합니다.')).toBeInTheDocument(),
    );
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('비밀번호 아래에 8자 이상 안내 문구가 있다', () => {
    stubFetch({ '/auth/setup': { status: 201 } });
    render(<OnboardingPage />);
    expect(screen.getByText(/8자 이상/)).toBeInTheDocument();
  });

  it('비밀번호가 8자 미만이면 설정 버튼을 누를 수 없다', async () => {
    stubFetch({ '/auth/setup': { status: 201 } });
    render(<OnboardingPage />);

    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: SHORT_PASSWORD } });
    fireEvent.change(screen.getByLabelText('비밀번호 확인'), { target: { value: SHORT_PASSWORD } });
    const setupButton = () => screen.getByText('계정 설정').closest('button');
    await waitFor(() => expect(setupButton()?.getAttribute('aria-disabled')).toBe('true'));
  });

  it('비밀번호가 8자이면 설정 버튼을 누를 수 있다', async () => {
    stubFetch({ '/auth/setup': { status: 201 } });
    render(<OnboardingPage />);

    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: LONG_PASSWORD } });
    fireEvent.change(screen.getByLabelText('비밀번호 확인'), { target: { value: LONG_PASSWORD } });
    const setupButton = () => screen.getByText('계정 설정').closest('button');
    await waitFor(() =>
      expect(setupButton()?.getAttribute('aria-disabled')).not.toBe('true'),
    );
  });

  // ── 지시 125 결정 2 — 이미 계정이 있으면 로그인으로 ─────────────────────

  it('계정이 이미 있으면(SetupRequired=false) 로그인으로 간다', async () => {
    setupRoutes = { '/auth/setup': { status: 409 } };
    stubSession(false);
    const watch = watchUnhandledErrors();
    render(<OnboardingPage />);

    // 세션 조회가 끝날 때까지 기다린 뒤 이동을 확인한다.
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/login'));
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('계정이 아직 없으면(SetupRequired=true) 설정 화면에 머문다', async () => {
    setupRoutes = { '/auth/setup': { status: 201 } };
    stubSession(true);
    const watch = watchUnhandledErrors();
    render(<OnboardingPage />);

    // 로그인으로 가지 않는다 — 이 화면이 계정 설정 자리다.
    await waitFor(() => expect(screen.getByText('지식 스튜디오 시작하기')).toBeInTheDocument());
    expect(replaceMock).not.toHaveBeenCalledWith('/login');
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });
});
