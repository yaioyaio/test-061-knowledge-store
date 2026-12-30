/**
 * 설정 화면 보정 테스트 (지시 348 화면 15).
 * 3열 카드 세로 정렬, LLM 입력 줄 가로 위치·글자, 제목 줄 단추 폭을 확인한다.
 * fetch 는 전부 가짜.
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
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

  it('«표시» 카드 안 줄 간격이 5px, 제목 아래 3px 이다 (항목 1 나)', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('표시')).toBeInTheDocument());
    const title = screen.getByText('표시');
    expect(title).toHaveStyle({ marginBottom: '3px' });
    const stack = title.parentElement as HTMLElement;
    expect(stack).toHaveStyle({ gap: '5px' });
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

  it('LLM 카드 각주에 위 여백 8px (항목 1)', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('에이전트 연동 (MCP)')).toBeInTheDocument());
    const note = screen.getByText('API 키 방식(Anthropic/OpenAI/Gemini)은 선택 시 데이터가 외부로 전송됩니다 — 로컬 퍼스트 원칙(P6) 확인 필요');
    expect(note).toHaveStyle({ marginTop: '8px' });
  });

  it('MCP 카드 주소 줄 묶음 높이 36px — 각주가 딸려 올라가지 않는다 (항목 2)', async () => {
    stubFetch();
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('에이전트 연동 (MCP)')).toBeInTheDocument());
    const note = screen.getByText(/에이전트 지침/);
    // 각주의 형제(주소 줄 묶음)가 높이 36px.
    const row = note.parentElement?.querySelector('div');
    expect(row).toHaveStyle({ height: '36px' });
  });
});
