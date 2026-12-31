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
  it('L-1 부제와 전체 백업 생성 하나, L-3 표 머리, L-4 카드가 있다', async () => {
    stubFetch({ '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText(/Relate clone 기반 스냅샷 백업/)).toBeInTheDocument());
    // 지시 339 항목 5: 단추 글자는 목업대로 «+ 전체 백업 생성».
    expect(screen.getAllByText('+ 전체 백업 생성')).toHaveLength(1);
    expect(screen.getByText('백업')).toBeInTheDocument();
    expect(screen.getByText('백업 스냅샷 (1)')).toBeInTheDocument();
    // 지시 339 항목 4: 행 이름은 목업 꼴 «수동 백업 — 날짜» (경로는 title 아님, 이름 줄).
    expect(screen.getByText('수동 백업 — 2026-12-28')).toBeInTheDocument();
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
  it('0개면 «아카이브가 없습니다.» 안내가 보인다 (지시 409)', async () => {
    stubFetch({
      '/backups/archives': { status: 200, body: { items: [], count: 0 } },
      '/backups': { status: 200, body: { items: [backupItem], count: 1 } },
    });
    render(<BackupsPage />);
    // 지시 409: 아카이브 0건 — 목업 예시 행(code.rl 아카이브) 없이 «없음» 안내만.
    await waitFor(() => expect(screen.getByText('아카이브가 없습니다.')).toBeInTheDocument());
    expect(screen.queryByTestId('archive-mock-row')).not.toBeInTheDocument();
    expect(screen.queryByText('아카이브된 버킷이 없습니다.')).not.toBeInTheDocument();
  });
  it('아카이브 불러오기가 실패해도 백업 목록은 보이고 구역 안에 오류 글자가 있다', async () => {
    stubFetch({
      '/backups/archives': { status: 500, body: { type: 'about:blank', title: '서버 오류', status: 500 } },
      '/backups': { status: 200, body: { items: [backupItem], count: 1 } },
    });
    render(<BackupsPage />);
    // 지시 339 항목 4: 백업 행 이름은 «수동 백업 — 날짜» 꼴.
    await waitFor(() => expect(screen.getByText('수동 백업 — 2026-12-28')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  });
  it('아카이브 행 작업 칸은 단추 2개(복원 원본·완전 삭제)로 /buckets 로 간다', async () => {
    stubFetch({
      '/backups/archives': { status: 200, body: { items: archiveItems, count: 2 } },
      '/backups': { status: 200, body: { items: [backupItem], count: 1 } },
    });
    render(<BackupsPage />);
    // 지시 339 항목 8(나): 글자 링크 대신 단추 모양 2개 — 각 행에 «복원 원본» «완전 삭제».
    await waitFor(() => expect(screen.getAllByText('복원 원본')).toHaveLength(2));
    expect(screen.getAllByText('완전 삭제')).toHaveLength(2);
    expect(screen.getAllByText('복원 원본')[0].closest('a')?.getAttribute('href')).toBe('/buckets');
    expect(screen.getAllByText('완전 삭제')[1].closest('a')?.getAttribute('href')).toBe('/buckets');
  });
});

describe('지시 215 DA — 백업 표 크기 열', () => {
  function renderWith(sizeBytes: number | null) {
    stubFetch({ '/backups': { status: 200, body: { items: [{ ...backupItem, sizeBytes }], count: 1 } } });
    render(<BackupsPage />);
    // 지시 339 항목 4: 대기 기준은 행 이름 «수동 백업 — 날짜» (경로 원문 아님).
    return waitFor(() => expect(screen.getByText('수동 백업 — 2026-12-28')).toBeInTheDocument());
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
  /* 지시 409: 간헐 실패 안정화 — getAllByRole('button', …)는 120행 리렌더마다
     전체 단추를 스캔해 비싸다(지시 407 관문에서 «한 번 더…» 타임아웃의 주 원인).
     행마다 data-testid="backup-restore-btn" 하나를 달아 getAllByTestId로 세고,
     단계마다 확인값을 나눠 본다. 기대 건수(50→100→120)·단추 소멸은 그대로다. */
  function restoreCount() {
    return screen.getAllByTestId('backup-restore-btn').length;
  }
  it('120건이면 처음에 50건만 그리고 더 보기 (남은 70건)이 보인다', async () => {
    stubMany(120);
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('백업 스냅샷 (120)')).toBeInTheDocument(), { timeout: 15000 });
    await waitFor(() => expect(restoreCount()).toBe(50), { timeout: 15000 });
    await waitFor(() => expect(screen.getByRole('button', { name: '더 보기 (남은 70건)' })).toBeInTheDocument(), { timeout: 15000 });
  });
  it('한 번 누르면 100건과 더 보기 (남은 20건)', async () => {
    stubMany(120);
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '더 보기 (남은 70건)' })).toBeInTheDocument(), { timeout: 15000 });
    fireEvent.click(screen.getByRole('button', { name: '더 보기 (남은 70건)' }));
    await waitFor(() => expect(restoreCount()).toBe(100), { timeout: 15000 });
    await waitFor(() => expect(screen.getByRole('button', { name: '더 보기 (남은 20건)' })).toBeInTheDocument(), { timeout: 15000 });
    await waitFor(() => expect(screen.getByText('백업 스냅샷 (120)')).toBeInTheDocument(), { timeout: 15000 });
  });
  it('한 번 더 누르면 120건이고 단추가 없다', async () => {
    stubMany(120);
    render(<BackupsPage />);
    // 지시 344: 전체 시험 실행에서 이 시험만 간헐 5초 타임아웃이 났다(단독·전체
    // 격리 실행에서는 통과). 지시 409: 셀렉터를 가벼운 getAllByTestId로 바꾸고
    // 대기 한도를 15초로 통일해 흔들림을 줄였다 — 단계별 확인값은 그대로 둔다.
    await waitFor(() => expect(screen.getByRole('button', { name: '더 보기 (남은 70건)' })).toBeInTheDocument(), { timeout: 15000 });
    fireEvent.click(screen.getByRole('button', { name: '더 보기 (남은 70건)' }));
    await waitFor(() => expect(restoreCount()).toBe(100), { timeout: 15000 });
    await waitFor(() => expect(screen.getByRole('button', { name: '더 보기 (남은 20건)' })).toBeInTheDocument(), { timeout: 15000 });
    fireEvent.click(screen.getByRole('button', { name: '더 보기 (남은 20건)' }));
    await waitFor(() => expect(restoreCount()).toBe(120), { timeout: 15000 });
    await waitFor(() => expect(screen.queryByRole('button', { name: /더 보기/ })).toBeNull(), { timeout: 15000 });
  });
  it('50건 이하면 단추가 없다', async () => {
    stubMany(50);
    render(<BackupsPage />);
    await waitFor(() => expect(restoreCount()).toBe(50), { timeout: 15000 });
    await waitFor(() => expect(screen.queryByRole('button', { name: /더 보기/ })).toBeNull(), { timeout: 15000 });
    await waitFor(() => expect(screen.getByText('백업 스냅샷 (50)')).toBeInTheDocument(), { timeout: 15000 });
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

// 지시 339 — 화면 14 보정: 열 구성·한글 표기·빈 상태 목업 예시 행.
describe('지시 339 — 화면 14 보정', () => {
  it('표 머리가 목업대로 «포함 스토어» 열이고 «상태» 열이 없다 (항목 1)', async () => {
    stubFetch({ '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('포함 스토어')).toBeInTheDocument());
    expect(screen.queryByText('상태')).not.toBeInTheDocument();
    // 행 둘째 칸 — 그래프 포함 여부(첫 줄) + 상태 한글(둘째 줄).
    const stateCol = screen.getByTestId('backup-col-state');
    expect(stateCol).toHaveTextContent('그래프 제외');
    expect(stateCol).toHaveTextContent('완료');
  });

  it('상태·종류가 한국어 표기고 영어 원문이 없다 (항목 3)', async () => {
    stubFetch({ '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('수동 백업 — 2026-12-28')).toBeInTheDocument());
    expect(screen.queryByText('succeeded')).not.toBeInTheDocument();
    // 둘째 줄 종류는 «수동» (원문 manual 아님).
    const target = screen.getByTestId('backup-col-target');
    expect(target).toHaveTextContent('수동');
    expect(target).not.toHaveTextContent('manual');
  });

  it('백업 0건이면 표 머리 + «없음» 안내만 있고 예시 행은 없다 (항목 9 반전)', async () => {
    stubFetch({
      '/backups/archives': { status: 200, body: { items: [], count: 0 } },
      '/backups': { status: 200, body: { items: [], count: 0 } },
    });
    render(<BackupsPage />);
    // 지시 409: 예시 행 3개를 그리지 않고 «없음» 안내 + 다음 할 일이 보인다.
    await waitFor(() => expect(screen.getByText('백업이 없습니다.')).toBeInTheDocument());
    expect(screen.getByText('«+ 전체 백업 생성» 단추로 첫 백업을 만드세요.')).toBeInTheDocument();
    expect(screen.queryAllByTestId('backup-mock-row')).toHaveLength(0);
    // 표 머리는 목업 그대로 유지된다.
    expect(screen.getByText('포함 스토어')).toBeInTheDocument();
    // 목 자료는 «복원 정책» 본문 줄 2개(설명 성격 고정 글)만 남는다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(2);
  });

  it('백업 목록 조회 실패면 예시 행 없이 오류 문구만 보인다 (지시 409)', async () => {
    stubFetch({
      '/backups/archives': { status: 200, body: { items: [], count: 0 } },
      '/backups': { status: 500, body: { type: 'about:blank', title: 'Error', status: 500 } },
    });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('백업 목록을 불러오지 못했습니다.')).toBeInTheDocument());
    expect(screen.queryByText('백업이 없습니다.')).not.toBeInTheDocument();
    expect(screen.queryAllByTestId('backup-mock-row')).toHaveLength(0);
  });

  it('백업 목록 묶음 높이가 제한된다 — 아카이브 구역이 첫 화면에서 밀리지 않는다 (항목 10)', async () => {
    stubFetch({ '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByTestId('backup-list')).toBeInTheDocument());
    const list = screen.getByTestId('backup-list') as HTMLElement;
    // 지시 348 화면 14 항목 1: 행 3개(220) + 머리(36) + 간격(8) = 264px — 236px 였을 때
    // 셋째 행이 잘려 264px 로 올랐다.
    expect(list.style.maxHeight).toBe('264px');
    expect(list.style.overflowY).toBe('auto');
  });
});

// 지시 348 — 화면 14 보정: 목록 높이, «더 보기» 폭, 정책 카드 여백.
describe('지시 348 — 화면 14 보정', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('«더 보기» 단추가 폭 988px 이다 (항목 2)', async () => {
    const many = Array.from({ length: 51 }, (_, i) => ({ ...backupItem, id: `bkp-${i}` }));
    stubFetch({ '/backups/archives': { status: 200, body: { items: [], count: 0 } }, '/backups': { status: 200, body: { items: many, count: 51 } } });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '더 보기 (남은 1건)' })).toBeInTheDocument(), { timeout: 15000 });
    expect(screen.getByRole('button', { name: '더 보기 (남은 1건)' })).toHaveStyle({ width: '988px' });
  });

  it('복원 정책 카드 여백이 14px 24px 이다 (항목 3)', async () => {
    stubFetch({ '/backups/archives': { status: 200, body: { items: [], count: 0 } }, '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('복원 정책')).toBeInTheDocument());
    // 파란 바탕(#eff6ff) 카드가 복원 정책 카드다.
    const card = Array.from(document.querySelectorAll('div[style]')).find(
      (el) => (el as HTMLElement).style.background === 'rgb(239, 246, 255)',
    ) as HTMLElement;
    expect(card).toBeDefined();
    expect(card).toHaveStyle({ padding: '14px 24px' });
  });
});

describe('지시 404 — 화면 14 보정', () => {
  it('삭제 확인을 취소하면 삭제 호출이 없다', async () => {
    const fn = stubFetch({ '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('삭제')).toBeInTheDocument());
    fireEvent.click(screen.getByText('삭제'));
    await new Promise((r) => setTimeout(r, 100));
    expect(confirmSpy).toHaveBeenCalledWith('이 백업을 삭제할까요? 삭제하면 되돌릴 수 없습니다.');
    expect(fn.mock.calls.filter((c) => String(c[0]).includes('bkp-1'))).toHaveLength(0);
  });
  it('삭제 확인을 하면 삭제 호출이 있다', async () => {
    const fn = stubFetch({ '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('삭제')).toBeInTheDocument());
    fireEvent.click(screen.getByText('삭제'));
    await waitFor(() => expect(fn.mock.calls.filter((c) => String(c[0]).includes('bkp-1')).length).toBeGreaterThanOrEqual(1));
  });
});

describe('지시 436 — 백업 복원·삭제 중 단추 비활성', () => {
  const btnOf = (el: Element) => (el.closest('button') as HTMLButtonElement | null) ?? (el as HTMLButtonElement);
  const isOff = (el: Element) => btnOf(el).getAttribute('aria-disabled') === 'true';
  it('복원 중에는 단추 글이 «처리 중…»이고 모든 행의 복원·삭제가 비활성, 응답 후 다시 활성', async () => {
    let resolveRestore!: (r: Response) => void;
    const restorePromise = new Promise<Response>((resolve) => { resolveRestore = resolve; });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/restore')) return restorePromise;
      return new Response(JSON.stringify({ items: [backupItem], count: 1 }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('복원')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '복원' }));
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/restore'))).toBe(true));
    await waitFor(() => expect(btnOf(screen.getByTestId('backup-restore-btn')).textContent).toContain('처리 중…'), { timeout: 3000 });
    expect(btnOf(screen.getByTestId('backup-restore-btn')).textContent).toContain('처리 중…');
    expect(screen.getAllByTestId('backup-restore-btn').every((el) => isOff(el))).toBe(true);
    expect(screen.getAllByText('삭제').every((el) => isOff(el))).toBe(true);
    resolveRestore(new Response(JSON.stringify({ id: 'bkp-1', restoredFiles: 3 }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }));
    await waitFor(() => expect(screen.getByText('복원')).toBeInTheDocument());
    expect(screen.getAllByTestId('backup-restore-btn').every((el) => !isOff(el))).toBe(true);
  });
  it('확인 창을 취소하면 단추가 비활성으로 바뀌지 않는다', async () => {
    stubFetch({ '/backups': { status: 200, body: { items: [backupItem], count: 1 } } });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<BackupsPage />);
    await waitFor(() => expect(screen.getByText('복원')).toBeInTheDocument());
    fireEvent.click(screen.getByText('복원'));
    await waitFor(() => expect(isOff(screen.getByTestId('backup-restore-btn'))).toBe(false));
    expect(screen.getByText('복원')).toBeInTheDocument();
    expect(btnOf(screen.getByTestId('backup-restore-btn')).textContent).not.toContain('처리 중…');
    expect(isOff(screen.getByText('삭제'))).toBe(false);
  });
});
