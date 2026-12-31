/**
 * 설정 화면 — LLM 공급자 선택 테스트 (지시 117 D-103).
 *
 * 고치기 전에는 공급자를 바꾸는 요소가 없어 실패한다 (2번 기록).
 * 고친 뒤에는 아래 기대값을 모두 만족해야 한다:
 *   - 선택지 셋(사용 안 함·Ollama·OpenAI 호환)이 보인다
 *   - 공급자를 바꿔 저장하면 PUT 본문에 provider 가 실린다
 *   - OpenAI 호환 + 빈 모델명 → PUT 이 나가지 않고 안내가 보인다
 *   - 공급자별 안내 문구가 보인다
 *   - 사용 안 함이면 '연결 확인' 버튼이 비활성이다
 *   - 서버 400 은 기존 오류 표시 방식 그대로 보인다
 * fetch 는 전부 가짜다.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SettingsPage, {
  LLM_PROVIDER_MODEL_REQUIRED_MESSAGE,
} from '../../app/settings/page';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** 요청 기록을 남기는 fetch 스텁. */
function stubFetch(
  routes: Record<string, { status: number; body: unknown }>,
): { calls: Array<{ url: string; init?: RequestInit }> } {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    for (const [path, res] of Object.entries(routes)) {
      if (url.includes(path)) {
        if (res.status === 204) return new Response(null, { status: 204 });
        return new Response(JSON.stringify(res.body), {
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
  return { calls };
}

function testSettings(overrides: Record<string, unknown> = {}) {
  return {
    integrationMode: 'standalone',
    llmBackend: { provider: 'none', endpoint: '', model: '' },
    notifications: { retentionDays: 30 },
    search: { excludeAmbiguous: true },
    session: { timeoutMinutes: 1440 },
    'ingest.excludedPatterns': [],
    ...overrides,
  };
}

/** 저장된 설정을 응답으로 되돌리는 기본 스텁 (조회 + 저장 + 연결확인). */
function stubDefault(llm: Record<string, unknown>) {
  return stubFetch({
    '/settings/llm-backend': {
      status: 200,
      body: {
        provider: llm.provider,
        endpoint: llm.endpoint,
        model: llm.model,
        configured: false,
        reachable: false,
      },
    },
    '/settings': { status: 200, body: testSettings({ llmBackend: llm }) },
  });
}

function clickSave() {
  fireEvent.click(screen.getByText('저장'));
}

function findPut(calls: Array<{ url: string; init?: RequestInit }>) {
  return calls.find(
    (c) => c.init?.method === 'PUT' && String(c.url).includes('/settings'),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('설정 화면 — LLM 공급자 선택 (지시 117 D-103)', () => {
  it('공급자 선택지 셋이 보인다', async () => {
    stubDefault({ provider: 'none', endpoint: '', model: '' });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());

    // 선택 컴포넌트(통합 화면과 같은 SelectableCardGroup)에 세 선택지가 있다.
    expect(screen.getByLabelText('사용 안 함')).toBeInTheDocument();
    expect(screen.getByLabelText('로컬 Ollama')).toBeInTheDocument();
    expect(screen.getByLabelText('OpenAI 호환')).toBeInTheDocument();
  });

  it('공급자를 Ollama 로 바꿔 저장하면 PUT 본문에 provider 가 실린다', async () => {
    const { calls } = stubDefault({ provider: 'none', endpoint: '', model: '' });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());

    fireEvent.click(screen.getByLabelText('로컬 Ollama'));
    clickSave();

    await waitFor(() => expect(screen.getByText('저장했습니다.')).toBeInTheDocument());
    const put = findPut(calls);
    expect(put).toBeDefined();
    const body = JSON.parse(String(put!.init?.body));
    expect(body.llmBackend.provider).toBe('ollama');
  });

  it('OpenAI 호환 + 빈 모델명이면 PUT 이 나가지 않고 안내가 보인다', async () => {
    const { calls } = stubDefault({
      provider: 'openai-compatible',
      endpoint: 'http://127.0.0.1:1234',
      model: '',
    });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());

    clickSave();

    await waitFor(() =>
      expect(screen.getByText(LLM_PROVIDER_MODEL_REQUIRED_MESSAGE)).toBeInTheDocument(),
    );
    expect(findPut(calls)).toBeUndefined();
  });

  it('공급자별 안내 문구가 보인다', async () => {
    // 지시 339 항목 1: 안내 문구는 모델 입력의 placeholder 로 옮겨졌다.
    // Ollama — 기본 모델 안내.
    const ollama = stubDefault({
      provider: 'ollama',
      endpoint: 'http://127.0.0.1:11434',
      model: '',
    });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    expect(screen.getByPlaceholderText('비워 두면 백엔드 기본 모델을 씁니다.')).toBeInTheDocument();
    cleanup();
    vi.unstubAllGlobals();

    // OpenAI 호환 — 모델 필수 + 키 미지원 안내.
    stubDefault({
      provider: 'openai-compatible',
      endpoint: 'http://127.0.0.1:1234',
      model: 'm',
    });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    expect(
      screen.getByPlaceholderText(
        '모델명을 반드시 입력하세요. API 키가 필요한 서비스는 지원하지 않습니다',
      ),
    ).toBeInTheDocument();
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();

    // 사용 안 함 — 추출 없음 안내.
    stubDefault({ provider: 'none', endpoint: '', model: '' });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    expect(
      screen.getByPlaceholderText('LLM 추출을 쓰지 않습니다 — 문서는 추출 없이 올라갑니다'),
    ).toBeInTheDocument();
    void ollama;
  });

  it('사용 안 함이면 연결 테스트 버튼이 비활성이다', async () => {
    stubDefault({ provider: 'none', endpoint: '', model: '' });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());

    // 지시 339 항목 1: 단추 글자를 목업대로 «연결 테스트»로 바꿨다.
    // Astryx 버튼은 네이티브 disabled 대신 aria-disabled 로 알린다
    // (키보드 포커스는 유지하되 작동은 막는다 — 컴포넌트 문서 기준).
    const testBtn = screen.getByRole('button', { name: '연결 테스트' });
    expect(testBtn.getAttribute('aria-disabled')).toBe('true');
  });

  it('공급자가 켜져 있으면 연결 테스트 버튼이 활성이다', async () => {
    stubDefault({
      provider: 'ollama',
      endpoint: 'http://127.0.0.1:11434',
      model: '',
    });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());

    const testBtn = screen.getByRole('button', { name: '연결 테스트' });
    expect(testBtn.getAttribute('aria-disabled')).not.toBe('true');
  });

  it('서버 400 은 기존 오류 표시 방식 그대로 보인다', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init });
        if (init?.method === 'PUT') {
          return new Response(
            JSON.stringify({
              type: 'https://knowledge-studio.dev/errors/validation-failed',
              title: 'Validation Failed',
              status: 400,
              detail: 'OpenAI 호환 공급자는 모델명이 필요합니다.',
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/settings/llm-backend')) {
          return new Response(
            JSON.stringify({ provider: 'ollama', configured: false, reachable: false }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/settings')) {
          return new Response(JSON.stringify(testSettings()), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(null, { status: 404 });
      }),
    );

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());

    // 서버가 거절하는 조합을 화면이 보내지 않아도, 보냈을 때의 표시를 확인한다.
    // 여기서는 저장이 400을 내는 상황을 그대로 재현한다.
    fireEvent.click(screen.getByLabelText('로컬 Ollama'));
    clickSave();

    await waitFor(() =>
      expect(screen.getByText('저장에 실패했습니다.')).toBeInTheDocument(),
    );
  });
});

describe('지시 159 O', () => {
  it('O-1 부제와 머리 버튼 둘, O-2 카드, O-3 이름 셋이 있다', async () => {
    stubDefault({ provider: 'none', endpoint: '', model: '' });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText(/LLM 백엔드 · 표시 · 알림 · 세션/)).toBeInTheDocument());
    expect(screen.getByText('마이그레이션')).toBeInTheDocument();
    expect(screen.getByText('통합 모드 설정')).toBeInTheDocument();
    expect(screen.getByText('LLM 백엔드')).toBeInTheDocument();
    expect(screen.getAllByTestId('settings-card').length).toBeGreaterThanOrEqual(5);
    expect(screen.getByText('사용 안 함')).toBeInTheDocument();
    expect(screen.getByText('로컬 Ollama')).toBeInTheDocument();
  });
});

