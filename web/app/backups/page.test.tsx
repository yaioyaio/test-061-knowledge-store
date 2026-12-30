/**
 * 백업 화면 컴포넌트 테스트 (지시 29).
 * 복원 확인 대화 취소·501 처리를 검증한다. fetch 는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import BackupsPage from '../../app/backups/page';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** fetch 스텁 — 경로별 응답을 정하고 호출을 기록한다. 키는 삽입 순서대로 매칭된다. */
function stubFetch(routes: Record<string, { status: number; body: unknown }>) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [path, res] of Object.entries(routes)) {
      if (url.includes(path)) {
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

const backupItem = {
  id: 'bkp-1',
  kind: 'manual',
  includesGraph: false,
  path: 'backups/bkp-1',
  state: 'succeeded',
  createdAt: '2026-12-28T00:00:00Z',
  sizeBytes: null,
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('백업 화면', () => {
  it('복원 확인 대화를 취소하면 복원 호출이 없다', async () => {
    const fn = stubFetch({
      '/backups': { status: 200, body: { items: [backupItem], count: 1 } },
    });
    // 확인 대화에서 취소.
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('복원')).toBeInTheDocument());

    fireEvent.click(screen.getByText('복원'));
    await new Promise((r) => setTimeout(r, 100));

    expect(confirmSpy).toHaveBeenCalled();
    const restoreCalls = fn.mock.calls.filter((c) => String(c[0]).includes('/restore'));
    expect(restoreCalls).toHaveLength(0);
  });

  it('복원이 501 이면 "아직 지원하지 않는 기능입니다" 를 표시한다', async () => {
    // '/restore' 는 '/backups' 부분 문자열이므로 구체적 경로를 먼저 둔다.
    stubFetch({
      '/restore': {
        status: 501,
        body: { type: 'about:blank', title: '미구현', status: 501, detail: '아직 지원하는 기능이 아닙니다' },
      },
      '/backups': { status: 200, body: { items: [backupItem], count: 1 } },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('복원')).toBeInTheDocument());

    fireEvent.click(screen.getByText('복원'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('아직 지원하지 않는 기능입니다.'),
    );
  });

  it('복원이 성공하면 완료 메시지와 복원된 파일 수를 표시한다', async () => {
    // '/restore' 는 '/backups' 부분 문자열이므로 구체적 경로를 먼저 둔다.
    stubFetch({
      '/restore': { status: 200, body: { id: 'bkp-1', restoredFiles: 3 } },
      '/backups': { status: 200, body: { items: [backupItem], count: 1 } },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('복원')).toBeInTheDocument());

    fireEvent.click(screen.getByText('복원'));

    await waitFor(() =>
      expect(screen.getByText('복원이 완료되었습니다. (3개 파일)')).toBeInTheDocument(),
    );
  });
});

describe('지시 156 L', () => {
  it('L-1 부제와 백업 생성 하나, L-3 표 머리, L-4 카드가 있다', async () => {
    stubFetch({ '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText(/Relate clone 기반 스냅샷 백업/)).toBeInTheDocument());
    expect(screen.getAllByText('백업 생성')).toHaveLength(1);
    expect(screen.getByText('백업')).toBeInTheDocument();
    expect(screen.getByText('백업 스냅샷 (1)')).toBeInTheDocument();
    expect(screen.getByText('backups/bkp-1')).toBeInTheDocument();
    expect(screen.getByText('복원')).toBeInTheDocument();
  });
});

describe('지시 197 AT — 아카이브 구역', () => {
  const archiveItems = [
    { bucketId: 'bkt-1', name: '코드', archivedAt: '2026-12-28T00:00:00Z' },
    { bucketId: 'bkt-2', name: '지식', archivedAt: '2026-12-29T00:00:00Z' },
  ];
  it('아카이브 2개면 이름 둘과 시각이 보인다', async () => {
    stubFetch({
      '/backups/archives': { status: 200, body: { items: archiveItems, count: 2 } },
      '/backups': { status: 200, body: { items: [backupItem], count: 1 } },
    });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('아카이브 (읽기 전용)')).toBeInTheDocument());
    expect(screen.getByText('코드')).toBeTruthy();
    expect(screen.getByText('지식')).toBeTruthy();
    expect(screen.getByText('bkt-1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '완전 삭제' })).toBeNull();
  });
  it('0개면 빈 상태 글자가 있다', async () => {
    stubFetch({
      '/backups/archives': { status: 200, body: { items: [], count: 0 } },
      '/backups': { status: 200, body: { items: [backupItem], count: 1 } },
    });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('아카이브된 버킷이 없습니다.')).toBeInTheDocument());
  });
  it('아카이브 불러오기가 실패해도 백업 목록은 보이고 구역 안에 오류 글자가 있다', async () => {
    stubFetch({
      '/backups/archives': { status: 500, body: { type: 'about:blank', title: '서버 오류', status: 500 } },
      '/backups': { status: 200, body: { items: [backupItem], count: 1 } },
    });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('backups/bkp-1')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  });
  it('이동 글자가 /buckets 로 간다', async () => {
    stubFetch({
      '/backups/archives': { status: 200, body: { items: archiveItems, count: 2 } },
      '/backups': { status: 200, body: { items: [backupItem], count: 1 } },
    });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getAllByText(/버킷 관리에서 복원/)).toHaveLength(2));
    expect(screen.getAllByText(/버킷 관리에서 복원/)[0].closest('a')?.getAttribute('href')).toBe('/buckets');
  });
});

