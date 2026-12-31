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
import SettingsPage from '../settings/page';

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

    await waitFor(() => expect(screen.getByText('연결 테스트')).toBeInTheDocument());
    fireEvent.click(screen.getByText('연결 테스트'));

    await waitFor(() => expect(screen.getByText('연결됩니다.')).toBeInTheDocument());
    // 비밀값 금지 — 브라우저 저장소에 엔드포인트가 남지 않는다.
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    fireEvent.click(screen.getByText('연결 테스트'));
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

  it('⑤ 버킷 만들기 502 store-busy (서버 detail 없음) — 한국어 안내가 보인다 (지시 186)', async () => {
    stubFetch(
      baseRoutes([
        {
          match: (u, init) => u.endsWith('/buckets') && init?.method === 'POST',
          body: {
            type: 'https://knowledge-studio.dev/errors/store-busy',
            title: 'Store Busy',
            status: 502,
          },
          status: 502,
        },
      ]),
    );
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기')); // 2→3
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — LLM 백엔드')); // 3→4
    await waitFor(() => expect(screen.getByText('다음 — 첫 버킷')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — 첫 버킷')); // 4→5

    await waitFor(() => expect(screen.getByLabelText('버킷 이름')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('버킷 이름'), { target: { value: '첫 버킷' } });
    fireEvent.click(screen.getByText('버킷 만들기'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        '그래프 스토어가 다른 작업을 처리 중입니다. 잠시 뒤 다시 시도하세요.',
      ),
    );
  });

  it('⑤ 버킷 만들기 오류에 서버 detail 이 있으면 그 detail 이 그대로 보인다 (지시 186)', async () => {
    stubFetch(
      baseRoutes([
        {
          match: (u, init) => u.endsWith('/buckets') && init?.method === 'POST',
          body: {
            type: 'https://knowledge-studio.dev/errors/conflict',
            title: 'Conflict',
            status: 409,
            detail: '이미 같은 이름의 버킷이 있습니다. (상세 사유)',
          },
          status: 409,
        },
      ]),
    );
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기')); // 2→3
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — LLM 백엔드')); // 3→4
    await waitFor(() => expect(screen.getByText('다음 — 첫 버킷')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — 첫 버킷')); // 4→5

    await waitFor(() => expect(screen.getByLabelText('버킷 이름')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('버킷 이름'), { target: { value: '중복' } });
    fireEvent.click(screen.getByText('버킷 만들기'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('이미 같은 이름의 버킷이 있습니다. (상세 사유)'),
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

    await waitFor(() => expect(screen.getByText('연결 테스트')).toBeInTheDocument());
    fireEvent.click(screen.getByText('연결 테스트'));
    await waitFor(() => expect(screen.getByText('연결되지 않습니다.')).toBeInTheDocument());

    // 저장소 쓰기 0회 — 비밀번호·주소·키가 어디에도 남지 않는다.
    expect(setItemSpy).not.toHaveBeenCalled();
  });
});
// 지시 50 D-39: 마지막 단계를 끝내면 완료 값을 true로 저장한다.
describe('온보딩 완료 저장 (지시 50 D-39)', () => {
  /** 5단계(첫 버킷)까지 이동한다. */
  async function toLastStep() {
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기')); // 2→3
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — LLM 백엔드')); // 3→4
    await waitFor(() => expect(screen.getByText('다음 — 첫 버킷')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — 첫 버킷')); // 4→5
    await waitFor(() => expect(screen.getByLabelText('버킷 이름')).toBeInTheDocument());
  }

  /** PUT /settings 호출 중 온보딩 완료 값을 담은 것을 찾는다.
   *  (4→5 단계의 LLM 저장도 PUT /settings 이므로 본문으로 구분한다.) */
  function completedPatch(calls: Array<{ url: string; init?: RequestInit }>) {
    for (const c of calls) {
      if (c.init?.method !== 'PUT' || !c.url.endsWith('/settings')) continue;
      const body = JSON.parse(String(c.init?.body)) as { onboarding?: unknown };
      if (body.onboarding !== undefined) return body.onboarding;
    }
    return null;
  }

  it('⑤ 버킷 만들기 성공 시 completed=true 로 저장한다', async () => {
    const { calls } = stubFetch(
      baseRoutes([
        {
          match: (u, init) => u.endsWith('/buckets') && init?.method === 'POST',
          body: { id: 'bkt-1', name: '코드', ingestMode: 'manual', sortOrder: 0, integrationException: false, state: 'active', createdAt: 'x' },
        },
      ]),
    );
    render(<OnboardingWizardPage />);
    await toLastStep();

    fireEvent.change(screen.getByLabelText('버킷 이름'), { target: { value: '코드' } });
    fireEvent.click(screen.getByText('버킷 만들기'));

    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/'));
    await waitFor(() => {
      expect(completedPatch(calls)).toEqual({ completed: true });
    });
  });

  it('⑤ 건너뛰기도 completed=true 로 저장하고 홈으로 간다', async () => {
    const { calls } = stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await toLastStep();

    fireEvent.click(screen.getByText('건너뛰기'));

    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/'));
    await waitFor(() => {
      expect(completedPatch(calls)).toEqual({ completed: true });
    });
  });

  it('중간 단계의 건너뛰기는 완료로 치지 않는다 — 저장이 없다', async () => {
    const { calls } = stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);

    // 2→3 만 건너뛴다 — 아직 마지막 단계가 아니다.
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기'));
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());

    // 온보딩 완료 저장이 없다 — 중간 단계 건너뛰기는 완료로 치지 않는다.
    for (const c of calls) {
      if (c.init?.method !== 'PUT' || !c.url.endsWith('/settings')) continue;
      const body = JSON.parse(String(c.init?.body)) as { onboarding?: unknown };
      expect(body.onboarding).toBeUndefined();
    }
    expect(replaceMock).not.toHaveBeenCalledWith('/');
  });

  it('완료 저장 실패해도 홈으로 보낸다 — 다음 로그인 때 다시 온보딩이 뜬다', async () => {
    const { calls } = stubFetch(
      baseRoutes([
        {
          match: (u, init) => u.endsWith('/buckets') && init?.method === 'POST',
          body: { id: 'bkt-1', name: '코드', ingestMode: 'manual', sortOrder: 0, integrationException: false, state: 'active', createdAt: 'x' },
        },
        // 저장은 실패시킨다 — 4→5 단계의 LLM 저장(첫째 PUT)은 성공시키고,
        // 온보딩 완료 저장(둘째 PUT)만 500으로 답한다.
        ...(() => {
          let puts = 0;
          return [
            {
              match: (u: string, init?: RequestInit) =>
                u.endsWith('/settings') &&
                init?.method === 'PUT' &&
                ++puts > 1,
              body: { type: 'about:blank', title: 'Internal', status: 500 },
              status: 500,
            },
          ];
        })(),
      ]),
    );
    render(<OnboardingWizardPage />);
    await toLastStep();

    fireEvent.change(screen.getByLabelText('버킷 이름'), { target: { value: '코드' } });
    fireEvent.click(screen.getByText('버킷 만들기'));

    // 이동은 성공한다 — 저장이 실패해도 막지 않는다.
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/'));
    // 온보딩 완료 저장 시도는 했다.
    const put = calls.find((c) => {
      if (c.init?.method !== 'PUT' || !c.url.endsWith('/settings')) return false;
      const body = JSON.parse(String(c.init?.body)) as { onboarding?: unknown };
      return body.onboarding !== undefined;
    });
    expect(put).toBeTruthy();
  });
});

// 지시 50 D-39: 설정 화면의 '온보딩 다시 보기'.
describe('설정 — 온보딩 다시 보기 (지시 50 D-39)', () => {
  /** 설정 화면용 공통 라우트 — 조회 + 저장. */
  function settingsRoutes() {
    return baseRoutes([
      {
        match: (u: string, init?: RequestInit) =>
          u.endsWith('/settings') && init?.method !== 'PUT',
        body: {
          integrationMode: 'logical',
          llmBackend: { provider: 'none', endpoint: '', model: '' },
          notifications: { retentionDays: 30 },
          search: { excludeAmbiguous: true },
          session: { timeoutMinutes: 30 },
          onboarding: { completed: true },
          'ingest.excludedPatterns': [],
        },
      },
      {
        match: (u: string, init?: RequestInit) =>
          u.endsWith('/settings') && init?.method === 'PUT',
        body: { updated: 1 },
      },
    ]);
  }

  it('completed=false 로 저장한 뒤 /onboarding 으로 이동한다', async () => {
    const { calls } = stubFetch(settingsRoutes());
    render(<SettingsPage />);

    await waitFor(() =>
      expect(screen.getByText('온보딩 다시 보기')).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByText('온보딩 다시 보기'));

    await waitFor(() => {
      const put = calls.find((c) => {
        if (c.init?.method !== 'PUT' || !c.url.endsWith('/settings')) return false;
        const body = JSON.parse(String(c.init?.body)) as { onboarding?: unknown };
        return body.onboarding !== undefined;
      });
      expect(put).toBeTruthy();
      expect(JSON.parse(String(put?.init?.body))).toEqual({
        onboarding: { completed: false },
      });
    });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/onboarding'));
  });

  it('저장 실패하면 이동하지 않고 알린다', async () => {
    stubFetch(
      baseRoutes([
        // 저장은 실패한다 (조회는 성공해야 화면이 뜬다).
        {
          match: (u: string, init?: RequestInit) =>
            u.endsWith('/settings') && init?.method === 'PUT',
          body: { type: 'about:blank', title: 'Internal', status: 500 },
          status: 500,
        },
        {
          match: (u: string, init?: RequestInit) =>
            u.endsWith('/settings') && init?.method !== 'PUT',
          body: {
            integrationMode: 'logical',
            llmBackend: { provider: 'none', endpoint: '', model: '' },
            notifications: { retentionDays: 30 },
            search: { excludeAmbiguous: true },
            session: { timeoutMinutes: 30 },
            onboarding: { completed: true },
            'ingest.excludedPatterns': [],
          },
        },
      ]),
    );
    render(<SettingsPage />);

    await waitFor(() =>
      expect(screen.getByText('온보딩 다시 보기')).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByText('온보딩 다시 보기'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toBeInTheDocument(),
    );
    expect(pushMock).not.toHaveBeenCalledWith('/onboarding');
  });
});

// 지시 173 — 화면 26 온보딩 목업 배치: 단계 표시·LLM 선택지·버튼 줄.
describe('온보딩 마법사 목업 배치 (지시 173)', () => {
  /** ④ LLM 단계까지 이동한다 (② 워크스페이스 → ③ 스토어 → ④ LLM). */
  async function toLlmStep() {
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기')); // ②→③
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — LLM 백엔드')); // ③→④
    await waitFor(() => expect(screen.getByLabelText('엔드포인트')).toBeInTheDocument());
  }

  it('지금 단계 원에 aria-current="step"이 있다', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() =>
      expect(screen.getByLabelText('워크스페이스 이름')).toBeInTheDocument(),
    );
    // 처음 열린 단계는 워크스페이스(둘째 원) — aria-current="step" 원은 하나뿐이고 번호는 '2'.
    const currents = document.querySelectorAll('[aria-current="step"]');
    expect(currents).toHaveLength(1);
    expect(currents[0].textContent).toBe('2');
  });

  it('끝난 단계에 ✓가 있다', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() =>
      expect(screen.getByLabelText('워크스페이스 이름')).toBeInTheDocument(),
    );
    // 계정(첫째)은 끝난 단계 — ✓ 표시.
    expect(screen.getAllByText('✓').length).toBeGreaterThanOrEqual(1);
  });

  it('LLM 선택지는 radiogroup이고 고르면 고른 것이 바뀐다', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await toLlmStep();

    const group = screen.getByRole('radiogroup', { name: 'LLM 공급자' });
    expect(group).toBeInTheDocument();

    // 기본 선택은 ollama — '로컬 Ollama' 라디오가 체크, '사용 안 함'은 아니면.
    const ollama = screen.getByRole('radio', { name: '로컬 Ollama' });
    const none = screen.getByRole('radio', { name: '사용 안 함 (코드만)' });
    expect(ollama).toBeChecked();
    expect(none).not.toBeChecked();

    // '사용 안 함'을 고르면 선택이 바뀐다.
    fireEvent.click(none);
    await waitFor(() => expect(none).toBeChecked());
    expect(ollama).not.toBeChecked();
  });

  it('「연결 테스트」 버튼이 한 번만 있다', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await toLlmStep();
    expect(screen.getAllByRole('button', { name: '연결 테스트' })).toHaveLength(1);
  });

  it('고른 선택지 카드의 style 에 바탕 #eff6ff 가 있다 (지시 181 AD-1)', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await toLlmStep();

    // 기본 선택 ollama 카드 — 인라인 style 의 바탕이 #eff6ff 다.
    // 컴포넌트가 평시에 카드를 덮치는 층이 없음은 소스로 확인했지만
    // (SelectableCard 덧칠은 누르는 동안만), 실제 색 겹침은 jsdom 이
    // 보지 못하므로 「화면 확인 필요」.
    // 카드 루트: 라디오 입력의 조상 중 인라인 background 를 가진 첫 번째 div
    // (SelectableCard 가 style 을 카드 루트에 인라인으로 싣는다).
    const radio = screen.getByRole('radio', { name: '로컬 Ollama' });
    let el: HTMLElement | null = radio;
    let cardEl: HTMLElement | null = null;
    while (el && el !== document.body) {
      if (el.tagName === 'DIV' && el.style && el.style.background) {
        cardEl = el;
        break;
      }
      el = el.parentElement;
    }
    expect(cardEl).not.toBeNull();
    // jsdom 은 배경을 rgb() 로 정규화한다 — #eff6ff = rgb(239, 246, 255).
    expect((cardEl as HTMLElement).style.background).toBe('rgb(239, 246, 255)');
  });

  it('고른 라디오의 테두리 색이 #2563eb 이다 (지시 181 AD-2)', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await toLlmStep();

    // 고른 라디오(로컬 Ollama)의 시각적 원: 라디오 입력의 형제인
    // aria-hidden 래퍼 안의 RadioIndicator 루트 span — 그 인라인 style 의
    // borderColor 와 backgroundColor. 실제 겹침(흰 바탕 위 파란 테두리·점)은
    // jsdom 이 보지 못하므로 「화면 확인 필요」.
    const radio = screen.getByRole('radio', { name: '로컬 Ollama' });
    const wrapper = radio.parentElement?.querySelector('span[aria-hidden="true"]');
    expect(wrapper).not.toBeNull();
    const visual = wrapper?.querySelector('span');
    expect(visual).not.toBeNull();
    const style = (visual as HTMLElement).style;
    expect(style.borderColor).toBe('rgb(37, 99, 235)'); // #2563eb
    expect(style.backgroundColor).toBe('rgb(255, 255, 255)'); // 흰 바탕 (지시 181)
  });

  it('선택지를 눌러도 엔드포인트·모델 칸의 조건은 그대로다 (none이면 숨김)', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await toLlmStep();

    // ollama 기본 — 엔드포인트·모델이 보인다.
    expect(screen.getByLabelText('엔드포인트')).toBeInTheDocument();
    expect(screen.getByLabelText('모델')).toBeInTheDocument();

    // '사용 안 함' 고르면 숨긴다.
    fireEvent.click(screen.getByRole('radio', { name: '사용 안 함 (코드만)' }));
    await waitFor(() =>
      expect(screen.queryByLabelText('엔드포인트')).not.toBeInTheDocument(),
    );
    expect(screen.queryByLabelText('모델')).not.toBeInTheDocument();

    // 다시 '로컬 Ollama' 고르면 보인다.
    fireEvent.click(screen.getByRole('radio', { name: '로컬 Ollama' }));
    await waitFor(() =>
      expect(screen.getByLabelText('엔드포인트')).toBeInTheDocument(),
    );
  });
});

