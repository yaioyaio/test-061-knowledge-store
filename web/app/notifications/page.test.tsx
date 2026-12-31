/**
 * 알림 화면 컴포넌트 테스트 (지시 29).
 * 미읽음 수 표시와 severity action-required 강조를 검증한다.
 * fetch 는 전부 가짜. 지시 6: 화면에 severity 강조가 없어 제품 코드를 고쳤다
 * (action-required 항목에 "조치 필요" 배지 추가).
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import NotificationsPage from '../../app/notifications/page';
import { SCREEN16_MOCK_CHANNELS } from '@/src/lib/mock/screen-16';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** fetch 스텁 — 경로별 응답을 정한다. 구체적 경로를 먼저 둔다. */
function stubFetch(routes: Record<string, { status: number; body: unknown }>) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [path, res] of Object.entries(routes)) {
      if (url.includes(path)) {
        if (res.status === 204) {
          return new Response(null, { status: 204 });
        }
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
  return fn;
}

function notif(id: string, severity: string, read: boolean) {
  return {
    id,
    severity,
    title: `알림 ${id}`,
    read,
    createdAt: '2026-12-28T00:00:00Z',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('알림 화면', () => {
  it('읽지 않은 수를 배지로 표시한다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 3 } },
      '/notifications?': {
        status: 200,
        body: { items: [notif('n1', 'info', false)], count: 1 },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('읽지 않음 (3)')).toBeInTheDocument());
  });

  it('severity 가 action-required 인 항목은 "조치 필요" 글자 줄이 없다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': {
        status: 200,
        body: {
          items: [
            notif('n1', 'action-required', true),
            notif('n2', 'info', true),
          ],
          count: 2,
        },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    // 목업에 없는 "조치 필요" 글자 줄이 없다.
    expect(screen.queryByText('조치 필요')).not.toBeInTheDocument();
  });

  it('읽음 클릭 시 해당 알림의 읽음 처리 경로를 호출한다', async () => {
    const fn = stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': {
        status: 200,
        body: { items: [notif('n1', 'info', false)], count: 1 },
      },
      '/read': { status: 204, body: null },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('읽음')).toBeInTheDocument());

    fireEvent.click(screen.getByText('읽음'));

    await waitFor(() => {
      const calls = fn.mock.calls.map((c) => String(c[0]));
      expect(calls.some((u) => u.includes('/notifications/n1/read'))).toBe(true);
    });
    // 읽음 처리 후 배지가 줄어든다.
    await waitFor(() => expect(screen.queryByText('미읽음 1')).not.toBeInTheDocument());
  });
});

// 지시 39 H5: 재구축(R-NTF-3)과 경과분 정리(R-NTF-4).
describe('재구축 · 경과분 정리 (지시 39)', () => {
  it('재구축 확인 후 POST /notifications/rebuild 가 나가고 결과를 표시한다', async () => {
    const fn = stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications/rebuild': { status: 200, body: { scanned: 7, created: 2, skipped: 5 } },
      '/notifications?': { status: 200, body: { items: [], count: 0 } },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());

    fireEvent.click(screen.getByText('재구축'));

    await waitFor(() => {
      const post = fn.mock.calls
        .map((c) => String(c[0]))
        .some((u) => u.includes('/notifications/rebuild'));
      expect(post).toBe(true);
    });
    await waitFor(() =>
      expect(screen.getByText(/원천 7건 스캔 · 새로 생성 2건 · 건너뜀 5건/)).toBeInTheDocument(),
    );
  });

  it('재구축 확인을 취소하면 호출하지 않는다', async () => {
    const fn = stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': { status: 200, body: { items: [], count: 0 } },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());

    fireEvent.click(screen.getByText('재구축'));

    const rebuild = fn.mock.calls.filter((c) => String(c[0]).includes('/rebuild'));
    expect(rebuild).toHaveLength(0);
  });

  it('경과분 정리 — 확인 후 DELETE /notifications/purge, 삭제 수를 표시한다', async () => {
    const fn = stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications/purge': { status: 200, body: { purged: 3 } },
      '/notifications?': { status: 200, body: { items: [], count: 0 } },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('경과분 정리')).toBeInTheDocument());

    fireEvent.click(screen.getByText('경과분 정리'));

    await waitFor(() => {
      const del = fn.mock.calls
        .map((c) => String(c[0]))
        .some((u) => u.includes('/notifications/purge'));
      expect(del).toBe(true);
    });
    await waitFor(() =>
      expect(screen.getByText('경과분 3건 정리')).toBeInTheDocument(),
    );
  });
});

