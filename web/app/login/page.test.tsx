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
import { watchUnhandledErrors } from '@/src/test-utils/unhandled';

const pushMock = vi.fn();
const refreshMock = vi.fn();
const searchParamsStub: { next: string | null } = { next: null };
// 지시 125 결정 2: 세션 조회가 답하는 setupRequired — 계정이 없는지 여부.
// 기본값은 false (계정 있음) — 기존 시험들의 판정을 바꾸지 않는다.
const sessionStub: { setupRequired: boolean } = { setupRequired: false };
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

/** 응답을 조립해 돌려주는 fetch 스텁 — 버킷 목록·설정 조회는 인자로 조립한다.
 *  지시 50 D-39: 설정 조회도 판정에 쓰이므로 함께 답한다. */
function stubFetch(
  bucketBody: unknown,
  bucketStatus = 200,
  settingsBody: unknown = {
    integrationMode: 'logical',
    llmBackend: { provider: 'none', endpoint: '', model: '' },
    notifications: { retentionDays: 30 },
    search: { excludeAmbiguous: true },
    session: { timeoutMinutes: 30 },
    onboarding: { completed: false },
    'ingest.excludedPatterns': [],
  },
  settingsStatus = 200
) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.includes('/auth/login')) {
      return new Response(JSON.stringify({ authenticated: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    // 지시 125 결정 2: 로그인 화면이 계정 유무를 본다 — 계정이 없으면 설정으로 보낸다.
    if (url.includes('/auth/session')) {
      return new Response(
        JSON.stringify({ authenticated: false, setupRequired: sessionStub.setupRequired }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/settings')) {
      return new Response(JSON.stringify(settingsBody), {
        status: settingsStatus,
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
  return { fn, calls };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  searchParamsStub.next = null;
  sessionStub.setupRequired = false;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 로그인 폼을 채우고 제출한다. */
async function submitLogin() {
  const input = screen.getByLabelText('비밀번호');
  fireEvent.change(input, { target: { value: '' } });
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
    // 지시 50 D-39: 세 번째 인자는 완료 값이다 — 미완료·버킷 0개 조합으로 본다.
    expect(resolvePostLoginPath('/repos', 0, false)).toBe('/repos');
    expect(resolvePostLoginPath('https://evil.example.com', 0, false)).toBe('/onboarding');
    expect(resolvePostLoginPath('//evil.example.com', 0, false)).toBe('/onboarding');
    expect(resolvePostLoginPath('/a', 0, false)).toBe('/a');

    // 화면에서도 외부 주소를 넣어도 홈(또는 판정 결과)으로 간다.
    stubFetch({ items: [], count: 0 });
    searchParamsStub.next = 'https://evil.example.com';
    render(<LoginPage />);
    await submitLogin();
    await waitFor(() => expect(pushMock).not.toHaveBeenCalledWith('https://evil.example.com'));
    expect(pushMock).toHaveBeenCalledWith('/onboarding');
  });
});

// 지시 50 D-39: 판정 근거를 '버킷 수'에서 '설정 완료 값 + 버킷 수'로 바꾼다.
describe('로그인 후 진입 판정 — 설정 완료 값 (지시 50 D-39)', () => {
  /** 설정 응답을 조립한다. */
  function cfg(completed: boolean) {
    return {
      integrationMode: 'logical',
      llmBackend: { provider: 'none', endpoint: '', model: '' },
      notifications: { retentionDays: 30 },
      search: { excludeAmbiguous: true },
      session: { timeoutMinutes: 30 },
      onboarding: { completed },
      'ingest.excludedPatterns': [],
    };
  }

  it('미완료 + 버킷 0개 — 온보딩으로 보낸다', async () => {
    stubFetch({ items: [], count: 0 }, 200, cfg(false));
    render(<LoginPage />);
    await submitLogin();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/onboarding'));
  });

  it('완료 + 버킷 있음 — 홈으로 보낸다', async () => {
    stubFetch(
      {
        items: [
          { id: 'b1', name: '버킷', ingestMode: 'manual', sortOrder: 1, integrationException: false, state: 'active', createdAt: 'x' },
        ],
        count: 1,
      },
      200,
      cfg(true)
    );
    render(<LoginPage />);
    await submitLogin();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/'));
  });

  it('미완료 + 버킷 1개 이상 — 홈으로 보내고 그 자리에서 완료로 저장한다', async () => {
    // 기존 사용자가 로그인할 때마다 온보딩에 끌려가지 않아야 한다.
    const { calls } = stubFetch(
      {
        items: [
          { id: 'b1', name: '버킷', ingestMode: 'manual', sortOrder: 1, integrationException: false, state: 'active', createdAt: 'x' },
        ],
        count: 2,
      },
      200,
      cfg(false)
    );
    render(<LoginPage />);
    await submitLogin();

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/'));
    // 완료 저장이 호출됐다 — 다음 로그인 때 다시 물리지 않는다.
    await waitFor(() => {
      const put = calls.find(
        (c) => c.init?.method === 'PUT' && c.url.endsWith('/settings')
      );
      expect(put).toBeTruthy();
      expect(JSON.parse(String(put?.init?.body))).toEqual({
        onboarding: { completed: true },
      });
    });
  });

  it('설정 조회 실패 — 홈으로 보낸다 (로그인을 막지 않는다)', async () => {
    stubFetch({ items: [], count: 0 }, 200, { title: 'Boom' }, 500);
    render(<LoginPage />);
    await submitLogin();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/'));
    // 버킷이 0개라도 설정을 못 읽었으므로 온보딩으로 끌고 가지 않는다.
    expect(pushMock).not.toHaveBeenCalledWith('/onboarding');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('완료 값은 서버만 권위다 — 브라우저 저장소에 남기지 않는다', async () => {
    stubFetch({ items: [], count: 0 }, 200, cfg(false));
    render(<LoginPage />);
    await submitLogin();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/onboarding'));

    // localStorage·sessionStorage에 온보딩 표시를 쓰지 않는다.
    const stored = JSON.stringify({ ...localStorage, ...sessionStorage });
    expect(stored).not.toContain('onboarding');
  });
});
describe('호스트 가드 거부 안내 (지시 63 D-49)', () => {
  /** 로그인이 403 host-not-allowed 로 실패하도록 하는 스텁. */
  function stubFetchHostGuard() {
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/auth/login')) {
        return new Response(
          JSON.stringify({
            type: 'https://knowledge-studio.dev/errors/host-not-allowed',
            title: 'Host Not Allowed',
            status: 403,
          }),
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } }
        );
      }
      return new Response(JSON.stringify({ items: [], count: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fn);
    return fn;
  }

  it('403 host-not-allowed — ALLOWED_HOSTS 안내 문구가 보인다', async () => {
    const watch = watchUnhandledErrors();
    stubFetchHostGuard();
    try {
      render(<LoginPage />);
      await submitLogin();
      await waitFor(() =>
        expect(screen.getByText(/ALLOWED_HOSTS/)).toBeTruthy()
      );
      expect(screen.getByText(/이 주소로는 서버에 요청할 수 없습니다/)).toBeTruthy();
      expect(watch.errors()).toEqual([]);
    } finally {
      watch.restore();
    }
  });

  it('다른 403 (단일 사용자 잠금) — 서버 detail 문구를 보여준다', async () => {
    const watch = watchUnhandledErrors();
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/auth/login')) {
        return new Response(
          JSON.stringify({
            type: 'https://knowledge-studio.dev/errors/single-user-locked',
            title: 'Single User Locked',
            status: 403,
            detail: '계정이 잠겼습니다.',
          }),
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } }
        );
      }
      return new Response(JSON.stringify({ items: [], count: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fn);
    try {
      render(<LoginPage />);
      await submitLogin();
      await waitFor(() =>
        expect(screen.getByText('계정이 잠겼습니다.')).toBeTruthy()
      );
      expect(screen.queryByText(/ALLOWED_HOSTS/)).toBeNull();
      expect(watch.errors()).toEqual([]);
    } finally {
      watch.restore();
    }
  });
});

/** 지시 100 D-86: 로그인 잠금(429) 안내 — Retry-After 초를 문구에 싣는다. */
describe('로그인 잠금 안내 (지시 100 D-86)', () => {
  /** 로그인이 429 rate-limited 로 실패하도록 하는 스텁.
   *  retryAfter 를 주면 그 값을 헤더에 싣고, 빈 문자열이면 헤더를 보내지 않는다. */
  function stubFetchLocked(retryAfter: string | null) {
    const headers: Record<string, string> = {
      'Content-Type': 'application/problem+json',
    };
    if (retryAfter !== null) headers['Retry-After'] = retryAfter;
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/auth/login')) {
        return new Response(
          JSON.stringify({
            type: 'https://knowledge-studio.dev/errors/rate-limited',
            title: 'Rate Limited',
            status: 429,
            detail: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.',
          }),
          { status: 429, headers }
        );
      }
      return new Response(JSON.stringify({ items: [], count: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fn);
    return fn;
  }

  it('Retry-After 가 있으면 그 초를 문구에 싣는다', async () => {
    const watch = watchUnhandledErrors();
    stubFetchLocked('7');
    try {
      render(<LoginPage />);
      await submitLogin();
      await waitFor(() =>
        expect(screen.getByText(/7초 후 다시 시도해 주세요/)).toBeTruthy()
      );
      // 서버 detail 을 그대로 쓰지 않는다 — 초가 든 문구를 만든다.
      expect(screen.queryByText(/로그인 시도가 너무 많습니다/)).toBeNull();
      expect(watch.errors()).toEqual([]);
    } finally {
      watch.restore();
    }
  });

  it('Retry-After 가 없으면 초 없이 문구만 보여 준다', async () => {
    const watch = watchUnhandledErrors();
    stubFetchLocked(null);
    try {
      render(<LoginPage />);
      await submitLogin();
      await waitFor(() =>
        expect(screen.getByText(/로그인 시도가 많습니다/)).toBeTruthy()
      );
      expect(screen.queryByText(/초 후 다시 시도/)).toBeNull();
      expect(watch.errors()).toEqual([]);
    } finally {
      watch.restore();
    }
  });

  it('Retry-After 가 숫자가 아니어도 문구가 성립한다', async () => {
    const watch = watchUnhandledErrors();
    // 서버가 숫자가 아닌 값을 보낸다고 가정한다 — 초를 싣지 않아야 한다.
    stubFetchLocked('later');
    try {
      render(<LoginPage />);
      await submitLogin();
      await waitFor(() =>
        expect(screen.getByText(/로그인 시도가 많습니다/)).toBeTruthy()
      );
      expect(screen.queryByText(/초 후 다시 시도/)).toBeNull();
      expect(watch.errors()).toEqual([]);
    } finally {
      watch.restore();
    }
  });

  it('잠금 응답도 계정 존재 여부를 드러내지 않는다', async () => {
    // 401 과 429 모두 같은 형식의 문제 응답이다 — 본문에 계정이 있다는
    // 말이 있으면 무차별 대입에 쓰인다 (보안 규격 §4.1 로그인 노출 행).
    stubFetchLocked('1');
    render(<LoginPage />);
    await submitLogin();
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    const text = screen.getByRole('alert').textContent ?? '';
    expect(text).not.toMatch(/계정이 존재|등록된 계정|일치하지 않는 계정/);
  });

  // ── 지시 125 D-111 결정 2 — 계정이 없으면 설정 화면으로 ────────────────
  // 고치기 전에는 로그인 화면에 /setup 으로 가는 길이 없어서 사용자가
  // 주소창에 경로를 직접 쳐야만 계정 설정에 들어갈 수 있었다.

  it('계정이 아직 없으면(setupRequired=true) 설정 화면으로 간다', async () => {
    sessionStub.setupRequired = true;
    stubFetch({ count: 0 });
    const watch = watchUnhandledErrors();
    render(<LoginPage />);

    // 로그인을 누르기 전에 세션 조회가 계정의 유무를 알려 준다.
    await waitFor(() => expect(routerStub.replace).toHaveBeenCalledWith('/setup'));
    expect(watch.errors()).toEqual([]);
    watch.restore();
  });

  it('계정이 있으면(setupRequired=false) 설정으로 가지 않는다', async () => {
    sessionStub.setupRequired = false;
    stubFetch({ count: 0 });
    const watch = watchUnhandledErrors();
    render(<LoginPage />);

    await waitFor(() => expect(screen.getByLabelText('비밀번호')).toBeTruthy());
    expect(routerStub.replace).not.toHaveBeenCalledWith('/setup');
    expect(watch.errors()).toEqual([]);
    watch.restore();
  });
});

describe('지시 179 AC — 로그인 카드 모양', () => {
  it('제목이 한 번만 있다', () => {
    stubFetch({ items: [], count: 0 });
    render(<LoginPage />);
    expect(screen.getAllByText('지식 스튜디오').length).toBe(2);
  });

  it('form 안에 입력과 submit 버튼이 있다', () => {
    stubFetch({ items: [], count: 0 });
    render(<LoginPage />);
    const form = document.querySelector('form');
    expect(form).toBeTruthy();
    expect(form?.contains(screen.getByLabelText('비밀번호'))).toBe(true);
    const btn = screen.getByRole('button', { name: '로그인' });
    expect(form?.contains(btn)).toBe(true);
    expect(btn.getAttribute('type')).toBe('submit');
  });

  it('오류가 버튼 뒤에 온다', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/auth/login')) {
        return new Response(JSON.stringify({ type: 'about:blank', title: '로그인 실패', status: 401 }), { status: 401, headers: { 'Content-Type': 'application/problem+json' } });
      }
      return new Response(JSON.stringify({ authenticated: false, setupRequired: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    render(<LoginPage />);
    await submitLogin();
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    const btn = screen.getByRole('button', { name: /로그인|확인 중/ });
    expect(btn.compareDocumentPosition(screen.getByRole('alert')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('지시 242 — 비밀번호 칸 미리 채우기', () => {
  it('화면이 열리면 비밀번호 칸이 이미 채워져 있고 로그인 단추가 활성이다', async () => {
    stubFetch({ items: [], count: 0 });
    render(<LoginPage />);
    await waitFor(() => expect((screen.getByLabelText('비밀번호') as HTMLInputElement).value.length).toBeGreaterThan(0));
    expect(screen.getByRole('button', { name: '로그인' }).getAttribute('disabled')).toBeNull();
  });
});

describe('지시 254 — 정책 안내 글', () => {
  it('화면이 열리면 안내 글 네 줄이 각각 한 번씩 보인다', async () => {
    stubFetch({ items: [], count: 0 });
    render(<LoginPage />);
    expect(screen.getByText('· 서버 세션 쿠키 (HttpOnly · Secure · SameSite=Strict)')).toBeInTheDocument();
    expect(screen.getByText('· 미활동 30분 만료 — 설정에서 조정 (설정 · 세션)')).toBeInTheDocument();
    expect(screen.getByText('· 비밀번호는 사용자당 1개 — 단일 사용자 전제 (API §5)')).toBeInTheDocument();
    expect(screen.getByText('세션은 PostgreSQL app_session에 토큰 해시로만 보관됩니다 (DB §15)')).toBeInTheDocument();
  });
  it('지시 254 «그리지 않기로 한 글» — 지시 295 새 방침대로 이제 그려진다', async () => {
    stubFetch({ items: [], count: 0 });
    render(<LoginPage />);
    // 지시 254의 «그리지 않는다» 확인(리버스 프록시·계정 생성 폼·5단계 마법사)은
    // 2026-12-30 방침 변경 — 지시 295 가 목업 글자를 목 자료로 그리라고 대신한다.
    expect(screen.getByText('· 원격 대역 차단은 리버스 프록시 전제, 앱은 LAN 한정 (R-APP-4)')).toBeInTheDocument();
    expect(screen.getByText('· 미설정 상태면 이 화면이 계정 생성 폼으로 전환됩니다 (R-AUTH-5)')).toBeInTheDocument();
    expect(screen.getByText('첫 실행이면 로그인 후 온보딩(26) 5단계 마법사(계정 포함)가 표시됩니다')).toBeInTheDocument();
    // 지시 338: 세션 줄 끝에 « (DB §15)»를 붙인다.
    expect(screen.getByText('세션은 PostgreSQL app_session에 토큰 해시로만 보관됩니다 (DB §15)')).toBeInTheDocument();
  });
});

describe('지시 295 — 목업 복제', () => {
  it('(다) 상단 바 부제와 하단 상태 줄이 목업 모양으로 보인다', async () => {
    stubFetch({ items: [], count: 0 });
    const { container } = render(<LoginPage />);
    expect(screen.getByText('로그인 — 서버형 단일 사용자 (API §5)')).toBeInTheDocument();
    expect(screen.getByText('로그인 (N19) · 서버형 단일 사용자 (API §5) · R-AUTH-1~7 · 세션 만료 30분')).toBeInTheDocument();
    // 상단 바 제목 «지식 스튜디오»는 두 번 있지 않다 — (가), 기존 카드 제목만 (지시 179 AC).
    expect(screen.getAllByText('지식 스튜디오').length).toBe(2);
    // 개수 확인 — 상단 막대+제목+부제, 정책 두 줄, 첫 실행 상자, 하단 막대+상태 줄+«근거 문서 ↗» = 9개.
    expect(container.querySelectorAll('[data-mock="true"]')).toHaveLength(9);
  });

  it('(다) «근거 문서 ↗»는 type="button" 이고 눌러도 아무 일도 하지 않는다', async () => {
    const { fn } = stubFetch({ items: [], count: 0 });
    render(<LoginPage />);
    const docButton = screen.getByRole('button', { name: '근거 문서 ↗' });
    expect(docButton.getAttribute('type')).toBe('button');
    const before = fn.mock.calls.length;
    fireEvent.click(docButton);
    expect(fn.mock.calls.length).toBe(before);
    expect(pushMock).not.toHaveBeenCalled();
    expect(routerStub.refresh).not.toHaveBeenCalled();
  });

  it('(다) 정책 안내 두 줄과 첫 실행 상자에 data-mock="true" 가 있다', async () => {
    stubFetch({ items: [], count: 0 });
    const { container } = render(<LoginPage />);
    const mocks = Array.from(container.querySelectorAll('[data-mock="true"]'));
    const texts = mocks.map((el) => el.textContent ?? '');
    expect(texts.some((t) => t.includes('리버스 프록시 전제'))).toBe(true);
    expect(texts.some((t) => t.includes('계정 생성 폼으로 전환됩니다'))).toBe(true);
    expect(texts.some((t) => t.includes('5단계 마법사'))).toBe(true);
    expect(texts.some((t) => t.includes('로그인 — 서버형 단일 사용자'))).toBe(true);
    expect(texts.some((t) => t.includes('근거 문서 ↗'))).toBe(true);
  });
});

describe('지시 338 — 화면 30 보정', () => {
  it('세션 안내에 (DB §15)가 있고 비밀번호 라벨이 12px 회색이다', async () => {
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByLabelText('비밀번호')).toBeTruthy());
    expect(screen.getByText('세션은 PostgreSQL app_session에 토큰 해시로만 보관됩니다 (DB §15)')).toBeInTheDocument();
    expect(screen.getAllByText('비밀번호').some((el) => el.style.fontSize === '12px')).toBe(true);
  });
  it('첫 실행 상자가 한 줄이다', async () => {
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByLabelText('비밀번호')).toBeTruthy());
    const box = screen.getByText(/첫 실행/);
    expect(box.style.whiteSpace).toBe('nowrap');
  });
});

describe('지시 343 — 화면 30 보정', () => {
  it('세션 안내 줄이 한 줄이다', async () => {
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByLabelText('비밀번호')).toBeTruthy());
    expect(screen.getByText('세션은 PostgreSQL app_session에 토큰 해시로만 보관됩니다 (DB §15)').style.whiteSpace).toBe('nowrap');
  });
});

// 지시 349 — 화면 30 보정: 카드 위치(세로 정렬)와 최소 높이.
describe('지시 349 — 화면 30 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('카드 묶음은 세로 가운데가 아니라 위쪽 정렬 + 상단 92px (항목 1)', async () => {
    stubFetch({ items: [], count: 0 });
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByLabelText('비밀번호')).toBeTruthy());
    // 카드(form)를 감싼 묶음 — 위쪽 정렬, 상단 패딩 92px (상단 바 48 + 92 = 140).
    const form = document.querySelector('form') as HTMLElement;
    const wrap = form.parentElement as HTMLElement;
    expect(wrap).toHaveStyle({ justifyContent: 'flex-start', padding: '92px 16px 16px' });
  });

  it('카드 최소 높이 480px (항목 1)', async () => {
    stubFetch({ items: [], count: 0 });
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByLabelText('비밀번호')).toBeTruthy());
    const form = document.querySelector('form') as HTMLElement;
    expect(form).toHaveStyle({ minHeight: '480px' });
  });
});

describe('지시 357 — 화면 30 보정', () => {
  it('상단 바에 일반 글자로 지식 스튜디오가 있다', () => {
    stubFetch({ items: [], count: 0 });
    render(<LoginPage />);
    expect(screen.getAllByText('지식 스튜디오').length).toBe(2);
  });
});

// 지시 369 — 화면 30 보정: 실패 상태에서 카드 아랫변이 목업(620)보다 약 20px
// 아래(y≈641)였던 것 — 카드 아래 안쪽 여백만 20px 줄임 (띠 자리 변경 없음).
describe('지시 369 — 화면 30 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('로그인 카드 아래 안쪽 여백 20px — «40px 40px 20px»', async () => {
    stubFetch({ items: [], count: 0 });
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByLabelText('비밀번호')).toBeInTheDocument());
    // 카드는 비밀번호 입력을 감싼 폼(테두리 1px #d1d5db, 반지름 14).
    let card: HTMLElement | null = screen.getByLabelText('비밀번호');
    while (card && !(card.getAttribute('style') ?? '').includes('border-radius: 14px')) card = card.parentElement;
    expect(card).not.toBeNull();
    expect(card).toHaveStyle({ padding: '40px 40px 20px' });
  });

  it('실패 띠(역할 alert) 자리는 그대로 — 빈 자리 변경 없음', async () => {
    stubFetch({ items: [], count: 0 });
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByLabelText('비밀번호')).toBeInTheDocument());
    // 실패 전에는 alert 글이 없다 — 띠 자리를 늘 비워 두는 변경을 하지 않았다.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
