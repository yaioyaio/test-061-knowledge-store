/**
 * 홈 화면 테스트 (지시 63 D-49 — 호스트 가드 거부 안내).
 * 개요 화면은 버킷 목록·통계를 불러온다. 서버가 403 host-not-allowed 를
 * 보내면 그 안내 문구가 화면에 보여야 한다. 다른 403 은 기존 고정 문구.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import OverviewPage from './page';
import { watchUnhandledErrors } from '@/src/test-utils/unhandled';

const replaceMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock, push: vi.fn(), refresh: vi.fn() }),
}));

/** 버킷 목록·통계 요청에 대한 응답을 조립한다. */
function stubFetch(
  bucketStatus: number,
  bucketBody: unknown,
  statsStatus = 200,
  statsBody: unknown = { buckets: 0, nodes: 0, links: 0, available: true }
) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/auth/session')) {
      return new Response(JSON.stringify({ authenticated: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/buckets')) {
      return new Response(JSON.stringify(bucketBody), {
        status: bucketStatus,
        headers: { 'Content-Type': 'application/problem+json' },
      });
    }
    if (url.endsWith('/workspace/stats')) {
      return new Response(JSON.stringify(statsBody), {
        status: statsStatus,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/workspace')) {
      return new Response(JSON.stringify({ name: '워크스페이스' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ items: [], count: 0 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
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

describe('홈 화면 — 호스트 가드 거부 안내 (지시 63 D-49)', () => {
  it('버킷 목록이 403 host-not-allowed — ALLOWED_HOSTS 안내 문구가 보인다', async () => {
    const watch = watchUnhandledErrors();
    stubFetch(
      403,
      {
        type: 'https://knowledge-studio.dev/errors/host-not-allowed',
        title: 'Host Not Allowed',
        status: 403,
      }
    );
    try {
      render(<OverviewPage />);
      await waitFor(() =>
        expect(screen.getByText(/ALLOWED_HOSTS/)).toBeTruthy()
      );
      expect(screen.getByText(/이 주소로는 서버에 요청할 수 없습니다/)).toBeTruthy();
      expect(watch.errors()).toEqual([]);
    } finally {
      watch.restore();
    }
  });

  it('통계가 403 host-not-allowed — 통계 칸에 안내 문구가 보인다', async () => {
    const watch = watchUnhandledErrors();
    stubFetch(
      200,
      { items: [], count: 0 },
      403,
      {
        type: 'https://knowledge-studio.dev/errors/host-not-allowed',
        title: 'Host Not Allowed',
        status: 403,
      }
    );
    try {
      render(<OverviewPage />);
      await waitFor(() =>
        expect(screen.getByText(/이 주소로는 서버에 요청할 수 없습니다/)).toBeTruthy()
      );
      expect(watch.errors()).toEqual([]);
    } finally {
      watch.restore();
    }
  });

  it('버킷 목록이 다른 403 — 기존 고정 문구', async () => {
    const watch = watchUnhandledErrors();
    stubFetch(
      403,
      {
        type: 'https://knowledge-studio.dev/errors/single-user-locked',
        title: 'Single User Locked',
        status: 403,
        detail: '계정이 잠겼습니다.',
      }
    );
    try {
      render(<OverviewPage />);
      await waitFor(() =>
        expect(screen.getByText('계정이 잠겼습니다.')).toBeTruthy()
      );
      expect(screen.queryByText(/ALLOWED_HOSTS/)).toBeNull();
      expect(watch.errors()).toEqual([]);
    } finally {
      watch.restore();
    }
  });
});
describe('지시 274 — 개요 버킷별 노드·엣지 수', () => {
  function stubOverviewWithStats(statsBody: unknown) {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/session')) return new Response(JSON.stringify({ authenticated: true }), { status: 200 });
      if (url.endsWith('/buckets')) return new Response(JSON.stringify({ items: [{ id: 'bkt-1', name: '현재 리서치', ingestMode: 'manual', sortOrder: 1, integrationException: false, state: 'active', createdAt: '2026-12-01T00:00:00Z' }], count: 1 }), { status: 200 });
      if (url.endsWith('/workspace/stats')) return new Response(JSON.stringify({ buckets: 1, nodes: 0, links: 0, available: true }), { status: 200 });
      if (url.endsWith('/workspace')) return new Response(JSON.stringify({ name: '워크스페이스' }), { status: 200 });
      if (url.includes('/buckets/bkt-1/stats')) return new Response(JSON.stringify(statsBody), { status: 200 });
      return new Response(JSON.stringify({ items: [], count: 0 }), { status: 200 });
    }));
  }
  it('값이 있으면 노드 89 · 엣지 140이 보인다', async () => {
    stubOverviewWithStats({ bucketId: 'bkt-1', name: '현재 리서치', state: 'active', ingest: { jobCount: 0, queuedCount: 0, runningCount: 0 }, review: { pendingCount: 0 }, graph: { available: true, nodeCount: 89, relCount: 140 }, meta: { note: '' } });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('노드 89 · 엣지 140')).toBeInTheDocument());
  });
  it('값이 없으면 노드 — · 엣지 — 줄이 보인다', async () => {
    stubOverviewWithStats({ bucketId: 'bkt-1', name: '현재 리서치', state: 'active', ingest: { jobCount: 0, queuedCount: 0, runningCount: 0 }, review: { pendingCount: 0 }, graph: { available: false }, meta: { note: '' } });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByTestId('overview-bucket-counts')).toHaveTextContent('노드 — · 엣지 —'));
  });
});

describe('지시 315 — 목업 복제', () => {
  it('버킷이 비어 있으면 목업 예시 카드 3장이 목 자료로 보인다 (지시 315 (다))', async () => {
    stubFetch(200, { items: [], count: 0 });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('코드 / 프로젝트')).toBeInTheDocument());
    expect(screen.getByText('자동 인제스트').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('노드 1,204 · 엣지 3,871').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('스토어: ws-local/code.rl').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('백엔드: Gortex (실시간)').getAttribute('data-mock')).toBe('true');
    expect(screen.getByRole('button', { name: '저장소 관리 →' }).getAttribute('type')).toBe('button');
    expect(screen.getByText('지식 / 문서').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('반자동 시맨틱 추출').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('개인 노트').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('마크다운 원본').getAttribute('data-mock')).toBe('true');
    expect(screen.getByRole('button', { name: '노트 열기 →' }).getAttribute('data-mock')).toBe('true');
  });
  it('빈 상태 목 요소 개수 — 예시 카드 3장 × 6요소 = 18개', async () => {
    stubFetch(200, { items: [], count: 0 });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('코드 / 프로젝트')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(18);
  });
  it('버킷이 1개 이상이면 예시 카드는 없다 (규칙 6 — 실제 목록 옆 미혼합)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/session')) return new Response(JSON.stringify({ authenticated: true }), { status: 200 });
      if (url.endsWith('/buckets')) return new Response(JSON.stringify({ items: [{ id: 'bkt-1', name: '현재 리서치', ingestMode: 'manual', sortOrder: 1, integrationException: false, state: 'active', createdAt: '2026-12-01T00:00:00Z' }], count: 1 }), { status: 200 });
      if (url.endsWith('/workspace/stats')) return new Response(JSON.stringify({ buckets: 1, nodes: 0, links: 0, available: true }), { status: 200 });
      if (url.endsWith('/workspace')) return new Response(JSON.stringify({ name: '워크스페이스' }), { status: 200 });
      return new Response(JSON.stringify({ items: [], count: 0 }), { status: 200 });
    }));
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    expect(screen.queryByText('코드 / 프로젝트')).toBeNull();
    expect(screen.queryByText('지식 / 문서')).toBeNull();
    expect(screen.queryByText('개인 노트')).toBeNull();
    // 지시 446: 목 스토어 줄을 지웠다 — 백엔드 목 줄 1개만 남는다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(1);
  });
});