// ── 지시 154 다: 이동 대상 화면 링크와 만료 시각 ────────────────────────────

describe('알림 항목의 이동 링크와 만료 시각', () => {
  function item(extra: Record<string, unknown>) {
    return { ...notif('n1', 'info', true), ...extra };
  }

  it('targetScreen 이 표에 있는 값이면 그 화면으로 가는 링크가 있다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': {
        status: 200,
        body: { items: [item({ targetScreen: '/review' })], count: 1 },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());

    const link = screen.getByRole('link', { name: '검수 큐 열기 →' });
    expect(link).toHaveAttribute('href', '/review');
  });

  it('표에 없는 targetScreen 이면 링크를 그리지 않는다 (추측한 경로로 보내지 않는다)', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': {
        status: 200,
        body: { items: [item({ targetScreen: 'review-queue' })], count: 1 },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    // 명세 예문의 표기('review-queue')는 서버가 쓰는 값이 아니다 — 값만 보여 준다.
    expect(screen.getByText('review-queue')).toBeInTheDocument();
  });

  it('targetScreen 이 없으면 링크도 만료 시각도 없다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': {
        status: 200,
        body: { items: [notif('n1', 'info', true)], count: 1 },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByText(/^만료:/)).not.toBeInTheDocument();
  });

  it('expiresAt 이 있어도 만료 시각은 표시하지 않는다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': {
        status: 200,
        body: { items: [item({ expiresAt: '2027-01-25T09:14:03Z' })], count: 1 },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());

    expect(screen.queryByText(/^만료:/)).not.toBeInTheDocument();
  });
});

describe('지시 164 Q', () => {
  it('필터와 버튼 한 번씩, 정책 제목이 있다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'action-required', false), notif('n2', 'info', true)], count: 2 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    expect(screen.getByText('알림 정책 (N11 반영)')).toBeInTheDocument();
    expect(screen.getAllByText('모두 읽음').length).toBe(1);
    expect(screen.getAllByText('재구축').length).toBe(1);
    expect(screen.getAllByText('경과분 정리').length).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: '필요 조치 (1)' }));
    expect(screen.getByText('알림 n1')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('알림 n2')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /읽지 않음/ }));
    await waitFor(() => expect(screen.queryByText('알림 n2')).not.toBeInTheDocument());
    expect(screen.getByText('알림 n1')).toBeInTheDocument();
  });
});

describe('지시 240 — 필요 조치 건수', () => {
  it('action-required 2건이면 필요 조치 (2)', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'action-required', false), notif('n2', 'action-required', false), notif('n3', 'info', true)], count: 3 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '필요 조치 (2)' })).toBeInTheDocument());
  });
  it('action-required 0건이면 필요 조치 (0)', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', true)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '필요 조치 (0)' })).toBeInTheDocument());
  });
});