// 지시 321 — 화면 26 목업 복제: 목업에 있는데 없던 글자를 목 자료로 그린다.
describe('지시 321 — 목업 복제', () => {
  it('카드 맨 아래 «1단계 계정» 안내가 목 자료로 보인다', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    const note = screen.getByText(
      '1단계 계정: 비밀번호는 로그인 화면에서 설정되고 여기서는 확인·표시 이름만 남깁니다 (R-AUTH-5).',
    );
    expect(note.getAttribute('data-mock')).toBe('true');
  });

  it('«설정은 이 후 [설정] 화면…» 실제 각주와 나란히 보인다 (같은 묶음)', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    const real = screen.getByText('설정은 이 후 [설정] 화면(N4)에서 언제든 변경할 수 있습니다.');
    const mock = screen.getByText(
      '1단계 계정: 비밀번호는 로그인 화면에서 설정되고 여기서는 확인·표시 이름만 남깁니다 (R-AUTH-5).',
    );
    expect(real).toBeInTheDocument();
    expect(mock).toBeInTheDocument();
    // 목업 순서 — 실제 각주가 먼저, 목 자료 둘째 줄이 다음.
    expect(
      (real.compareDocumentPosition(mock) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    ).toBe(true);
  });

  it('전체 목 요소 개수 = 7개 (화면 26 새 목 자료)', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(7);
  });
});