describe('지시 215 DA — 백업 표 크기 열', () => {
  function renderWith(sizeBytes: number | null) {
    stubFetch({ '/backups': { status: 200, body: { items: [{ ...backupItem, sizeBytes }], count: 1 } } });
    render(<BackupsPage />);
    return waitFor(() => expect(screen.getByText('backups/bkp-1')).toBeInTheDocument());
  }
  it('머리띠에 크기 열이 있다', async () => {
    await renderWith(512);
    expect(screen.getByText('크기')).toBeInTheDocument();
  });
  it('1288490188은 1.2 GB이다', async () => {
    await renderWith(1288490188);
    expect(screen.getByText('1.2 GB')).toBeInTheDocument();
  });
  it('90177536은 86 MB이다', async () => {
    await renderWith(90177536);
    expect(screen.getByText('86 MB')).toBeInTheDocument();
  });
  it('512은 512 B이다', async () => {
    await renderWith(512);
    expect(screen.getByText('512 B')).toBeInTheDocument();
  });
  it('null은 —이다', async () => {
    await renderWith(null);
    expect(screen.getByTestId('backup-col-size')).toHaveTextContent('—');
  });
});

describe('지시 231 — 백업 목록 50건씩', () => {
  function manyItems(n: number) {
    return Array.from({ length: n }, (_, i) => ({
      id: `bkp-${i + 1}`,
      kind: 'manual',
      includesGraph: false,
      path: `backups/bkp-${i + 1}`,
      state: 'succeeded',
      createdAt: '2026-12-28T00:00:00Z',
      sizeBytes: null,
    }));
  }
  function stubMany(n: number) {
    return stubFetch({ '/backups': { status: 200, body: { items: manyItems(n), count: n } } });
  }
  function restoreCount() {
    return screen.getAllByRole('button', { name: '복원' }).length;
  }
  it('120건이면 처음에 50건만 그리고 더 보기 (남은 70건)이 보인다', async () => {
    stubMany(120);
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('백업 스냅샷 (120)')).toBeInTheDocument(), { timeout: 5000 });
    await waitFor(() => expect(restoreCount()).toBe(50), { timeout: 5000 });
    await waitFor(() => expect(screen.getByRole('button', { name: '더 보기 (남은 70건)' })).toBeInTheDocument(), { timeout: 5000 });
  });
  it('한 번 누르면 100건과 더 보기 (남은 20건)', async () => {
    stubMany(120);
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '더 보기 (남은 70건)' })).toBeInTheDocument(), { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: '더 보기 (남은 70건)' }));
    await waitFor(() => expect(restoreCount()).toBe(100), { timeout: 5000 });
    await waitFor(() => expect(screen.getByRole('button', { name: '더 보기 (남은 20건)' })).toBeInTheDocument(), { timeout: 5000 });
    await waitFor(() => expect(screen.getByText('백업 스냅샷 (120)')).toBeInTheDocument(), { timeout: 5000 });
  });
  it('한 번 더 누르면 120건이고 단추가 없다', async () => {
    stubMany(120);
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '더 보기 (남은 70건)' })).toBeInTheDocument(), { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: '더 보기 (남은 70건)' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '더 보기 (남은 20건)' })).toBeInTheDocument(), { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: '더 보기 (남은 20건)' }));
    await waitFor(() => expect(restoreCount()).toBe(120), { timeout: 5000 });
    await waitFor(() => expect(screen.queryByRole('button', { name: /더 보기/ })).toBeNull(), { timeout: 5000 });
  });
  it('50건 이하면 단추가 없다', async () => {
    stubMany(50);
    render(<BackupsPage />);
    await waitFor(() => expect(restoreCount()).toBe(50), { timeout: 5000 });
    await waitFor(() => expect(screen.queryByRole('button', { name: /더 보기/ })).toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(screen.getByText('백업 스냅샷 (50)')).toBeInTheDocument(), { timeout: 5000 });
  });
});

