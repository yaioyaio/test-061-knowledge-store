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
    expect(screen.getByLabelText('Ollama')).toBeInTheDocument();
    expect(screen.getByLabelText('OpenAI 호환')).toBeInTheDocument();
  });

  it('공급자를 Ollama 로 바꿔 저장하면 PUT 본문에 provider 가 실린다', async () => {
    const { calls } = stubDefault({ provider: 'none', endpoint: '', model: '' });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());

    fireEvent.click(screen.getByLabelText('Ollama'));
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
    // Ollama — 기본 모델 안내.
    const ollama = stubDefault({
      provider: 'ollama',
      endpoint: 'http://127.0.0.1:11434',
      model: '',
    });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    expect(screen.getByText('비워 두면 백엔드 기본 모델을 씁니다.')).toBeInTheDocument();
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
      screen.getByText('모델명을 반드시 입력하세요. API 키가 필요한 서비스는 지원하지 않습니다'),
    ).toBeInTheDocument();
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();

    // 사용 안 함 — 추출 없음 안내.
    stubDefault({ provider: 'none', endpoint: '', model: '' });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    expect(
      screen.getByText('LLM 추출을 쓰지 않습니다 — 문서는 추출 없이 올라갑니다'),
    ).toBeInTheDocument();
    void ollama;
  });

  it('사용 안 함이면 연결 확인 버튼이 비활성이다', async () => {
    stubDefault({ provider: 'none', endpoint: '', model: '' });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());

    // Astryx 버튼은 네이티브 disabled 대신 aria-disabled 로 알린다
    // (키보드 포커스는 유지하되 작동은 막는다 — 컴포넌트 문서 기준).
    const testBtn = screen.getByRole('button', { name: '연결 확인' });
    expect(testBtn.getAttribute('aria-disabled')).toBe('true');
  });

  it('공급자가 켜져 있으면 연결 확인 버튼이 활성이다', async () => {
    stubDefault({
      provider: 'ollama',
      endpoint: 'http://127.0.0.1:11434',
      model: '',
    });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());

    const testBtn = screen.getByRole('button', { name: '연결 확인' });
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
    fireEvent.click(screen.getByLabelText('Ollama'));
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
    await waitFor(() => expect(screen.getByText(/LLM 백엔드 · 저장소 · 에이전트/)).toBeInTheDocument());
    expect(screen.getByText('마이그레이션')).toBeInTheDocument();
    expect(screen.getByText('통합 모드 설정')).toBeInTheDocument();
    expect(screen.getByText('LLM 백엔드')).toBeInTheDocument();
    expect(screen.getAllByTestId('settings-card').length).toBeGreaterThanOrEqual(5);
    expect(screen.getByText('사용 안 함')).toBeInTheDocument();
    expect(screen.getByText('Ollama')).toBeInTheDocument();
  });
});

describe('지시 183 AF — 공급자 선택지 색', () => {
  function pickedCard() {
    return [...document.querySelectorAll('*')].find((el) => el.getAttribute('style')?.includes('border: 2px solid rgb(37, 99, 235)'));
  }
  function pickedRadio() {
    return [...document.querySelectorAll('*')].find((el) => el.getAttribute('style')?.includes('border-color: rgb(37, 99, 235)') && el.getAttribute('style')?.includes('background-color: rgb(255, 255, 255)'));
  }
  it('고른 카드 테두리 파란색, 고른 라디오 흰 바탕·파란 테두리', async () => {
    stubDefault({ provider: 'ollama', endpoint: 'http://127.0.0.1:11434', model: '' });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    expect(pickedCard()).toBeTruthy();
    expect(pickedRadio()).toBeTruthy();
    expect(pickedRadio()?.querySelector('span')?.getAttribute('style')?.includes('background: rgb(37, 99, 235)')).toBe(true);
  });
  it('공급자를 바꾸면 고른 카드가 바뀐다', async () => {
    stubDefault({ provider: 'none', endpoint: '', model: '' });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    const before = pickedCard();
    fireEvent.click(screen.getByLabelText('Ollama'));
    await waitFor(() => expect(pickedCard()).not.toBe(before));
    expect(pickedCard()?.querySelector('input[type="radio"]')?.getAttribute('value')).toBe('ollama');
  });
});