describe('지시 333 — 화면 01 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('카운트가 없어도 노드 — · 엣지 — 줄과 백엔드 목 줄이 보인다 (지시 446: 목 스토어 줄 없음)', async () => {
    stubFetch(200, { items: [{ id: 'b1', name: '테스트 버킷', ingestMode: 'manual' }], count: 1 });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByTestId('overview-bucket-counts')).toHaveTextContent('노드 — · 엣지 —'));
    // 지시 446: 항상 보이는 가짜 경로 «스토어: ws-local/bucket.rl» 은 지웠다.
    expect(screen.queryByText('스토어: ws-local/bucket.rl')).not.toBeInTheDocument();
    expect(screen.getByText('백엔드: —')).toBeInTheDocument();
  });
  it('격자 행 간격이 24px이다', async () => {
    stubFetch(200, { items: [{ id: 'b1', name: '테스트 버킷', ingestMode: 'manual' }], count: 1 });
    const { container } = render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('테스트 버킷')).toBeInTheDocument());
    const grid = container.querySelector('.astryx-grid');
    expect(grid?.getAttribute('style')).toContain('gap: 24px 20px');
  });
});

describe('지시 343 — 화면 01 보정', () => {
  it('카드 격자 폭이 988px이고 세로 간격이 0이다', async () => {
    stubFetch(200, { items: [{ id: 'b1', name: '버킷 1', ingestMode: 'auto' }], count: 1 });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('버킷 1')).toBeInTheDocument());
    let el: HTMLElement | null = screen.getByText('버킷 1');
    let found = '';
    while (el) { const s = el.getAttribute('style') ?? ''; if (s.includes('grid-template-columns')) { found = s; break; } el = el.parentElement; }
    expect(found).toContain('repeat(3, 316px)');
    expect(found).toContain('width: 988px');
  });
});

