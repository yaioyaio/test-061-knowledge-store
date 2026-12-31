/**
 * 설정 화면 — 비밀번호 변경 테스트 (지시 29).
 * 성공 후 입력 칸이 비워지는지와 입력값이 console 에 찍히지 않는지 검증한다.
 * fetch 는 전부 가짜. 타이머는 가짜로 밀어준다 (성공 후 1.5초 뒤 로그인 이동).
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SettingsPage from '../../app/settings/page';

const replaceMock = vi.fn();
const pushMock = vi.fn();
const routerStub = { replace: replaceMock, push: pushMock, refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** 설정 조회 성공 스텁 — 비밀번호 변경만 경로별로 정한다. */
function stubFetch(
  routes: Record<string, { status: number; body: unknown; headers?: Record<string, string> }>,
) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [path, res] of Object.entries(routes)) {
      if (url.includes(path)) {
        if (res.status === 204) return new Response(null, { status: 204 });
        return new Response(JSON.stringify(res.body), {
          status: res.status,
          headers: { 'Content-Type': 'application/json', ...res.headers },
        });
      }
    }
    return new Response(JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

const testSettings = {
  integrationMode: 'standalone',
  llmBackend: { provider: 'ollama', endpoint: 'http://127.0.0.1:11434', model: '' },
  notifications: { retentionDays: 30 },
  search: { excludeAmbiguous: true },
  session: { timeoutMinutes: 1440 },
  'ingest.excludedPatterns': [],
};

/** 비밀번호 입력 칸 찾기 — 라벨로 찾는다. */
function pwInput(label: string): HTMLInputElement {
  const el = screen.getByLabelText(label);
  return el as HTMLInputElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('설정 화면 — 비밀번호 변경', () => {
  it('성공 후 입력 칸이 비워지고 성공 메시지가 보인다', async () => {
    stubFetch({
      '/auth/password': { status: 204, body: null },
      '/settings': { status: 200, body: testSettings },
    });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    // 지시 339 항목 2: 비밀번호 입력 2칸은 «변경하기»를 눌러야 카드 아래 펼친다.
    fireEvent.click(screen.getByRole('button', { name: '변경하기' }));
    await waitFor(() => expect(screen.queryByTestId('pw-form')).toBeInTheDocument());

    fireEvent.change(pwInput('현재 비밀번호'), { target: { value: '현재비밀번호1!' } });
    fireEvent.change(pwInput('새 비밀번호 (8자 이상)'), { target: { value: '새비밀번호123!' } });

    fireEvent.click(screen.getByRole('button', { name: '비밀번호 변경' }));

    await waitFor(() =>
      expect(screen.getByText(/비밀번호가 변경되었습니다/)).toBeInTheDocument(),
    );
    // 성공 후 입력 칸이 비어 있다.
    expect(pwInput('현재 비밀번호').value).toBe('');
    expect(pwInput('새 비밀번호 (8자 이상)').value).toBe('');
  });

  it('입력값이 console 에 찍히지 않는다', async () => {
    stubFetch({
      '/auth/password': { status: 204, body: null },
      '/settings': { status: 200, body: testSettings },
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    // 지시 339 항목 2: 비밀번호 입력 2칸은 «변경하기»를 눌러야 카드 아래 펼친다.
    fireEvent.click(screen.getByRole('button', { name: '변경하기' }));
    await waitFor(() => expect(screen.queryByTestId('pw-form')).toBeInTheDocument());

    fireEvent.change(pwInput('현재 비밀번호'), { target: { value: '현재비밀번호1!' } });
    fireEvent.change(pwInput('새 비밀번호 (8자 이상)'), { target: { value: '새비밀번호123!' } });
    fireEvent.click(screen.getByRole('button', { name: '비밀번호 변경' }));

    await waitFor(() =>
      expect(screen.getByText(/비밀번호가 변경되었습니다/)).toBeInTheDocument(),
    );

    // 모든 console 호출 인물에 비밀번호 평문이 없어야 한다.
    const allCalls = [...logSpy.mock.calls, ...warnSpy.mock.calls, ...errorSpy.mock.calls];
    for (const call of allCalls) {
      const text = JSON.stringify(call);
      expect(text).not.toContain('현재비밀번호1!');
      expect(text).not.toContain('새비밀번호123!');
    }
  });

  it('실패(401)하면 오류를 표시하고 새 비밀번호 칸은 비워진다', async () => {
    stubFetch({
      '/auth/password': {
        status: 401,
        body: { type: 'about:blank', title: '인증 실패', status: 401, detail: '현재 비밀번호 불일치' },
      },
      '/settings': { status: 200, body: testSettings },
    });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    // 지시 339 항목 2: «변경하기»로 비밀번호 입력 펼침.
    fireEvent.click(screen.getByRole('button', { name: '변경하기' }));
    await waitFor(() => expect(screen.queryByTestId('pw-form')).toBeInTheDocument());

    fireEvent.change(pwInput('현재 비밀번호'), { target: { value: '틀린비밀번호1!' } });
    fireEvent.change(pwInput('새 비밀번호 (8자 이상)'), { target: { value: '새비밀번호123!' } });
    fireEvent.click(screen.getByRole('button', { name: '비밀번호 변경' }));

    await waitFor(() =>
      expect(screen.getByText('현재 비밀번호가 올바르지 않습니다.')).toBeInTheDocument(),
    );
    // 보안: 실패해도 새 비밀번호 칸은 비운다.
    expect(pwInput('새 비밀번호 (8자 이상)').value).toBe('');
  });

  it('실패(429 잠금)하면 로그인 화면과 같은 문구(남은 초)를 보여준다', async () => {
    // 지시 111 D-97: 비밀번호 변경의 현재 비밀번호 대조 실패도 로그인과 같은
    // 잠금 대상이 된다 — 문구 변환(rateLimitedMessage)은 공용이다.
    stubFetch({
      '/auth/password': {
        status: 429,
        headers: { 'Retry-After': '7' },
        body: {
          type: 'https://knowledge-studio.dev/errors/rate-limited',
          title: 'Rate Limited',
          status: 429,
          detail: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        },
      },
      '/settings': { status: 200, body: testSettings },
    });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
    // 지시 339 항목 2: «변경하기»로 비밀번호 입력 펼침.
    fireEvent.click(screen.getByRole('button', { name: '변경하기' }));
    await waitFor(() => expect(screen.queryByTestId('pw-form')).toBeInTheDocument());

    fireEvent.change(pwInput('현재 비밀번호'), { target: { value: '틀린비밀번호1!' } });
    fireEvent.change(pwInput('새 비밀번호 (8자 이상)'), { target: { value: '새비밀번호123!' } });
    fireEvent.click(screen.getByRole('button', { name: '비밀번호 변경' }));

    await waitFor(() =>
      expect(screen.getByText(/7초 후 다시 시도해 주세요/)).toBeInTheDocument(),
    );
    // 서버 detail 을 그대로 쓰지 않는다 — 초가 든 문구를 만든다.
    expect(screen.queryByText(/로그인 시도가 너무 많습니다/)).toBeNull();
  });
});

// 지시 39 H6: LLM 백엔드 연결 확인 — 상태 조회와 연결 시험.
describe('설정 화면 — LLM 백엔드 연결 확인 (지시 39)', () => {
  it('연결 확인 클릭 시 POST /settings/llm-backend/test 가 나가고 결과를 표시한다', async () => {
    const fn = stubFetch({
      '/settings/llm-backend/test': {
        status: 200,
        body: { provider: 'ollama', endpoint: 'http://127.0.0.1:11434', reachable: true },
      },
      '/settings/llm-backend': {
        status: 200,
        body: {
          provider: 'ollama',
          endpoint: 'http://127.0.0.1:11434',
          model: '',
          configured: true,
          reachable: false,
        },
      },
      '/settings': { status: 200, body: testSettings },
    });

    render(<SettingsPage />);
    // 지시 339 항목 1: 단추 글자를 목업대로 «연결 테스트»로 바꿨다.
    await waitFor(() => expect(screen.getByText('연결 테스트')).toBeInTheDocument());

    fireEvent.click(screen.getByText('연결 테스트'));

    await waitFor(() => {
      const post = fn.mock.calls
        .map((c) => String(c[0]))
        .some((u) => u.includes('/settings/llm-backend/test'));
      expect(post).toBe(true);
    });
    await waitFor(() => expect(screen.getByText('연결됩니다.')).toBeInTheDocument());
  });

  it('연결 시험 실패 — 서버 오류 사유를 표시하고 주소를 콘솔에 남기지 않는다', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    stubFetch({
      '/settings/llm-backend/test': {
        status: 502,
        body: {
          type: 'about:blank',
          title: 'bad-gateway',
          status: 502,
          detail: '백엔드에 도달하지 못했습니다.',
        },
      },
      '/settings/llm-backend': { status: 200, body: { provider: 'ollama', endpoint: 'x', model: '', configured: true, reachable: false } },
      '/settings': { status: 200, body: testSettings },
    });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('연결 테스트')).toBeInTheDocument());

    fireEvent.click(screen.getByText('연결 테스트'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('백엔드에 도달하지 못했습니다.'),
    );
    // 시크릿·주소 금지: 엔드포인트 문자열이 콘솔에 찍히지 않는다.
    const logged = logSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).not.toContain('127.0.0.1:11434');
    logSpy.mockRestore();
  });

  it('연결 확인 502 store-busy (서버 detail 없음) — 한국어 안내가 보인다 (지시 186)', async () => {
    // 서버 쪽에서 이 자리(설정 화면 연결 확인)에 store-busy 가 실제로 날
    // 여부는 확인하지 않았다 — 화면 식(knownUserMessage)의 동작만 검증한다.
    stubFetch({
      '/settings/llm-backend/test': {
        status: 502,
        body: {
          type: 'https://knowledge-studio.dev/errors/store-busy',
          title: 'Store Busy',
          status: 502,
        },
      },
      '/settings/llm-backend': { status: 200, body: { provider: 'ollama', endpoint: 'x', model: '', configured: true, reachable: false } },
      '/settings': { status: 200, body: testSettings },
    });

    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('연결 테스트')).toBeInTheDocument());

    fireEvent.click(screen.getByText('연결 테스트'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        '그래프 스토어가 다른 작업을 처리 중입니다. 잠시 뒤 다시 시도하세요.',
      ),
    );
  });

  it('백엔드 상태 미설정 — 배너에 미설정으로 표시된다', async () => {
    stubFetch({
      '/settings/llm-backend': {
        status: 200,
        body: { provider: 'ollama', endpoint: '', model: '', configured: false, reachable: false },
      },
      '/settings': { status: 200, body: testSettings },
    });

    render(<SettingsPage />);
    // 지시 339 항목 1: «상태: 미설정 · 도달 불가» 글은 고른 공급자 옆 상태
    // 알약(연결됨/도달 불가 — llmStatus.reachable)으로 옮겼다.
    await waitFor(() =>
      expect(screen.getByTestId('llm-status-pill')).toHaveTextContent('도달 불가'),
    );
  });
});