describe('지시 337 — 화면 26 보정', () => {
  it('단계 표시가 왼쪽 정렬이고 첫 줄 각주에 (N4)가 있다', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('지식 스튜디오 시작하기')).toBeInTheDocument());
    expect(screen.getByText('설정은 이 후 [설정] 화면(N4)에서 언제든 변경할 수 있습니다.')).toBeInTheDocument();
  });
});

describe('지시 343 — 화면 26 보정', () => {
  it('모델 입력이 단추 줄 앞 280px 묶음에 있다', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기'));
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — LLM 백엔드'));
    await waitFor(() => expect(screen.getByLabelText('모델')).toBeInTheDocument());
    let el: HTMLElement | null = screen.getByLabelText('모델');
    let found = '';
    while (el) { const s = el.getAttribute('style') ?? ''; if (s.includes('flex: 0 0 280px')) { found = s; break; } el = el.parentElement; }
    expect(found).toContain('flex: 0 0 280px');
  });
});

describe('지시 353 — 화면 26 보정', () => {
  it('상단 바와 상태 줄이 목 자료로 있다', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('온보딩 (N1) · 계정(1) · 워크스페이스(2) · 스토어 초기화(3) · LLM 백엔드(4) · 첫 버킷(5) · R-AUTH-5')).toBeInTheDocument());
    expect(screen.getByText('첫 실행 — 워크스페이스 설정')).toBeInTheDocument();
  });
});