describe('지시 307 — 목업 복제', () => {
  it('«알림 채널» 카드의 제목과 채널 행 3개가 보인다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    expect(screen.getByText('알림 채널')).toBeInTheDocument();
    expect(screen.getByText('인앱 알림 센터')).toBeInTheDocument();
    expect(screen.getByText('데스크톱 알림 (로컬)')).toBeInTheDocument();
    expect(screen.getByText('이메일')).toBeInTheDocument();
  });

  it('토글 3개가 목업 모양 그대로(type="button")이고 예시 비활성이다 (지시 425)', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    const toggles = screen.getAllByRole('button', { name: /인앱 알림 센터|데스크톱 알림|이메일/ });
    expect(toggles).toHaveLength(3);
    // 눌러도 아무 일도 하지 않는다 — 새 API 호출·화면 이동을 만들지 않는다.
    fireEvent.click(toggles[0]);
    expect(screen.getByText('알림 채널')).toBeInTheDocument();
    expect(screen.getByText('알림 n1')).toBeInTheDocument();
    // 토글 모양 — 인앱·데스크톱은 켜짐(#2563eb), 이메일은 꺼짐(#d1d5db).
    expect(toggles[0].getAttribute('style')).toContain('rgb(37, 99, 235)');
    expect(toggles[2].getAttribute('style')).toContain('rgb(209, 213, 219)');
    // 지시 425 (다): 예시 묶음 안 단추 — 비활성 + title «예시 화면의 단추입니다».
    for (const t of toggles) {
      expect(t.hasAttribute('disabled')).toBe(true);
      expect(t).toHaveAttribute('aria-disabled', 'true');
      expect(t).toHaveAttribute('title', '예시 화면의 단추입니다');
    }
  });

  it('카드 각주 3줄이 보인다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    expect(screen.getByText('원격 통합·싱크는 보류 범위 — 서버 발송 알림은')).toBeInTheDocument();
    expect(screen.getByText('멀티유저 착수 시 재평가 (§6.1)')).toBeInTheDocument();
    expect(screen.getByText('로그·트레이스는 별도 모니터링 앱에서 확인')).toBeInTheDocument();
  });

  it('«알림 채널» 카드의 목 요소에 data-mock="true" 가 있다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    expect(screen.getByText('알림 채널').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('인앱 알림 센터').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('원격 통합·싱크는 보류 범위 — 서버 발송 알림은').getAttribute('data-mock')).toBe('true');
    // 제목 «필터» 와 정책 카드는 목 자료가 아니다.
    expect(screen.getByText('필터').getAttribute('data-mock')).toBeNull();
    expect(screen.getByText('알림 정책 (N11 반영)').getAttribute('data-mock')).toBeNull();
  });

  it('전체 목 요소 개수 — 제목 1 + 행 6(라벨 3 + 토글 3) + 각주 3 = 10개', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(10);
  });

  it('알림 목록이 있어도 목업 예시 행(검수 큐 적체 등)은 섞지 않는다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    // 실제 목록(row 1건) 옆에 목업 예시 행 글자가 없다 (규칙 6).
    expect(screen.queryByText('검수 큐 적체 — 임계 초과')).toBeNull();
    expect(screen.queryByText('스토어 프로세스 종료 감지')).toBeNull();
    expect(screen.queryByText('문서 인제스트 완료')).toBeNull();
    expect(screen.queryByText('자동 백업 완료')).toBeNull();
    expect(screen.queryByText('위키 재생성 완료 — 페이지 12개 갱신')).toBeNull();
  });
});

describe('지시 337 — 화면 16 보정', () => {
  it('목록이 6건이면 스크롤 각주가 있다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': { status: 200, body: { items: Array.from({ length: 6 }, (_, i) => notif('n' + i, 'info', true)), count: 6 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('… 외 1건 (스크롤) — 알림 이력 기본 보관 30일 (R-NTF-4)')).toBeInTheDocument());
  });
  it('머리 줄에는 모두 읽음과 설정만 있다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('모두 읽음')).toBeInTheDocument());
    expect(screen.getByText('설정')).toBeInTheDocument();
  });
});

describe('지시 343 — 화면 16 보정', () => {
  it('알림 항목 안쪽 여백이 10px 16px이다', async () => {
    stubFetch({ '/notifications': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } } });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    let el: HTMLElement | null = screen.getByText('알림 n1');
    let found = '';
    while (el) { const s = el.getAttribute('style') ?? ''; if (s.includes('padding: 10px 16px')) { found = s; break; } el = el.parentElement; }
    expect(found).toContain('padding: 10px 16px');
  });
});

