/**
 * 설정 화면 보정 테스트 (지시 348 화면 15).
 * 3열 카드 세로 정렬, LLM 입력 줄 가로 위치·글자, 제목 줄 단추 폭을 확인한다.
 * fetch 는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SettingsPage from '../../app/settings/page';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** 설정 조회 성공 스텁. */
function stubFetch() {
  const body = {
    integrationMode: 'standalone',
    llmBackend: { provider: 'ollama', endpoint: 'http://127.0.0.1:11434', model: '' },
    notifications: { retentionDays: 30 },
    search: { excludeAmbiguous: true },
    session: { timeoutMinutes: 1440 },
    'ingest.excludedPatterns': [],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/settings/llm-backend')) {
        return new Response(JSON.stringify({ reachable: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/settings')) {
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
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

describe('지시 348 — 화면 15 보정', () => {
  it('연결 테스트 안내가 항상 보인다 (지시 460)', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('연결 테스트는 저장된 설정으로 확인합니다. 주소나 모델을 바꿨으면 먼저 아래 «저장»을 누르세요.')).toBeInTheDocument());
  });

  it('3열 카드 줄이 세로 정렬이다 — 가장 높은 카드에 못 늘어난다 (항목 1 가)', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    // «표시»·«알림» 카드를 담은 가로 묶음에 alignItems: flex-start 가 있다.
    let el: HTMLElement | null = screen.getByText('표시') as HTMLElement;
    let row: HTMLElement | null = null;
    while (el && !row) {
      el = el.parentElement;
      if (el?.textContent?.includes('표시') && el.textContent?.includes('알림') && el.textContent?.includes('세션 · 계정')) {
        // 세 카드 전체를 담은 첫 묶음이 가로 줄이다.
        const cards = el.querySelectorAll('[data-testid="settings-card"]');
        if (cards.length === 3) row = el;
      }
    }
    expect(row).not.toBeNull();
    expect(row as HTMLElement).toHaveStyle({ alignItems: 'flex-start' });
  });

  it('«표시» 카드 안 줄 간격이 5px, 제목 줄 아래 3px 이다 (항목 1 나 — 지시 413: 제목은 «예시» 표시와 한 줄, 아래 여백은 제목 줄 묶음에)', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('표시')).toBeInTheDocument());
    const title = screen.getByText('표시');
    // 지시 413: 제목 옆에 «예시» 표시가 붙어 제목은 가로 묶음의 첫 글자다 —
    // «제목 아래 3px»는 그 가로 묶음(제목 줄)의 아래 여백이다.
    const titleRow = title.parentElement as HTMLElement;
    expect(titleRow).toHaveStyle({ marginBottom: '3px' });
    const stack = titleRow.parentElement as HTMLElement;
    expect(stack).toHaveStyle({ gap: '5px' });
    expect(titleRow.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });

  it('LLM 입력 줄 — «모델» 라벨 왼쪽 여백 16px, 입력은 고정폭 12px (항목 2)', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('모델')).toBeInTheDocument());
    const modelLabel = screen.getByText('모델');
    expect(modelLabel).toHaveStyle({ marginLeft: '16px', width: '32px' });
    const endpointInput = screen.getByLabelText('엔드포인트') as HTMLInputElement;
    const control = endpointInput.closest('div[style]') as HTMLElement;
    expect(control).toHaveStyle({ fontFamily: 'monospace', fontSize: '12px' });
  });

  it('제목 줄 단추 폭 — 마이그레이션 96px, 통합 모드 설정 110px (항목 3)', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '마이그레이션' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '마이그레이션' })).toHaveStyle({ width: '96px', padding: '0px' });
    expect(screen.getByRole('button', { name: '통합 모드 설정' })).toHaveStyle({ width: '110px', padding: '0px' });
  });
});

describe('지시 353 — 화면 15 보정', () => {
  it('엔드포인트·모델 입력에 ks-input 클래스가 있다', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByLabelText('엔드포인트')).toBeInTheDocument());
    expect(document.querySelector('.ks-input-mono')).not.toBeNull();
    expect(document.querySelector('.ks-input-model')).not.toBeNull();
    expect(document.querySelector('.ks-input-numeric')).not.toBeNull();
  });
});

describe('지시 357 — 화면 15 보정', () => {
  it('세션 카드 라벨이 108px 폭으로 상자 줄이 맞는다', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('세션 · 계정')).toBeInTheDocument());
    const label = screen.getByText('만료 (미활동 후)');
    expect(label).toHaveStyle({ flex: '0 0 108px' });
  });
});