describe('지시 368 — 화면 01 보정', () => {
  it('카드 Grid가 9px 아래이고 링크 여백이 0이다', async () => {
    stubFetch(200, { items: [{ id: 'b1', name: '지식', ingestMode: 'manual' }], count: 1 });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getAllByText('버킷 대시보드 →').length).toBeGreaterThanOrEqual(1));
    const link = screen.getAllByText('버킷 대시보드 →')[0].closest('a') as HTMLElement;
    expect(link.style.paddingBottom).toBe('0px');
  });
});

describe('지시 383 — 화면 01 보정', () => {
  it('점선 카드 글은 줄 간격 20px이고 워크스페이스 구역은 폭 988px로 제한된다', async () => {
    stubFetch(200, { items: [], count: 0 });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('+ 버킷 추가')).toBeInTheDocument());
    const title = screen.getByText('+ 버킷 추가');
    expect(title.style.lineHeight).toBe('20px');
    const desc = screen.getByText('메타데이터(레이블)로 생성 · 재배치 가능');
    expect(desc.style.lineHeight).toBe('20px');
    const card = title.closest('div')?.parentElement as HTMLElement;
    expect(card.style.padding).toBe('38px 24px');
    const heading = screen.getByText('워크스페이스');
    expect(heading.parentElement?.style.maxWidth).toBe('988px');
    const logout = screen.getByRole('button', { name: '로그아웃' });
    expect(logout.style.maxWidth).toBe('988px');
  });
});

describe('지시 405 — 화면 01 보정', () => {
  it('세션 식별 값을 보이지 않고 «로그인 만료:»만 보인다', async () => {
    stubFetch(200, { items: [], count: 0 });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('워크스페이스')).toBeInTheDocument());
    expect(screen.queryByText(/세션:/)).not.toBeInTheDocument();
    expect(screen.getByText(/로그인 만료:/)).toBeInTheDocument();
  });
});

// 지시 425 — 사용성 보정 P4: 화면 01 예시 카드 단추·«예시» 표시.
describe('지시 425 — 사용성 보정 (화면 01)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('예시 카드 «노트 열기 →» 단추는 비활성(title «예시 화면의 단추입니다»)이고 카드 제목 줄에 «예시» 표시가 있다', async () => {
    stubFetch(200, { items: [], count: 0 });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('코드 / 프로젝트')).toBeInTheDocument());
    const open = screen.getByRole('button', { name: '노트 열기 →' });
    expect(open).toHaveAttribute('disabled');
    expect(open).toHaveAttribute('aria-disabled', 'true');
    expect(open).toHaveAttribute('title', '예시 화면의 단추입니다');
    const before = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.length;
    expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before);
    expect(screen.getByText('코드 / 프로젝트').parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });
});