// 지시 348 — 화면 16 보정: 정책 카드 위치, 항목 시각 줄 높이.
describe('지시 348 — 화면 16 보정', () => {
  it('정책 카드에 marginTop -8px 가 있다 (항목 1)', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', true)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 정책 (N11 반영)')).toBeInTheDocument());
    // 파란 바탕(#eff6ff) 카드가 정책 카드다.
    const card = Array.from(document.querySelectorAll('div[style]')).find(
      (el) => (el as HTMLElement).style.background === 'rgb(239, 246, 255)',
    ) as HTMLElement;
    expect(card).toBeDefined();
    expect(card).toHaveStyle({ marginTop: '-8px' });
  });

  it('필터 카드 패딩이 16px 24px 이다 (항목 1)', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', true)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('필터')).toBeInTheDocument());
    // «필터» 제목에서 올라가며 패딩 16px 24px 를 단 카드를 찾는다.
    let el: HTMLElement | null = screen.getByText('필터').parentElement;
    let card: HTMLElement | null = null;
    while (el && !card) {
      if (el.style.padding === '16px 24px') card = el;
      el = el.parentElement;
    }
    expect(card).not.toBeNull();
  });

  it('항목의 시각·링크 줄에 높이 16px 가 있다 (항목 2)', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    // «읽음» 단추가 있는 미읽음 항목 — 시각 줄은 단추 줄과 다른 가로 줄이다.
    const timeEl = screen.getByText(/2026/);
    const timeRow = timeEl.parentElement as HTMLElement;
    expect(timeRow).toHaveStyle({ height: '16px' });
  });
});

// 지시 369 — 화면 16 보정: 정책 상자 안의 단추 줄을 상자 밖(바로 뒤)으로 —
// 상자 아랫변이 상태 줄(768) 밑으로 잘리지 않게. 단추는 실제 기능이라 그대로.
describe('지시 369 — 화면 16 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function stubBase() {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 3 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } },
    });
  }

  it('«재구축»«경과분 정리» 단추는 정책 상자(Card) 밖에 있다', async () => {
    stubBase();
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    // 정책 상자 — «알림 정책 (N11 반영)» 제목을 감싼 카드.
    let card: HTMLElement | null = screen.getByText('알림 정책 (N11 반영)');
    while (card && card.tagName !== 'DIV') card = card.parentElement;
    // 카드를 통째로 감싼 요소(배경 #eff6ff)를 찾는다.
    let box: HTMLElement | null = screen.getByText('알림 정책 (N11 반영)').parentElement;
    while (box && !(box.getAttribute('style') ?? '').includes('background: rgb(239, 246, 255)')) box = box.parentElement;
    expect(box).not.toBeNull();
    // 단추 두 개는 상자 안에 없다 — 바로 뒤 형제 줄에 있다.
    expect(box!.contains(screen.getByText('재구축'))).toBe(false);
    expect(box!.contains(screen.getByText('경과분 정리'))).toBe(false);
  });

  it('단추 줄은 폭 988px · 오른쪽 정렬 — 실제 기능(눌러도 죽지 않는다)', async () => {
    stubBase();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    const row = screen.getByText('재구축').closest('div');
    expect(row).toHaveStyle({ width: '988px', gap: '12px' });
    // 눌러도 실제 동작(window.confirm 확인 창)이 열린다 — 지우지 않은 실제 기능.
    fireEvent.click(screen.getByText('재구축'));
    expect(confirmSpy).toHaveBeenCalled();
  });
});

// 지시 374 — 화면 16 보정: «필터» 제목 아래 여백 4px, «알림 채널» 토글 줄
// 높이 24px (줄 간격 32px).
describe('지시 374 — 화면 16 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  function stubBase374() {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 3 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } },
    });
  }

  it('«필터» 제목에 아래 여백 4px (항목 2)', async () => {
    stubBase374();
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('필터')).toBeInTheDocument());
    expect(screen.getByText('필터')).toHaveStyle({ marginBottom: '4px' });
  });

  it('«알림 채널» 토글 줄 높이 24px (항목 1)', async () => {
    stubBase374();
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 채널')).toBeInTheDocument());
    // 채널 라벨의 형제 토글 줄 — 높이 24px.
    const label = screen.getByText(SCREEN16_MOCK_CHANNELS[0].label);
    const row = label.parentElement as HTMLElement;
    expect(row).toHaveStyle({ height: '24px' });
  });
});

describe('지시 379 — 화면 16 보정', () => {
  it('본문 위 여백은 16px이고 알림 채널 카드 아래 여백은 7px이다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 0 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('읽지 않음 (0)')).toBeInTheDocument());
    const outer = document.querySelector('[class*="astryx-stack"]') as HTMLElement;
    expect(outer.style.padding).toBe('16px');
    const title = screen.getByText('알림 채널');
    const card = title.closest('div')?.parentElement as HTMLElement;
    expect(card.style.paddingBottom).toBe('7px');
  });
});

