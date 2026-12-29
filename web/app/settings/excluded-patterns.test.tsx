/**
 * 설정 화면 — 인제스트 제외 패턴 편집 테스트 (지시 114 D-100 4번).
 * 불러오기, 빈 줄·공백 처리 후 PUT 본문, 한도 초과 시 PUT 미발송,
 * 서버 400 표시, 고정 안내 문구를 검증한다. fetch 는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SettingsPage, {
  EXCLUDED_PATTERNS_LIMIT_MESSAGE,
} from '../../app/settings/page';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** 요청 기록을 남기는 fetch 스텁 — 경로를 문자열로 반환한다. */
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

const testSettings = {
  integrationMode: 'standalone',
  llmBackend: { provider: 'ollama', endpoint: 'http://127.0.0.1:11434', model: '' },
  notifications: { retentionDays: 30 },
  search: { excludeAmbiguous: true },
  session: { timeoutMinutes: 1440 },
  'ingest.excludedPatterns': [],
};

/** 저장된 설정을 응답으로 되돌리는 기본 스텁 (조회 + 저장 + 연결확인). */
function stubDefault(patterns: string[] = []) {
  const body = { ...testSettings, 'ingest.excludedPatterns': patterns };
  return stubFetch({
    '/settings/llm-backend': { status: 200, body: { provider: 'ollama', configured: false, reachable: false } },
    '/settings': { status: 200, body },
  });
}

function patternsInput(): HTMLTextAreaElement {
  return screen.getByLabelText('제외 패턴 (한 줄에 하나)') as HTMLTextAreaElement;
}

function clickSave() {
  fireEvent.click(screen.getByText('저장'));
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('설정 화면 — 인제스트 제외 패턴 편집 (지시 114 D-100)', () => {
  it('저장된 패턴을 여러 줄로 불러온다', async () => {
    stubDefault(['빌드 출력', '반복 문서']);

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());

    await waitFor(() =>
      expect(patternsInput().value).toBe('빌드 출력\n반복 문서'),
    );
  });

  it('빈 줄과 앞뒤 공백을 뺀 뒤 PUT 본문에 싣는다', async () => {
    const { calls } = stubDefault();

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    await waitFor(() => expect(patternsInput().value).toBe(''));

    fireEvent.change(patternsInput(), { target: { value: '  build  \n\n\n반복 문서\n' } });
    clickSave();

    await waitFor(() => expect(screen.getByText('저장했습니다.')).toBeInTheDocument());
    const put = calls.find(
      (c) => c.init?.method === 'PUT' && String(c.url).includes('/settings'),
    );
    expect(put).toBeDefined();
    const body = JSON.parse(String(put!.init?.body));
    expect(body['ingest.excludedPatterns']).toEqual(['build', '반복 문서']);
  });

  it('51줄이면 PUT 이 나가지 않고 안내가 보인다', async () => {
    const { calls } = stubDefault();

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    await waitFor(() => expect(patternsInput().value).toBe(''));

    const lines = Array.from({ length: 51 }, (_, i) => `p${i}`).join('\n');
    fireEvent.change(patternsInput(), { target: { value: lines } });
    clickSave();

    await waitFor(() =>
      expect(screen.getByText(EXCLUDED_PATTERNS_LIMIT_MESSAGE)).toBeInTheDocument(),
    );
    const put = calls.find(
      (c) => c.init?.method === 'PUT' && String(c.url).includes('/settings'),
    );
    expect(put).toBeUndefined();
  });

  it('한 항목이 201자면 PUT 이 나가지 않고 안내가 보인다', async () => {
    const { calls } = stubDefault();

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    await waitFor(() => expect(patternsInput().value).toBe(''));

    fireEvent.change(patternsInput(), { target: { value: 'a'.repeat(201) } });
    clickSave();

    await waitFor(() =>
      expect(screen.getByText(EXCLUDED_PATTERNS_LIMIT_MESSAGE)).toBeInTheDocument(),
    );
    const put = calls.find(
      (c) => c.init?.method === 'PUT' && String(c.url).includes('/settings'),
    );
    expect(put).toBeUndefined();
  });

  it('서버 400 은 기존 오류 표시 방식 그대로 보인다', async () => {
    stubFetch({
      '/settings/llm-backend': { status: 200, body: { provider: 'ollama', configured: false, reachable: false } },
      '/settings': {
        status: 200,
        body: testSettings,
      },
    });
    // 저장은 400 validation-failed 를 내게 따로 스텁한다.
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (init?.method === 'PUT') {
        return new Response(
          JSON.stringify({
            type: 'https://knowledge-studio.dev/errors/validation-failed',
            title: 'Validation Failed',
            status: 400,
            detail: '설정 값이 올바르지 않습니다.',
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
        return new Response(JSON.stringify(testSettings), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 404 });
    }));

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    await waitFor(() => expect(patternsInput().value).toBe(''));

    fireEvent.change(patternsInput(), { target: { value: '빌드 출력' } });
    clickSave();

    // 기존 설정 화면의 오류 표시 방식 그대로 — 상단 오류(role=alert)에
    // userMessage의 저장 실패 문구가 보인다 (validation-failed는 고정 문구).
    await waitFor(() =>
      expect(screen.getByText('저장에 실패했습니다.')).toBeInTheDocument(),
    );
  });

  it('시크릿 파일 고정 안내 문구가 보인다', async () => {
    stubDefault();

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());

    expect(
      screen.getByText(
        '.env, *.pem, *.key 등 시크릿 파일은 이 목록과 상관없이 항상 제외됩니다',
      ),
    ).toBeInTheDocument();
  });
});
