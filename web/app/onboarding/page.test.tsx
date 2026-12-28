/**
 * 온보딩 마법사 화면 테스트 (지시 40 D-32).
 * 단계 이동 / 각 단계의 API 호출 경로·본문 / 건너뛰기 / 오류 안내 /
 * 연결 확인 성공·실패 / ⑤ 성공 뒤 홈 이동 / 미로그인 시 로그인 이동 /
 * 비밀값이 저장소에 남지 않음을 검증한다.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import OnboardingWizardPage from './page';

const replaceMock = vi.fn();
const pushMock = vi.fn();
const routerStub = { replace: replaceMock, push: pushMock, refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));
// next/link 는 단순 앵커로 대체한다.
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

/** 응답을 조립해 돌려주고 호출을 기록하는 fetch 스텁. */
function stubFetch(
  routes: Array<{ match: (url: string, init?: RequestInit) => boolean; body: unknown; status?: number }>,
) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    for (const r of routes) {
      if (r.match(url, init)) {
        return new Response(JSON.stringify(r.body), {
          status: r.status ?? 200,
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

/** 공통 라우트 — 인증됨 + 워크스페이스 조회 + 설정 저장 성공.
 *  지시 49 P2: 첫 번째 인자는 가장 먼저(matcher 가 먼저) 시도할 라우트다 —
 *  기본 워크스페이스 응답을 덮어써야 하므로 앞에 둔다. */
function baseRoutes(
  extra: Array<{ match: (url: string, init?: RequestInit) => boolean; body: unknown; status?: number }> = [],
) {
  const fixed = [
    { match: (u: string) => u.includes('/auth/session'), body: { authenticated: true, sessionId: 's1', expiresAt: 'x' } },
    { match: (u: string) => u.endsWith('/workspace'), body: { id: 'ws-1', name: '내 워크스페이스', integrationMode: 'logical' } },
    // ④→⑤ 단계 이동 시 PUT /settings 가 성공해야 한다 (지시 40 기본 라우트).
    { match: (u: string, init?: RequestInit) => u.endsWith('/settings') && init?.method === 'PUT', body: { updated: 3 } },
  ];
  return [...extra, ...fixed];
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('온보딩 마법사 (지시 40)', () => {
  it('② 워크스페이스 단계가 처음 열린다 — 현재 이름을 읽어 온다', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() =>
      expect(screen.getByLabelText('워크스페이스 이름')).toHaveValue('내 워크스페이스'),
    );
    // 단계 라벨 + 단계 본문에 모두 '워크스페이스' 문구가 있다.
    expect(screen.getAllByText('워크스페이스').length).toBeGreaterThanOrEqual(1);
  });

  it('② 다음 — PATCH /workspace 가 이름 본문으로 나가고 ③으로 간다', async () => {
    const { calls } = stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByLabelText('워크스페이스 이름')).toBeInTheDocument());

    const input = screen.getByLabelText('워크스페이스 이름') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '새 워크스페이스' } });
    fireEvent.click(screen.getByText('다음 — 스토어 초기화'));

    await waitFor(() => {
      const patch = calls.find(
        (c) => c.init?.method === 'PATCH' && c.url.endsWith('/workspace'),
      );
      expect(patch).toBeTruthy();
      expect(JSON.parse(String(patch?.init?.body))).toEqual({ name: '새 워크스페이스' });
    });
    // ③ 스토어 초기화 단계로 이동 — '다음 — LLM 백엔드' 버튼이 ③의 신호다.
    await waitFor(() =>
      expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument(),
    );
  });

  // 지시 49 P2: 서버가 이름 필드를 생략해도 마법사가 죽지 않는다.
  it('이름 없는 워크스페이스 응답에도 ②가 렌더링되고 빈 이름으로 다음을 누르면 안내만 한다 (지시 49 P2)', async () => {
    const { calls } = stubFetch(
      baseRoutes([
        // name 필드 자체가 없는 응답 — 서버가 빈 이름을 생략하는 경우.
        { match: (u, init) => u.endsWith('/workspace') && init?.method !== 'PATCH', body: { id: 'ws-1', integrationMode: 'logical' } },
      ]),
    );
    render(<OnboardingWizardPage />);

    // 화면이 살아 있다 — 이름 칸이 빈 값으로 보인다.
    await waitFor(() => expect(screen.getByLabelText('워크스페이스 이름')).toHaveValue(''));

    // 빈 이름으로 '다음'을 눌러도 저장 호출 없이 안내만 나온다.
    fireEvent.click(screen.getByText('다음 — 스토어 초기화'));
    await waitFor(() =>
      expect(screen.getByText('워크스페이스 이름을 입력하거나 건너뛰세요.')).toBeInTheDocument(),
    );
    expect(calls.filter((c) => c.init?.method === 'PATCH')).toHaveLength(0);
  });

  it('② 건너뛰기 — 저장 호출 없이 ③으로 간다', async () => {
    const { calls } = stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());

    fireEvent.click(screen.getByText('건너뛰기'));

    const patch = calls.filter((c) => c.init?.method === 'PATCH');
    expect(patch).toHaveLength(0);
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
  });

  it('③ 스토어 초기화 — 버킷 0개면 안내만 되고 초기화 호출을 하지 않는다', async () => {
    const { calls } = stubFetch(
      baseRoutes([
        { match: (u) => u.includes('/buckets') && !u.includes('/ingest'), body: { items: [], count: 0 } },
      ]),
    );
    render(<OnboardingWizardPage />);
    // 2→3 단계로 이동.
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기'));

    await waitFor(() =>
      expect(
        screen.getByText(/첫 버킷을 만들면 스토어가 함께 만들어집니다/),
      ).toBeInTheDocument(),
    );
    // 서버에 없는 '초기화 실행' 동작은 호출하지 않는다.
    const initCalls = calls.filter(
      (c) => c.init?.method === 'POST' && (c.url.includes('/init') || c.url.includes('/stores')),
    );
    expect(initCalls).toHaveLength(0);
  });

  it('④ LLM 저장 — PUT /settings 에 프로바이더·엔드포인트·모델 본문', async () => {
    const { calls } = stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    // 2→3→4 단계로 이동 (스토어·LLM 전 단계 건너뛰기).
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기'));
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — LLM 백엔드'));

    await waitFor(() => expect(screen.getByLabelText('엔드포인트')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('엔드포인트'), { target: { value: 'http://localhost:11434' } });
    fireEvent.change(screen.getByLabelText('모델'), { target: { value: 'qwen2.5:14b' } });
    fireEvent.click(screen.getByText('다음 — 첫 버킷'));

    await waitFor(() => {
      const put = calls.find(
        (c) => c.init?.method === 'PUT' && c.url.endsWith('/settings'),
      );
      expect(put).toBeTruthy();
      const body = JSON.parse(String(put?.init?.body));
      expect(body.llmBackend).toEqual({
        provider: 'ollama',
        endpoint: 'http://localhost:11434',
        model: 'qwen2.5:14b',
      });
    });
  });

  it('④ 연결 확인 — 성공/실패 모두 결과를 표시하고 주소를 저장소에 남기지 않는다', async () => {
    stubFetch(
      baseRoutes([
        {
          match: (u) => u.includes('/settings/llm-backend/test'),
          body: { provider: 'ollama', endpoint: 'http://localhost:11434', reachable: true },
        },
      ]),
    );
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기'));
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — LLM 백엔드'));

    await waitFor(() => expect(screen.getByText('연결 확인')).toBeInTheDocument());
    fireEvent.click(screen.getByText('연결 확인'));

    await waitFor(() => expect(screen.getByText('연결됩니다.')).toBeInTheDocument());
    // 비밀값 금지 — 브라우저 저장소에 엔드포인트가 남지 않는다.
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    fireEvent.click(screen.getByText('연결 확인'));
    await waitFor(() => expect(setItemSpy).not.toHaveBeenCalled());
  });

  it('⑤ 버킷 만들기 — POST /buckets 후 홈으로 이동한다', async () => {
    const { calls } = stubFetch(
      baseRoutes([
        // 버킷 생성 성공 — 목록 조회(/buckets)와 구분해 생성만 매칭한다.
        {
          match: (u, init) => u.endsWith('/buckets') && init?.method === 'POST',
          body: { id: 'bkt-1', name: '코드 / 프로젝트', ingestMode: 'manual', sortOrder: 0, integrationException: false, state: 'active', createdAt: 'x' },
        },
      ]),
    );
    render(<OnboardingWizardPage />);
    // 2→3→4→5 단계로 이동.
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기')); // 2→3
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — LLM 백엔드')); // 3→4
    await waitFor(() => expect(screen.getByText('다음 — 첫 버킷')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — 첫 버킷')); // 4→5

    await waitFor(() => expect(screen.getByLabelText('버킷 이름')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('버킷 이름'), { target: { value: '코드 / 프로젝트' } });
    fireEvent.click(screen.getByText('버킷 만들기'));

    await waitFor(() => {
      const post = calls.find(
        (c) => c.init?.method === 'POST' && c.url.endsWith('/buckets'),
      );
      expect(post).toBeTruthy();
      expect(JSON.parse(String(post?.init?.body))).toEqual({ name: '코드 / 프로젝트', ingestMode: 'manual' });
    });
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/'));
  });

  it('⑤ 오류 안내 — 서버 problem detail 을 그대로 보여 준다', async () => {
    stubFetch(
      baseRoutes([
        {
          match: (u) => u.endsWith('/buckets'),
          body: { type: 'about:blank', title: '중복', status: 409, detail: '이미 같은 이름의 버킷이 있습니다.' },
          status: 409,
        },
      ]),
    );
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기'));
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — LLM 백엔드'));
    await waitFor(() => expect(screen.getByText('다음 — 첫 버킷')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — 첫 버킷'));

    await waitFor(() => expect(screen.getByLabelText('버킷 이름')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('버킷 이름'), { target: { value: '중복' } });
    fireEvent.click(screen.getByText('버킷 만들기'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('이미 같은 이름의 버킷이 있습니다.'),
    );
  });

  it('미로그인 상태 — ②~⑤ 진입 시 로그인으로 보낸다', async () => {
    stubFetch([
      { match: (u) => u.includes('/auth/session'), body: { authenticated: false } },
    ]);
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/login'));
  });

  it('비밀번호·주소·키를 저장소에 쓰지 않는다 — 어떤 단계에서도 setItem 호출 없음', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    stubFetch(
      baseRoutes([
        {
          match: (u) => u.includes('/settings/llm-backend/test'),
          body: { provider: 'ollama', endpoint: 'http://secret-host:1234', reachable: false },
        },
      ]),
    );
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기'));
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — LLM 백엔드'));

    await waitFor(() => expect(screen.getByText('연결 확인')).toBeInTheDocument());
    fireEvent.click(screen.getByText('연결 확인'));
    await waitFor(() => expect(screen.getByText('연결되지 않습니다.')).toBeInTheDocument());

    // 저장소 쓰기 0회 — 비밀번호·주소·키가 어디에도 남지 않는다.
    expect(setItemSpy).not.toHaveBeenCalled();
  });
});