describe('지시 306 — 목업 복제', () => {
  it('«복원 정책» 카드에 목업 본문 줄 2개가 보인다', async () => {
    stubFetch({ '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('백업 스냅샷 (1)')).toBeInTheDocument());
    expect(screen.getByText('복원 정책')).toBeInTheDocument();
    expect(
      screen.getByText('복원은 대상 스토어를 새 위치로 생성 후 전환합니다 (기존 스토어 덮어쓰기 없음 — 실수 방지).'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('완전 삭제는 확인 절차 후 가능하며, 마크다운 원본(P1)은 백업 대상과 무관하게 항상 보존됩니다.'),
    ).toBeInTheDocument();
  });

  it('«복원 정책» 본문 줄에 data-mock="true" 가 있다', async () => {
    stubFetch({ '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('백업 스냅샷 (1)')).toBeInTheDocument());
    const line1 = screen.getByText('복원은 대상 스토어를 새 위치로 생성 후 전환합니다 (기존 스토어 덮어쓰기 없음 — 실수 방지).');
    const line2 = screen.getByText('완전 삭제는 확인 절차 후 가능하며, 마크다운 원본(P1)은 백업 대상과 무관하게 항상 보존됩니다.');
    expect(line1.getAttribute('data-mock')).toBe('true');
    expect(line2.getAttribute('data-mock')).toBe('true');
    // 제목 «복원 정책» 은 목 자료가 아니다 (기존 화면 글자).
    expect(screen.getByText('복원 정책').getAttribute('data-mock')).toBeNull();
  });

  it('백업 목록이 있어도 목업 예시 행(전체/개인 노트/코드 그래프 백업)은 섞지 않는다', async () => {
    stubFetch({ '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('백업 스냅샷 (1)')).toBeInTheDocument());
    // 실제 목록(row 1건) 옆에 목업 예시 행 글자가 없다 (규칙 6).
    expect(screen.queryByText('전체 백업 — 2026-12-25')).toBeNull();
    expect(screen.queryByText('개인 노트 백업 — 2026-12-24')).toBeNull();
    expect(screen.queryByText('코드 그래프 백업 — 2026-12-23')).toBeNull();
  });

  it('전체 목 요소 개수 — «복원 정책» 본문 줄 2개', async () => {
    stubFetch({ '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('백업 스냅샷 (1)')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(2);
  });
});