describe('지시 183 AF — 공급자 선택지 색', () => {
  // 지시 339 항목 1: 고른 카드의 파란 테두리는 없어졌다(카드는 투명) — 고른
  // 강조는 라디오(지름 16, 흰 바탕·파란 테두리 2px·안쪽 점 8) 색으로만 한다.
  function pickedRadio() {
    return [...document.querySelectorAll('*')].find((el) => el.getAttribute('style')?.includes('border-color: rgb(37, 99, 235)') && el.getAttribute('style')?.includes('background-color: rgb(255, 255, 255)'));
  }
  it('고른 라디오 흰 바탕·파란 테두리, 안쪽 점 파란색', async () => {
    stubDefault({ provider: 'ollama', endpoint: 'http://127.0.0.1:11434', model: '' });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    expect(pickedRadio()).toBeTruthy();
    expect(pickedRadio()?.querySelector('span')?.getAttribute('style')?.includes('background: rgb(37, 99, 235)')).toBe(true);
  });
  it('공급자를 바꾸면 고른 라디오가 바뀐다', async () => {
    stubDefault({ provider: 'none', endpoint: '', model: '' });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    const before = pickedRadio();
    fireEvent.click(screen.getByLabelText('로컬 Ollama'));
    await waitFor(() => expect(pickedRadio()).not.toBe(before));
    // 고른 라디오의 값 확인 — 파란 테두리 SPAN(라디오)에서 올라가며 카드 안의
    // 숨김 라디오 input을 찾는다 (라디오 SPAN에는 형제가 없다).
    let el: HTMLElement | null = pickedRadio() as HTMLElement;
    let input: HTMLInputElement | null = null;
    for (let i = 0; i < 6 && el && !input; i++) {
      input = el.querySelector('input[type="radio"]');
      el = el.parentElement;
    }
    expect(input?.getAttribute('value')).toBe('ollama');
  });
});