// 지시 369 — 화면 15 보정: LLM 카드 패딩 «14px 24px 20px»·각주 위 8px,
// MCP 카드 주소 줄 묶음 높이 36px (각주가 딸려 올라가지 않게).
// 지시 413: MCP 카드는 제거됨 — 주소 줄 묶음 항목은 «카드 없음» 확인으로 대체.
describe('지시 369 — 화면 15 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('LLM 카드 패딩 «14px 24px 20px» (항목 1)', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    let card: HTMLElement | null = screen.getByText('LLM 백엔드').parentElement;
    while (card && !(card.getAttribute('style') ?? '').includes('padding: 14px 24px 20px')) card = card.parentElement;
    expect(card).not.toBeNull();
  });

  it('LLM 카드 각주에 위 여백 8px (항목 1 — 지시 413: MCP 카드 제거로 전제는 LLM 카드 각주 자신)', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('API 키 방식(Anthropic/OpenAI/Gemini)은 선택 시 데이터가 외부로 전송됩니다 — 로컬 퍼스트 원칙(P6) 확인 필요')).toBeInTheDocument());
    const note = screen.getByText('API 키 방식(Anthropic/OpenAI/Gemini)은 선택 시 데이터가 외부로 전송됩니다 — 로컬 퍼스트 원칙(P6) 확인 필요');
    expect(note).toHaveStyle({ marginTop: '8px' });
  });

  it('«에이전트 연동 (MCP)» 카드가 없다 (지시 413 — 지시 369 항목 2 카드 대체: MCP 엔드포인트는 주는 API 가 없는 가짜 값)', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    expect(screen.queryByText('에이전트 연동 (MCP)')).toBeNull();
    expect(screen.queryByText(/에이전트 지침/)).toBeNull();
  });
});

// 지시 378 화면 15 보정: LLM 줄에서 «로컬 Ollama» 라디오를 맨 앞(목업 원
// 중심 x≈292)으로, 상태 알약(x≈420)은 그 옆에. «사용 안 함»·«OpenAI 호환»은
// 지우지 않고 동작·저장 값은 그대로.
// 지시 382 화면 15: «사용 안 함»·«OpenAI 호환»을 아래 줄이 아니라 «로컬
// Ollama» 줄 오른쪽 빈 자리(같은 그룹)로 옮겼다 — 두 그룹 단정을 한 그룹
// 단정으로 정확히 갱신한다(삭제·느슨화 아님).
describe('지시 378 — 화면 15 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function radiogroupOf(el: HTMLElement): HTMLElement | null {
    let node: HTMLElement | null = el;
    while (node && node !== document.body) {
      if (node.getAttribute('role') === 'radiogroup') return node;
      node = node.parentElement;
    }
    return null;
  }

  it('«로컬 Ollama»가 줄 맨 앞 — 상태 알약 «도달 불가»가 같은 줄에 붙는다', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    const ollama = screen.getByLabelText('로컬 Ollama');
    const group = radiogroupOf(ollama);
    expect(group).not.toBeNull();
    expect(group).toContainElement(ollama);
    expect(screen.getByTestId('llm-status-pill')).toHaveTextContent('도달 불가');
    const pill = screen.getByTestId('llm-status-pill');
    expect(group).toContainElement(pill);
    // 지시 382: «로컬 Ollama»가 그룹 안에서 첫 번째 선택지다 (줄 맨 앞).
    // 카드는 네이티브 라디오 입력(type=radio)을 쓴다 — 그룹 안 입력 순서로 확인.
    const radios = Array.from(group?.querySelectorAll('input[type="radio"]') ?? []);
    expect(radios[0]).toBe(ollama);
  });

  it('«사용 안 함»·«OpenAI 호환»은 «로컬 Ollama» 뒤 같은 줄에 있다 — 지워지지 않는다', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    const none = screen.getByLabelText('사용 안 함');
    const openai = screen.getByLabelText('OpenAI 호환');
    const ollama = screen.getByLabelText('로컬 Ollama');
    // 지시 382: 세 선택지가 한 그룹(한 줄)에 있다 — «로컬 Ollama» 다음 순서.
    const group = radiogroupOf(ollama);
    expect(group).not.toBeNull();
    expect(group).toContainElement(none);
    expect(group).toContainElement(openai);
    expect(radiogroupOf(none)).toBe(group);
    expect(radiogroupOf(openai)).toBe(group);
    // 줄 안 순서: «로컬 Ollama» < «사용 안 함» < «OpenAI 호환».
    expect(ollama.compareDocumentPosition(none) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(none.compareDocumentPosition(openai) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('동작·저장 값 그대로 — «사용 안 함»을 누르면 고른 쪽이 바뀌고 알약이 그쪽으로 간다', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    // 기본 공급자 'ollama' — 알약은 «로컬 Ollama» 옆에 있다.
    expect(screen.getByTestId('llm-status-pill')).toBeInTheDocument();
    const ollama = screen.getByLabelText('로컬 Ollama');
    // 카드의 인터랙션 표면은 aria-label 단추가 있다 — 알약은 그 안에 없다
    // (형제). 알약은 라디오 글자 «로컬 Ollama»와 같은 카드 줄(입력의 조상
    // 체인) 안에 있다: 입력에서 올라가 알약의 조상까지 겹치는 요소 확인.
    let overlap: HTMLElement | null = ollama.parentElement;
    while (overlap && !overlap.contains(screen.getByTestId('llm-status-pill'))) {
      overlap = overlap.parentElement;
    }
    expect(overlap).not.toBeNull();
    // «사용 안 함» 클릭 — 고른 공급자가 바뀌고 알약이 그쪽으로 이동한다
    // (알약은 고른 공급자에게만 붙는다 — 지시 339 동작 그대로, 저장 값 유지).
    const none = screen.getByLabelText('사용 안 함');
    fireEvent.click(none);
    await waitFor(() => {
      let shared: HTMLElement | null = none.parentElement;
      while (shared && !shared.contains(screen.getByTestId('llm-status-pill'))) {
        shared = shared.parentElement;
      }
      expect(shared).not.toBeNull();
      expect(shared).toContainElement(none);
    });
    // 알약은 «로컬 Ollama» 글자 줄 밖에 있다 — 글자요소가 알약의 조상이 아니다.
    expect(ollama.closest('[data-testid="llm-status-pill"]')).toBeNull();
  });
});

