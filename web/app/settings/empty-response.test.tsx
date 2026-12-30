/**
 * 설정 화면의 빈 응답 방어 테스트 (지시 52).
 * 확인: 설정 응답이 {} 이거나 중첩 칸(llmBackend·notifications·session)이
 * 빠져도 죽지 않는다, 미처리 오류 0건.
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import SettingsPage from './page';
import { fatalErrors, watchUnhandledErrors } from '@/src/test-utils/unhandled';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => routerStub }));

/** 설정 경로에 답하는 fetch 스텁. */
function stubSettings(body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/settings')) {
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      );
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('설정 화면 — 빈 응답도 죽지 않는다 (지시 52)', () => {
  it('응답이 완전히 비어 있어도 안내를 찍고 화면은 산다', async () => {
    const watch = watchUnhandledErrors();
    try {
      // 설정 칸이 하나도 없다 — 없는 보관 기간을 0 이라 우기지 않고 안내를 찍는다.
      stubSettings({});
      render(<SettingsPage />);

      await waitFor(() =>
        expect(screen.getByText('설정을 불러오지 못했습니다.')).toBeInTheDocument(),
      );
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('중첩 칸이 빠져도 렌더링된다 (빈 값으로)', async () => {
    const watch = watchUnhandledErrors();
    try {
      // llmBackend·notifications·session 통째로 없음 — 정규화가 빈 값으로 채운다.
      // 지시 339: «통합 모드» 카드는 목업대로 없어져(항목 2) 값 'logical'을 마커로
      // 쓸 수 없다 — 대신 설정 응답이 채운 «만료 시간» 입력의 존재로 확인한다.
      stubSettings({ integrationMode: 'logical' });
      render(<SettingsPage />);

      await waitFor(() => expect(screen.getByLabelText('만료 시간')).toBeInTheDocument());
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('중첩 칸에 형이 다른 값이 있어도 죽지 않는다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubSettings({
        integrationMode: 'logical',
        llmBackend: '사용 안 함',
        notifications: { retentionDays: '서른' },
        session: null,
      });
      render(<SettingsPage />);

      // 지시 339: «통합 모드» 카드가 없어져 «만료 시간» 입력으로 대체 (위 시험과 동일).
      await waitFor(() => expect(screen.getByLabelText('만료 시간')).toBeInTheDocument());
      expect(document.body.textContent).not.toContain('undefined');
      expect(document.body.textContent).not.toContain('NaN');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('응답이 배열이어도 죽지 않고 안내를 찍는다', async () => {
    const watch = watchUnhandledErrors();
    try {
      // 배열은 설정 객체가 아니다 — 정규화가 null 을 주고 화면은 안내를 찍는다.
      stubSettings([]);
      render(<SettingsPage />);

      await waitFor(() =>
        expect(screen.getByText('설정을 불러오지 못했습니다.')).toBeInTheDocument(),
      );
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });
});

// 지시 112 D-98 1번 — 세션 만료 입력의 범위 표시.
describe('설정 화면 — 세션 만료 범위 (지시 112 D-98)', () => {
  /** 세션 만료 값을 담은 설정 응답으로 화면을 띄운다. */
  async function renderWithTimeout(minutes: number) {
    stubSettings({
      notifications: { retentionDays: 30 },
      search: { excludeAmbiguous: false },
      session: { timeoutMinutes: minutes },
      llmBackend: { endpoint: '', model: '', connected: false },
    });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText('설정')).toBeInTheDocument());
  }

  it('범위 안(1·1440)이면 오류 표시가 없다', async () => {
    await renderWithTimeout(1);
    // 범위 안 — 세션 만료 입력에 오류 표시가 없다.
    // (상태 박스는 aria-invalid 로 검증한다. 라이브 리전은 스크린리더용
    //  숨김 텍스트라 문서에 상주하므로 화면 표시 검증에 쓰지 않는다.)
    const inputs = screen.getAllByRole('textbox');
    const sessionInput = inputs.find((el) => (el as HTMLInputElement).value === '1');
    expect(sessionInput).toBeDefined();
    expect(sessionInput).not.toHaveAttribute('aria-invalid');

    cleanup();
    await renderWithTimeout(1440);
    expect(screen.getByLabelText('만료 시간')).not.toHaveAttribute('aria-invalid');
  });

  it('범위 밖(0·1441)이면 오류 표시가 뜬다', async () => {
    const 만료오류안내 = /미활동 만료 한도는 1~1440분/;
    // 입력에 이어진 설명 요소를 찾는다. 라이브 리전은 조금 늦게 채워지므로
    // 글자 전체에서 찾으면 타이밍에 따라 같은 문구가 둘로 잡힌다 — 위 시험의
    // 주석과 같은 이유다(지시 137). 라이브 리전은 화면 표시 검증에 쓰지 않는다.
    // 보이는 문구가 정확히 하나라는 단언은 설명 요소를통해 남긴다.
    const 만료오류설명 = async () => {
      const 입력 = screen.getByLabelText('만료 시간');
      expect(입력).toHaveAttribute('aria-invalid', 'true');
      const 참조 = (입력.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
      // 설명 칸 중 이 문구를 담고 있는 것을 고른다 — 라이브 리전은 그 목록에 없다.
      const 후보 = 참조
        .map((아이디) => document.getElementById(아이디))
        .filter((요소) => 요소 !== null);
      const 안내 = 후보.filter((요소) => 만료오류안내.test(요소!.textContent ?? ''));
      expect(안내).toHaveLength(1);
      expect(안내[0]!.textContent ?? '').toMatch(만료오류안내);
      // 라이브 리전은 목록 밖이다 — 설명 칸에 잡히지 않음을 같이 본다.
      expect(
        document.querySelector('[data-astryx-live-region]'),
      ).not.toBeNull();
    };

    await renderWithTimeout(0);
    await 만료오류설명();

    cleanup();
    await renderWithTimeout(1441);
    await 만료오류설명();
  });
});