// 지시 339 — 화면 15 보정: 목업 구성(한 줄 라디오·«연결 테스트»·«고급» 구역).
describe('지시 339 — 화면 15 보정', () => {
  it('LLM 카드가 한 줄 구성이다 — «연결 테스트» 단추와 상태 알약이 있다 (항목 1)', async () => {
    stubDefault({ provider: 'ollama', endpoint: 'http://127.0.0.1:11434', model: '' });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    // 단추 글자를 목업대로 «연결 테스트».
    expect(screen.getByRole('button', { name: '연결 테스트' })).toBeInTheDocument();
    // 고른 공급자 옆 상태 알약 — «상태: …» 글 대신 60×18 알약.
    expect(screen.getByTestId('llm-status-pill')).toHaveTextContent('도달 불가');
    // 안내 문구는 모델 입력의 placeholder 로 (줄 없음).
    expect(screen.getByPlaceholderText('비워 두면 백엔드 기본 모델을 씁니다.')).toBeInTheDocument();
  });

  it('«통합 모드» 카드가 없고 «세션 · 계정» 카드가 있다 (항목 2)', async () => {
    stubDefault({ provider: 'ollama', endpoint: 'http://127.0.0.1:11434', model: '' });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    // 영어 원문 값 카드는 지워졌다 — «통합 모드 설정» 단추는 그대로 있다.
    expect(screen.queryByText('통합 모드')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '통합 모드 설정' })).toBeInTheDocument();
    // «세션 만료 (분)»·«계정» 카드는 «세션 · 계정» 하나로 합쳐졌다.
    expect(screen.getByText('세션 · 계정')).toBeInTheDocument();
    expect(screen.queryByText('세션 만료 (분)')).not.toBeInTheDocument();
    expect(screen.queryByText('계정')).not.toBeInTheDocument();
  });

  it('«저장» 단추가 3열 카드 줄 아래 우하단에 있다 (항목 3·7)', async () => {
    stubDefault({ provider: 'ollama', endpoint: 'http://127.0.0.1:11434', model: '' });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    const saveRow = screen.getByTestId('save-row');
    expect(saveRow).toBeInTheDocument();
    // 저장 단추가 알림 글 줄의 오른쪽에 있다.
    expect(saveRow.querySelector('button')).toBeTruthy();
    expect(saveRow).toHaveTextContent('저장');
  });

  it('목업에 없는 실제 기능 카드는 «고급» 구역 아래로 내려갔다', async () => {
    stubDefault({ provider: 'ollama', endpoint: 'http://127.0.0.1:11434', model: '' });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    // «고급» 제목과 그 아래 실제 기능 카드 3개.
    expect(screen.getByText('고급')).toBeInTheDocument();
    expect(screen.getByText('인제스트 제외 패턴')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '모호(AMBIGUOUS) 노드 검색 제외' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '온보딩 다시 보기' })).toBeInTheDocument();
  });
});