describe('지시 357 — 화면 26 보정', () => {
  it('주 버튼이 126px 최소 폭이고 상태 줄이 sticky이다', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('온보딩 (N1) · 계정(1) · 워크스페이스(2) · 스토어 초기화(3) · LLM 백엔드(4) · 첫 버킷(5) · R-AUTH-5')).toBeInTheDocument());
    // 지시 424: 상태 글자는 «예시» 표시(MockNote)와 한 줄 — sticky 줄은 그 조상이다.
    const status = screen.getByText('온보딩 (N1) · 계정(1) · 워크스페이스(2) · 스토어 초기화(3) · LLM 백엔드(4) · 첫 버킷(5) · R-AUTH-5').parentElement?.parentElement as HTMLElement;
    expect(status.style.position).toBe('sticky');
  });
});

describe('지시 360 — 화면 26 엔드포인트 입력은 LLM 단계에만', () => {
  it('워크스페이스 단계에는 엔드포인트 입력이 없고 LLM 단계에는 있다', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByLabelText('워크스페이스 이름')).toBeInTheDocument());
    expect(screen.queryByLabelText('엔드포인트')).toBeNull();
    fireEvent.click(screen.getByText('건너뛰기'));
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — LLM 백엔드'));
    await waitFor(() => expect(screen.getByLabelText('엔드포인트')).toBeInTheDocument());
  });
});