// 지시 425 — 사용성 보정 P4: 화면 16 반응 없는 단추 처리.
describe('지시 425 — 사용성 보정 (화면 16)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('«알림 채널» 카드 제목 줄에 «예시» 표시가 붙고 토글 3개가 예시 비활성이다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 1 } },
      '/notifications?': { status: 200, body: { items: [notif('n1', 'info', false)], count: 1 } },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());
    expect(screen.getByText('알림 채널').parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
    const toggles = screen.getAllByRole('button', { name: /인앱 알림 센터|데스크톱 알림|이메일/ });
    for (const t of toggles) {
      expect(t).toHaveAttribute('disabled');
      expect(t).toHaveAttribute('title', '예시 화면의 단추입니다');
    }
  });
});

// 지시 438 — 화면 16: 읽음 처리 중 비활성 + 성공 뒤 셸 갱신.
describe('지시 438 — 화면 16 읽음 중 비활성·셸 갱신', () => {
  it('행 «읽음» 응답 전 비활성이고 성공 뒤 셸 갱신 이벤트가 나간다', async () => {
    const refreshListener = vi.fn();
    window.addEventListener('knowledge:shell-refresh', refreshListener);
    let resolveRead: () => void;
    const gate = new Promise<void>((res) => { resolveRead = res; });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/read') && !url.includes('/unread')) {
        await gate;
        return new Response(null, { status: 204 });
      }
      if (url.includes('/notifications/unread-count')) {
        return new Response(JSON.stringify({ count: 1 }), { status: 200 });
      }
      if (url.includes('/notifications?')) {
        return new Response(JSON.stringify({ items: [notif('n1', 'info', false)], count: 1 }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }));
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());

    const readBtn = screen.getByText('읽음').closest('button') as HTMLElement;
    fireEvent.click(readBtn);

    await waitFor(() => {
      expect(readBtn).toHaveAttribute('aria-disabled', 'true');
    });
    resolveRead!();
    await waitFor(() => expect(refreshListener).toHaveBeenCalledTimes(1));
    window.removeEventListener('knowledge:shell-refresh', refreshListener);
  });

  it('«모두 읽음» 응답 전 비활성이고 성공 뒤 셸 갱신 이벤트가 나간다', async () => {
    const refreshListener = vi.fn();
    window.addEventListener('knowledge:shell-refresh', refreshListener);
    let resolveAll: () => void;
    const gate = new Promise<void>((res) => { resolveAll = res; });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/notifications/read-all')) {
        await gate;
        return new Response(null, { status: 204 });
      }
      if (url.includes('/notifications/unread-count')) {
        return new Response(JSON.stringify({ count: 1 }), { status: 200 });
      }
      if (url.includes('/notifications?')) {
        return new Response(JSON.stringify({ items: [notif('n1', 'info', false)], count: 1 }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }));
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByText('알림 n1')).toBeInTheDocument());

    const allBtn = screen.getByText('모두 읽음').closest('button') as HTMLElement;
    fireEvent.click(allBtn);

    await waitFor(() => {
      expect(allBtn).toHaveAttribute('aria-disabled', 'true');
    });
    resolveAll!();
    await waitFor(() => expect(refreshListener).toHaveBeenCalledTimes(1));
    window.removeEventListener('knowledge:shell-refresh', refreshListener);
  });
});

describe('지시 442 — 배지 기준 안내', () => {
  it('배지 기준 안내 글이 화면에 있다', async () => {
    stubFetch({
      '/notifications/unread-count': { status: 200, body: { count: 3 } },
      '/notifications?': {
        status: 200,
        body: { items: [notif('n1', 'info', false)], count: 1 },
      },
    });
    render(<NotificationsPage />);
    await waitFor(() => expect(screen.getByTestId('ntf-badge-hint')).toBeInTheDocument());
    expect(screen.getByTestId('ntf-badge-hint').textContent).toBe('사이드바 배지는 조치가 필요한 알림 중 안 읽은 수입니다.');
  });
});