describe('지시 195 AR — 계정 카드 로그아웃', () => {
  it('계정 카드에 로그아웃 단추가 있고 누르면 /login 으로 간다', async () => {
    stubFetch({
      '/auth/logout': { status: 204, body: null },
      '/settings': { status: 200, body: testSettings },
    });
    render(<SettingsPage />);
    // 지시 339 항목 2: «계정» 카드는 «세션 · 계정» 카드로 합쳐졌다.
    await waitFor(() => expect(screen.getByText('세션 · 계정')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/login'));
  });
});

describe('지시 314 — 목업 복제', () => {
  function stubFull() {
    stubFetch({ '/settings': { status: 200, body: testSettings } });
  }
  it('LLM 카드 각주 «API 키 방식…»이 목 자료로 보인다 (지시 314 (다))', async () => {
    stubFull();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    expect(screen.getByText('API 키 방식(Anthropic/OpenAI/Gemini)은 선택 시 데이터가 외부로 전송됩니다 — 로컬 퍼스트 원칙(P6) 확인 필요').getAttribute('data-mock')).toBe('true');
  });
  it('«저장소 / 데이터 위치» 카드가 없다 (지시 413 — 지시 314 (다) 카드 대체: 스토어 루트는 주는 API 가 없는 가짜 경로)', async () => {
    stubFull();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    expect(screen.queryByText('저장소 / 데이터 위치')).toBeNull();
    expect(screen.queryByText('스토어 루트')).toBeNull();
    expect(screen.queryByText('~/knowledge-studio/ws-local')).toBeNull();
    expect(screen.queryByText('모든 Relate 스토어·백업·아카이브가 이 하위에 생성됩니다 (로컬 전용)')).toBeNull();
  });
  it('«에이전트 연동 (MCP)» 카드와 «복사» 단추가 없다 (지시 413 — 지시 314 (다) 카드 대체: MCP 엔드포인트는 주는 API 가 없는 가짜 값)', async () => {
    stubFull();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    expect(screen.queryByText('에이전트 연동 (MCP)')).toBeNull();
    expect(screen.queryByText('통합 검색 MCP 엔드포인트 (R-SEA-3)')).toBeNull();
    expect(screen.queryByText('http://127.0.0.1:7475/mcp')).toBeNull();
    expect(screen.queryByText('에이전트 지침: 구조 질문→그래프, 의미 질문→하이브리드, 코드 실시간→Gortex')).toBeNull();
    expect(screen.queryByRole('button', { name: '복사' })).toBeNull();
  });
  it('«표시» 카드의 선택 상자 2개가 준비 중 비활성 목 자료다 (지시 421)', async () => {
    stubFull();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    expect(screen.getByText('표시').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('테마').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('검색 기본 정렬').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('안심 모드: AMBIGUOUS 기본 제외 (R-SEA-4)').getAttribute('data-mock')).toBe('true');
    const theme = screen.getByRole('button', { name: '시스템 따름 ▾' });
    expect(theme.getAttribute('data-mock')).toBe('true');
    expect(theme.getAttribute('type')).toBe('button');
    // 지시 421: 비활성 선택 상자 — aria-disabled, title «준비 중인 기능입니다».
    expect(theme).toHaveAttribute('aria-disabled', 'true');
    expect(theme).toHaveAttribute('title', '준비 중인 기능입니다');
    const sort = screen.getByRole('button', { name: '신뢰도 순 ▾' });
    expect(sort.getAttribute('data-mock')).toBe('true');
    expect(sort.getAttribute('type')).toBe('button');
    expect(sort).toHaveAttribute('aria-disabled', 'true');
    expect(sort).toHaveAttribute('title', '준비 중인 기능입니다');
  });
  it('알림·계정 카드 각주가 목 자료로 보인다 (지시 314 (다))', async () => {
    stubFull();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    expect(screen.getByText('경과분은 DELETE /notifications/purge로 정리').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('(R-NTF-4 · 알림은 파생물 — 재구축 가능 R-NTF-3)').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('단일 사용자 세션 쿠키 (API §5) · 비밀번호 변경 시 타 세션 만료').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('계정은 온보딩 1단계에서 생성 (R-AUTH-5~7)').getAttribute('data-mock')).toBe('true');
  });
  it('전체 목 요소 개수 — LLM 각주 1 + 표시 6 + 알림 2 + 계정 2 = 11개 (지시 413: 저장소 4 + MCP 5 제거 — 지시 314 카운트 대체)', async () => {
    stubFull();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(11);
  });
});

// 지시 413 — 사용성 보정 P3: 실제 값과 예시(data-mock) 분리.
describe('지시 413 — 화면 15 실제·예시 분리', () => {
  it('남은 예시 묶음 «표시» 카드에만 «예시» 표시 1개가 있다', async () => {
    stubFetch({ '/settings': { status: 200, body: testSettings } });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    // «표시» 카드(테마·검색 정렬은 주는 API 가 없음) 제목 줄에 1개.
    expect(document.querySelectorAll('[data-mock-note="true"]')).toHaveLength(1);
    const title = screen.getByText('표시');
    expect(title.parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });

  it('뺀 가짜 글 — 스토어 루트 경로·MCP 엔드포인트·«복사» 단추가 없다', async () => {
    stubFetch({ '/settings': { status: 200, body: testSettings } });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    expect(screen.queryByText(/127\.0\.0\.1:7475\/mcp/)).toBeNull();
    expect(screen.queryByText('저장소 / 데이터 위치')).toBeNull();
    expect(screen.queryByText('에이전트 연동 (MCP)')).toBeNull();
    expect(screen.queryByRole('button', { name: '복사' })).toBeNull();
  });

  it('실제 값 자리 — LLM 공급자·모델은 설정 응답 값 그대로 보인다', async () => {
    stubFetch({ '/settings': { status: 200, body: testSettings } });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    // «로컬 Ollama» 선택지는 실제 설정(provider: ollama) 자리다 — 목 표시가 아니다.
    expect(screen.getByText('로컬 Ollama')).toBeInTheDocument();
    expect(screen.queryByText('로컬 Ollama [data-mock]')).toBeNull();
  });
});

// 지시 421 — 사용성 보정 P4: 화면 15 설명 줄 보정 + 준비 중 비활성 선택 상자.
describe('지시 421 — 사용성 보정 (화면 15)', () => {
  it('제목 아래 설명 줄은 지시 413 으로 없어진 카드 이름을 빼고 «LLM 백엔드 · 표시 · 알림 · 세션» 이다', async () => {
    stubFetch({ '/settings': { status: 200, body: testSettings } });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    expect(screen.getByText('LLM 백엔드 · 표시 · 알림 · 세션 (Q3 확정: 웹 설정 화면 필수)')).toBeInTheDocument();
  });

  it('«표시» 카드 선택 상자는 눌러도 확인 대화·요청이 나가지 않는다', async () => {
    const fn = stubFetch({ '/settings': { status: 200, body: testSettings } });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const before = fn.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: '시스템 따름 ▾' }));
    fireEvent.click(screen.getByRole('button', { name: '신뢰도 순 ▾' }));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(fn.mock.calls.length).toBe(before);
    confirmSpy.mockRestore();
  });
});