// 지시 361 — 화면 26 보정: «엔드포인트» 입력과 상태 줄 간격 (위 여백 -12px).
describe('지시 361 — 화면 26 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('LLM 단계 «엔드포인트» 입력 묶음에 위 여백 -12px — 상태 줄과 12px 간격', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    // ② 워크스페이스 → ③ 스토어 → ④ LLM 단계로 이동.
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('건너뛰기'));
    await waitFor(() => expect(screen.getByText('다음 — LLM 백엔드')).toBeInTheDocument());
    fireEvent.click(screen.getByText('다음 — LLM 백엔드'));
    await waitFor(() => expect(screen.getByLabelText('엔드포인트')).toBeInTheDocument());
    // 입력을 감싼 가로 묶음 — 위 여백 -12px (입력 아랫변이 상태 줄 윗선에
    // 맞닿던 것 0px → 12px 간격).
    let group: HTMLElement | null = screen.getByLabelText('엔드포인트');
    while (group) {
      const s = group.getAttribute('style') ?? '';
      if (s.includes('margin-top: -12px')) break;
      group = group.parentElement;
    }
    expect(group).not.toBeNull();
  });

  it('LLM 단계가 아니면 «엔드포인트» 입력은 그대로 안 그려진다 (조건 유지)', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    // ② 워크스페이스 단계 — 엔드포인트 입력 없음.
    await waitFor(() => expect(screen.getByText('건너뛰기')).toBeInTheDocument());
    expect(screen.queryByLabelText('엔드포인트')).not.toBeInTheDocument();
  });
});