// 지시 382 — 화면 15 보정: ① 지시 378에서 아래 줄로 내린 선택지(«사용 안 함»·
// «OpenAI 호환»)를 «로컬 Ollama» 줄 오른쪽 빈 자리(같은 그룹)로 되돌려 LLM
// 카드 높이를 목업(190)에 가깝게. ② 상태 알약 왼쪽 끝 x≈420 고정(글자 끝에서
// +34). ③ 표시·알림 카드 아래 끝을 같은 줄에(두 카드만 늘리는 래퍼).
describe('지시 382 — 화면 15 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('세 선택지가 한 줄(한 그룹)이다 — «로컬 Ollama» 다음 «사용 안 함»·«OpenAI 호환»', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    const ollama = screen.getByLabelText('로컬 Ollama');
    const none = screen.getByLabelText('사용 안 함');
    const openai = screen.getByLabelText('OpenAI 호환');
    // 한 그룹 안 세 입력 —radios[0..2] 순서 그대로.
    let group: HTMLElement | null = ollama;
    while (group && group.getAttribute('role') !== 'radiogroup') group = group.parentElement;
    const radios = Array.from(group?.querySelectorAll('input[type="radio"]') ?? []);
    expect(radios).toHaveLength(3);
    expect(radios[0]).toBe(ollama);
    expect(radios[1]).toBe(none);
    expect(radios[2]).toBe(openai);
  });

  it('상태 알약은 글자 뒤 간격이 아니라 고정 간격(marginLeft 34px)이다', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    const pill = screen.getByTestId('llm-status-pill');
    // «로컬 Ollama» 글자 끝(약 386)에서 왼쪽 끝 x≈420 — +34 고정.
    expect(pill).toHaveStyle({ marginLeft: '34px' });
  });

  it('표시·알림 카드는 같은 높이로 늘리는래퍼 안에 있고 «세션 · 계정»은 밖이다', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('LLM 백엔드')).toBeInTheDocument());
    const display = screen.getByText('표시');
    const notif = screen.getByText('알림');
    const session = screen.getByText('세션 · 계정');
    // 표시·알림 카드의 공통 조상(래퍼)이 alignItems: stretch — 아래 끝 같은 줄.
    let wrapper: HTMLElement | null = display;
    while (wrapper && !wrapper.contains(notif)) wrapper = wrapper.parentElement;
    expect(wrapper).not.toBeNull();
    expect(wrapper).toHaveStyle({ alignItems: 'stretch' });
    // «세션 · 계정»은 그 래퍼 밖이다 — 늘리지 않는다.
    expect(wrapper).not.toContainElement(session);
  });
});