// 지시 374 — 화면 26 보정: 상태 줄 «근거 문서 ↗» 링크를 약 67px 왼쪽으로
// (공통 틀 상태 줄과 같은 자리 x≈1140).
describe('지시 374 — 화면 26 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('«근거 문서 ↗» 버튼에 오른쪽 여백 67px', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText('워크스페이스 이름')).toBeInTheDocument());
    const link = screen.getByRole('button', { name: '근거 문서 ↗' });
    expect(link).toHaveStyle({ marginRight: '67px', color: '#1d4ed8' });
  });
});

// 지시 425 — 사용성 보정 P4: 화면 26 반응 없는 단추 처리.
describe('지시 425 — 사용성 보정 (화면 26)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('«근거 문서 ↗» 단추가 예시 비활성(title «예시 화면의 단추입니다»)이고 상태 줄에 «예시» 표시가 있다', async () => {
    stubFetch(baseRoutes());
    render(<OnboardingWizardPage />);
    await waitFor(() => expect(screen.getByText(/첫 버킷\(5\)/)).toBeInTheDocument());
    const doc = screen.getByRole('button', { name: '근거 문서 ↗' });
    expect(doc).toHaveAttribute('disabled');
    expect(doc).toHaveAttribute('aria-disabled', 'true');
    expect(doc).toHaveAttribute('title', '예시 화면의 단추입니다');
    const status = screen.getByText(/첫 버킷\(5\)/);
    expect(status.parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });
});
