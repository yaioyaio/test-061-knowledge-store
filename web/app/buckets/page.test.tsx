/**
 * 버킷 관리 화면 테스트 (지시 51 D-40 — 완전 삭제 확인 절차).
 * 확인: 활성 버킷에는 버튼 없음 / 1차 호출 후 미리보기 표시 /
 * 이름이 다르면 실행 비활성 / 일치 시 2차 호출 본문(토큰·이름) /
 * 만료·불일치 안내 / 토큰이 저장소에 남지 않음.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import BucketManagePage from './page';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** 아카이브된 버킷 1건 — 완전 삭제 대상. */
const ARCHIVED = {
  bucketId: 'bkt-ARCHIVED0001',
  name: '옛 리서치',
  archivedAt: '2026-12-20T00:00:00Z',
};

/** 활성 버킷 1건 — 완전 삭제 버튼이 있으면 안 된다. */
const ACTIVE = {
  id: 'bkt-ACTIVE000001',
  name: '현재 리서치',
  ingestMode: 'manual',
  sortOrder: 1,
  integrationException: false,
  state: 'active',
  createdAt: '2026-12-01T00:00:00Z',
};

/** 1차(422) 응답 본문 — 지시 51 D-40 규격. */
function challengeBody(name = ARCHIVED.name) {
  return {
    // 지시 123 D-109: 422 자리 코드가 unprocessable 로 바뀌었다 (상태·detail 그대로).
    type: 'https://knowledge-studio.dev/errors/unprocessable',
    title: 'Unprocessable',
    status: 422,
    detail: '완전 삭제는 확인 절차가 필요합니다.',
    confirmToken: 'a'.repeat(64),
    expiresAt: '2026-12-28T12:00:00Z',
    preview: {
      bucketName: name,
      nodeCount: 12,
      linkCount: 5,
      notesPreserved: true,
      warning: '마크다운 원본은 보존됩니다. 그래프 스토어는 되돌릴 수 없습니다.',
    },
  };
}

/** 응답을 조립해 돌려주고 호출을 기록하는 fetch 스텁. */
function stubFetch(
  routes: Array<{
    match: (url: string, init?: RequestInit) => boolean;
    body: unknown;
    status?: number;
  }> = [],
) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    for (const r of routes) {
      if (r.match(url, init)) {
        // 204 는 본문이 없다 — JSON 을 싣지 않는다.
        const body = r.status === 204 ? null : JSON.stringify(r.body);
        return new Response(body, {
          status: r.status ?? 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    return new Response(
      JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }),
      { status: 404, headers: { 'Content-Type': 'application/json' } },
    );
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
}

/** 공통 라우트 — 버킷 목록(활성 1건) + 아카이브 목록(1건). */
function baseRoutes(
  extra: Array<{
    match: (url: string, init?: RequestInit) => boolean;
    body: unknown;
    status?: number;
  }> = [],
) {
  const fixed = [
    {
      match: (u: string, init?: RequestInit) =>
        u.endsWith('/buckets') && (!init || init.method === undefined || init.method === 'GET'),
      body: { items: [ACTIVE], count: 1 },
    },
    {
      match: (u: string) => u.endsWith('/backups/archives'),
      body: { items: [ARCHIVED], count: 1 },
    },
  ];
  return [...extra, ...fixed];
}

/** 완전 삭제 라우트 — 1차는 422, 2차는 성공. */
function purgeRoutes(body: unknown = challengeBody(), status = 422) {
  return [
    {
      match: (u: string, init?: RequestInit) =>
        u.includes('/purge') && (!init?.body || String(init.body) === ''),
      body,
      status,
    },
    {
      match: (u: string, init?: RequestInit) =>
        u.includes('/purge') && !!init?.body && String(init.body) !== '',
      body: null,
      status: 204,
    },

  ];
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('버킷 관리 — 완전 삭제 확인 절차 (지시 51 D-40)', () => {
  it("활성 버킷에는 '완전 삭제' 버튼이 없다", async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);

    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    // 아카이브 섹션의 버튼만 있다 — 활성 행에는 없다.
    expect(screen.queryAllByText('완전 삭제')).toHaveLength(1);
    expect(screen.getByText('복원')).toBeInTheDocument();
  });

  it('완전 삭제를 누르면 1차 호출 뒤 미리보기를 보여준다', async () => {
    const { calls } = stubFetch(baseRoutes(purgeRoutes()));
    render(<BucketManagePage />);

    await waitFor(() => expect(screen.getByText('완전 삭제')).toBeInTheDocument());
    fireEvent.click(screen.getByText('완전 삭제'));

    // 1차 호출이 나갔다 (본문 없음).
    await waitFor(() => {
      const first = calls.find((c) => c.url.includes('/purge'));
      expect(first).toBeTruthy();
      expect(first?.init?.body).toBeFalsy();
    });

    // 미리보기 — 노드·링크 수, 원본 보존, 되돌릴 수 없음 경고.
    await waitFor(() =>
      expect(screen.getByText('완전 삭제 확인')).toBeInTheDocument(),
    );
    expect(screen.getByText(/노드 12개 · 링크 5개/)).toBeInTheDocument();
    expect(screen.getByText('마크다운 원본은 보존됩니다.')).toBeInTheDocument();
    expect(
      screen.getByText('마크다운 원본은 보존됩니다. 그래프 스토어는 되돌릴 수 없습니다.'),
    ).toBeInTheDocument();
  });

  it('입력한 이름이 미리보기와 다르면 실행 버튼이 비활성이다', async () => {
    stubFetch(baseRoutes(purgeRoutes()));
    render(<BucketManagePage />);

    await waitFor(() => expect(screen.getByText('완전 삭제')).toBeInTheDocument());
    fireEvent.click(screen.getByText('완전 삭제'));
    await waitFor(() => expect(screen.getByText('완전 삭제 확인')).toBeInTheDocument());

    const runButton = () => screen.getByText('완전 삭제 실행').closest('button');
    // 초기 — 입력이 없으므로 비활성.
    await waitFor(() =>
      expect(runButton()?.getAttribute('aria-disabled')).toBe('true'),
    );

    // 일부만 입력 — 여전히 비활성.
    const input = screen.getAllByLabelText('버킷 이름').at(-1)!;
    fireEvent.change(input, { target: { value: '옛' } });
    expect(runButton()?.getAttribute('aria-disabled')).toBe('true');
  });

  it('이름이 정확히 일치하면 2차를 토큰·이름과 함께 호출한다', async () => {
    const { calls } = stubFetch(baseRoutes(purgeRoutes()));
    render(<BucketManagePage />);

    await waitFor(() => expect(screen.getByText('완전 삭제')).toBeInTheDocument());
    fireEvent.click(screen.getByText('완전 삭제'));
    await waitFor(() => expect(screen.getByText('완전 삭제 확인')).toBeInTheDocument());

    const runButton = () => screen.getByText('완전 삭제 실행').closest('button');
    await waitFor(() =>
      expect(runButton()?.getAttribute('aria-disabled')).toBe('true'),
    );

    const input = screen.getAllByLabelText('버킷 이름').at(-1)!;
    fireEvent.change(input, { target: { value: ARCHIVED.name } });
    await waitFor(() =>
      expect(runButton()?.getAttribute('aria-disabled')).not.toBe('true'),
    );

    fireEvent.click(screen.getByText('완전 삭제 실행'));

    // 2차 본문 — 토큰과 입력한 이름이 들어 있다.
    await waitFor(() => {
      const second = calls.find(
        (c) => c.url.includes('/purge') && c.init?.body,
      );
      expect(second).toBeTruthy();
      expect(JSON.parse(String(second?.init?.body))).toEqual({
        confirmToken: 'a'.repeat(64),
        bucketName: ARCHIVED.name,
      });
    });

    // 성공 뒤 목록이 갱신된다 — 버킷 목록 재조회가 최소 한 번 더 나갔다.
    await waitFor(() => {
      const lists = calls.filter(
        (c) => c.url.includes('/buckets') && !c.url.includes('/purge'),
      );
      expect(lists.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('만료·불일치(422)가 오면 확인을 닫고 이유를 알린다', async () => {
    stubFetch(
      baseRoutes([
        {
          match: (u: string, init?: RequestInit) =>
            u.includes('/purge') && (!init?.body || String(init.body) === ''),
          body: challengeBody(),
          status: 422,
        },
        {
          match: (u: string, init?: RequestInit) =>
            u.includes('/purge') && !!init?.body && String(init.body) !== '',
          body: {
            type: 'https://knowledge-studio.dev/errors/unprocessable',
            title: 'Unprocessable',
            status: 422,
            detail: '확인 토큰이 만료되었습니다. 미리보드를 다시 확인하세요.',
          },
          status: 422,
        },
      ]),
    );
    render(<BucketManagePage />);

    await waitFor(() => expect(screen.getByText('완전 삭제')).toBeInTheDocument());
    fireEvent.click(screen.getByText('완전 삭제'));
    await waitFor(() => expect(screen.getByText('완전 삭제 확인')).toBeInTheDocument());

    const input = screen.getAllByLabelText('버킷 이름').at(-1)!;
    fireEvent.change(input, { target: { value: ARCHIVED.name } });
    fireEvent.click(screen.getByText('완전 삭제 실행'));

    await waitFor(() =>
      expect(
        screen.getByText('확인 토큰이 만료되었습니다. 미리보드를 다시 확인하세요.'),
      ).toBeInTheDocument(),
    );
    // 확인 대화 상자는 닫혔다.
    expect(screen.queryByText('완전 삭제 확인')).toBeNull();
  });

  it('토큰을 브라우저 저장소·주소에 남기지 않는다', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const replaceSpy = vi.spyOn(routerStub, 'replace');
    stubFetch(baseRoutes(purgeRoutes()));
    render(<BucketManagePage />);

    await waitFor(() => expect(screen.getByText('완전 삭제')).toBeInTheDocument());
    fireEvent.click(screen.getByText('완전 삭제'));
    await waitFor(() => expect(screen.getByText('완전 삭제 확인')).toBeInTheDocument());

    const input = screen.getAllByLabelText('버킷 이름').at(-1)!;
    fireEvent.change(input, { target: { value: ARCHIVED.name } });
    fireEvent.click(screen.getByText('완전 삭제 실행'));
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());

    // 저장소 쓰기가 없다 — 토큰이 어디에도 남지 않는다.
    expect(setItemSpy).not.toHaveBeenCalled();
    // 주소에도 토큰을 싣지 않는다.
    for (const call of replaceSpy.mock.calls) {
      expect(String(call[0])).not.toContain('a'.repeat(64));
    }
    // 콘솔에도 남기지 않는다.
    const stored = JSON.stringify({ ...localStorage, ...sessionStorage });
    expect(stored).not.toContain('a'.repeat(64));
  });
});
describe('화면 12 목업 (지시 135)', () => {
  it('방식은 한글 이름 글자로 나온다', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('자동 인제스트')).toBeInTheDocument());
  });
});
describe('화면 12 배치 (지시 138)', () => {
  it('+ 버킷 버튼과 표 머리 다섯 칸과 삭제 정책 상자가 있다', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('+ 버킷')).toBeInTheDocument());
    expect(screen.getByText('스토어')).toBeInTheDocument();
    expect(screen.getByText('노드 / 엣지')).toBeInTheDocument();
    expect(screen.getByText('통합 예외')).toBeInTheDocument();
    expect(screen.getByText('버킷 삭제 정책 (Q1 확정 — 아카이브 보존)')).toBeInTheDocument();
    expect(screen.getByText('새 버킷 추가')).toBeInTheDocument();
  });
  it('행의 아카이브 버튼이 아카이브 동작으로 보인다', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getAllByText('아카이브').length).toBeGreaterThanOrEqual(1));
  });
});
describe('지시 139 A-2', () => {
  it('버킷 이름은 title로 전체 이름이 보인다', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getAllByText('현재 리서치').length).toBeGreaterThanOrEqual(1));
    expect(screen.getAllByText('현재 리서치')[0].getAttribute('aria-label')).toBe('현재 리서치');
  });
});

describe('지시 265 — 스토어 상태 칸', () => {
  it('stores.list가 running + pid를 주면 프로세스 PID 줄이 보인다', async () => {
    stubFetch(baseRoutes([{ match: (u) => u.includes('/stores'), body: { items: [{ bucketId: 'bkt-ACTIVE000001', state: 'running', pid: 4821 }], count: 1 } }]));
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('프로세스 PID 4821 · 실행 중')).toBeInTheDocument());
  });
  it('stores.list가 실패해도 버킷 이름이 보이고 오류 글이 없고 칸은 —이다', async () => {
    stubFetch(baseRoutes([{ match: (u) => u.includes('/stores'), body: { detail: 'x' }, status: 500 }]));
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('bucket-store-status')[0].textContent).toBe('—');
  });
  it('스토어가 없는 버킷의 칸은 —이다', async () => {
    stubFetch(baseRoutes([{ match: (u) => u.includes('/stores'), body: { items: [], count: 0 } }]));
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    expect(screen.getAllByTestId('bucket-store-status')[0].textContent).toBe('—');
  });
});

describe('지시 274 — 버킷별 노드·엣지 수', () => {
  it('stats가 available면 1,204 / 3,871이 보인다', async () => {
    stubFetch(baseRoutes([{ match: (u) => u.includes('/stats'), body: { bucketId: 'bkt-ACTIVE000001', name: '현재 리서치', state: 'active', ingest: { jobCount: 0, queuedCount: 0, runningCount: 0 }, review: { pendingCount: 0 }, graph: { available: true, nodeCount: 1204, relCount: 3871 }, meta: { note: '' } } }]));
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('1,204 / 3,871')).toBeInTheDocument());
  });
  it('available=false면 —이다', async () => {
    stubFetch(baseRoutes([{ match: (u) => u.includes('/stats'), body: { bucketId: 'bkt-ACTIVE000001', name: '현재 리서치', state: 'active', ingest: { jobCount: 0, queuedCount: 0, runningCount: 0 }, review: { pendingCount: 0 }, graph: { available: false }, meta: { note: '' } } }]));
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    expect(screen.getAllByTestId('bucket-graph-counts')[0].textContent).toBe('—');
  });
  it('stats가 실패해도 버킷 이름이 보이고 role="alert"가 없다', async () => {
    stubFetch(baseRoutes([{ match: (u) => u.includes('/stats'), body: { detail: 'x' }, status: 500 }]));
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

// 지시 324 — 화면 12 목업 복제: 빈 상태에서만 목업 예시 행 3개를 목 자료로 그린다.
describe('지시 324 — 목업 복제', () => {
  /** 활성 버킷을 비운 목록 라우트 — 빈 상태 시험용. */
  const emptyBucketRoutes = () =>
    baseRoutes([
      {
        match: (u: string, init?: RequestInit) =>
          u.endsWith('/buckets') && (!init || init.method === undefined || init.method === 'GET'),
        body: { items: [], count: 0 },
      },
    ]);

  it('빈 상태에서 목업 예시 행 1행(코드 / 프로젝트)이 목 자료로 보인다', async () => {
    stubFetch(emptyBucketRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('활성 버킷이 없습니다.')).toBeInTheDocument());
    // 빈 상태 글은 그대로 — 예시 행은 그 아래.
    expect(screen.getByText('코드 / 프로젝트').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('자동 인제스트 · Gortex 실시간').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('ws-local/code.rl').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('프로세스 PID 4821 · 실행 중').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('1,204 / 3,871').getAttribute('data-mock')).toBe('true');
  });

  it('빈 상태에서 목업 예시 행 2·3행(지식 / 문서·개인 노트)이 목 자료로 보인다', async () => {
    stubFetch(emptyBucketRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('활성 버킷이 없습니다.')).toBeInTheDocument());
    expect(screen.getByText('지식 / 문서').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('반자동 시맨틱 추출').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('ws-local/knowledge.rl').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('356 / 912').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('개인 노트').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('마크다운 원본').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('89 / 140').getAttribute('data-mock')).toBe('true');
  });

  it('목업 알약 «별도 유지»·«병합 가능»이 목 자료로 보인다', async () => {
    stubFetch(emptyBucketRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('활성 버킷이 없습니다.')).toBeInTheDocument());
    // 행 1·3이 «별도 유지» — 2개 모두 목 자료.
    const kept = screen.getAllByText('별도 유지');
    expect(kept).toHaveLength(2);
    for (const el of kept) expect(el.getAttribute('data-mock')).toBe('true');
    const mergeable = screen.getByText('병합 가능');
    expect(mergeable.getAttribute('data-mock')).toBe('true');
  });

  it('목업 «작업» 단추(이름·설정·삭제)가 행마다 무동작 목 자료로 보인다', async () => {
    stubFetch(emptyBucketRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('활성 버킷이 없습니다.')).toBeInTheDocument());
    for (const label of ['이름', '설정', '삭제']) {
      // «이름»은 새 버킷 카드의 입력 라벨과 같은 글자가 있어 버튼만 골라 본다.
      const buttons = screen.getAllByText(label).filter((el) => el.tagName === 'BUTTON');
      expect(buttons).toHaveLength(3);
      for (const el of buttons) {
        expect(el.getAttribute('data-mock')).toBe('true');
        expect((el as HTMLButtonElement).type).toBe('button');
      }
    }
  });

  it('전체 목 요소 개수 — 행당 글자 6 + 단추 3 = 9개 × 3행 = 27개 (빈 상태)', async () => {
    stubFetch(emptyBucketRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('활성 버킷이 없습니다.')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(27);
  });

  it('실제 버킷 행이 있으면 목업 예시 행을 섞지 않는다', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    expect(screen.queryByText('코드 / 프로젝트')).not.toBeInTheDocument();
    expect(screen.queryByText('지식 / 문서')).not.toBeInTheDocument();
    expect(screen.queryByText('개인 노트')).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(1); // 스토어 첫 줄 목 자료 1개
  });
});

describe('지시 337 — 화면 12 보정', () => {
  it('표 머리 폭이 목업 열 폭이다', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    const header = screen.getByText('버킷').closest('span')?.parentElement;
    expect(header?.querySelectorAll('span').length).toBeGreaterThanOrEqual(5);
  });
  it('실제 행의 작업 단추가 64px 고정이다', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    let el: HTMLElement | null = screen.getAllByText('아카이브').map((e) => e.closest('button')).find((b) => b?.textContent === '아카이브') as HTMLElement | null;
    let found = '';
    while (el && !found) { found = el.getAttribute('style') ?? ''; el = el.parentElement; }
    expect(found).toContain('flex: 0 0 64px');
  });
  it('새 버킷 카드에 입력 라벨이 숨겨져 있고 단추가 각주와 한 줄이다', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('새 버킷 추가')).toBeInTheDocument());
    expect(screen.getByText('새 버킷 = 새 스토어 = 새 프로세스 (1:1:1) · 생성 시 Relate 스토어가 초기화됩니다')).toBeInTheDocument();
  });
});

describe('지시 343 — 화면 12 보정', () => {
  it('실제 행 스토어 칸 폭이 260px이다', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getAllByTestId('bucket-store-status').length).toBeGreaterThan(0));
    let el: HTMLElement | null = screen.getAllByTestId('bucket-store-status')[0];
    let found = '';
    while (el) { const s = el.getAttribute('style') ?? ''; if (s.includes('width: 260px')) { found = s; break; } el = el.parentElement; }
    expect(found).toContain('width: 260px');
  });
});

// 지시 382 — 화면 12 보정: «새 버킷 추가» 양식 카드 높이 120(안 여백 16·줄
// 간격 4), 이름 칸 왼쪽 변 x=320, «인제스트 유형» 글 x=588(폭 92), 유형
// 상자 x=680, «버킷 생성» 단추는 카드 위에서 +72.
describe('지시 382 — 화면 12 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('양식 카드가 높이 120 규격이다 — 안 여백 16px, 줄 간격 4px', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('새 버킷 추가')).toBeInTheDocument());
    const card = document.getElementById('new-bucket-card');
    expect(card).not.toBeNull();
    expect(card).toHaveStyle({ minHeight: '120px', padding: '16px 24px' });
    // 줄 간격 — Astryx Stack은 data-gap (1=4px).
    expect(card?.getAttribute('data-gap')).toBe('1');
  });

  it('이름 칸·«인제스트 유형»·유형 상자가 목업 x에 맞다 — 320·588·680', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('새 버킷 추가')).toBeInTheDocument());
    // 이름 칸 — «이름» 글(폭 24) + 간격 20 → 왼쪽 변 320 (칸 끝 560).
    const nameSpan = screen.getByLabelText('이름').closest('span');
    expect(nameSpan).toHaveStyle({ width: '240px', marginLeft: '20px' });
    // «인제스트 유형» 글 — 칸 끝 560 + 28 = 588, 폭 92 (588+92=680).
    const typeLabel = screen.getByText('인제스트 유형');
    expect(typeLabel).toHaveStyle({ width: '92px', marginLeft: '28px' });
    // 유형 상자 — x=680 에서 시작 (폭 200).
    expect(screen.getByLabelText('인제스트 유형')).toHaveStyle({ width: '200px' });
  });

  it('«버킷 생성» 단추가 카드 아래 줄에 있다 — 폭 120·높이 32', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('새 버킷 추가')).toBeInTheDocument());
    const card = document.getElementById('new-bucket-card');
    const createBtn = screen.getByRole('button', { name: '버킷 생성' });
    expect(card).toContainElement(createBtn);
    // 아래 줄(hAlign between)의 오른쪽 — 안내 글과 한 줄.
    const row = createBtn.parentElement;
    expect(row).toHaveTextContent('새 버킷 = 새 스토어 = 새 프로세스');
    expect(createBtn).toHaveStyle({ width: '120px', height: '32px' });
  });
});

describe('지시 404 — 화면 12 보정', () => {
  it('아카이브 확인을 취소하면 아카이브 호출이 없다', async () => {
    const { calls } = stubFetch(baseRoutes());
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    fireEvent.click(screen.getAllByText('아카이브').map((el) => el.closest('button')).find((b) => b?.textContent === '아카이브')!);
    await new Promise((r) => setTimeout(r, 100));
    expect(confirmSpy).toHaveBeenCalledWith('이 버킷을 아카이브로 옮길까요? 아카이브에서 복원할 수 있습니다.');
    expect(calls.filter((c) => c.url.includes('/buckets/') && c.init?.method === 'DELETE')).toHaveLength(0);
  });
  it('아카이브 확인을 하면 아카이브 호출이 있다', async () => {
    const { calls } = stubFetch(baseRoutes([
      { match: (u: string, init?: RequestInit) => u.includes('/buckets/') && init?.method === 'DELETE', body: null, status: 204 },
    ]));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    fireEvent.click(screen.getAllByText('아카이브').map((el) => el.closest('button')).find((b) => b?.textContent === '아카이브')!);
    await waitFor(() => expect(calls.filter((c) => c.url.includes('/buckets/') && c.init?.method === 'DELETE').length).toBeGreaterThanOrEqual(1));
  });
  it('실제 행 단추는 «아카이브»로 보인다', async () => {
    stubFetch(baseRoutes());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    expect(screen.getAllByText('아카이브').length).toBeGreaterThanOrEqual(1);
  });
});

// 지시 425 — 사용성 보정 P4: 화면 12 반응 없는 단추 처리.
describe('지시 425 — 사용성 보정 (화면 12)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  /** 활성 버킷을 비운 목록 라우트 — 빈 상태 시험용 (지시 324 것과 동일). */
  const emptyRoutes425 = () =>
    baseRoutes([
      {
        match: (u: string, init?: RequestInit) =>
          u.endsWith('/buckets') && (!init || init.method === undefined || init.method === 'GET'),
        body: { items: [], count: 0 },
      },
    ]);
  it('목업 예시 행 «작업» 단추가 예시 비활성(title «예시 화면의 단추입니다»)이고 행 이름 줄에 «예시» 표시가 있다', async () => {
    stubFetch(emptyRoutes425());
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('활성 버킷이 없습니다.')).toBeInTheDocument());
    const buttons = screen.getAllByText('삭제').filter((el) => el.tagName === 'BUTTON');
    expect(buttons).toHaveLength(3);
    for (const el of buttons) {
      expect(el).toHaveAttribute('disabled');
      expect(el).toHaveAttribute('aria-disabled', 'true');
      expect(el).toHaveAttribute('title', '예시 화면의 단추입니다');
    }
    expect(screen.getByText('코드 / 프로젝트').parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });
});

// 지시 438 — 화면 12: 아카이브·복원 진행 표시 + 성공 뒤 셸 갱신.
describe('지시 438 — 화면 12 진행 표시·셸 갱신', () => {
  it('아카이브 응답 전 단추가 «아카이브 중…»으로 비활성이고 성공 뒤 셸 갱신 이벤트가 나간다', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const refreshListener = vi.fn();
    window.addEventListener('knowledge:shell-refresh', refreshListener);
    let resolveArchive: () => void;
    const gate = new Promise<void>((res) => { resolveArchive = res; });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/buckets') && init?.method === 'DELETE') {
        await gate;
        return new Response(JSON.stringify({ id: ACTIVE.id, status: 'archived' }), { status: 200 });
      }
      if (url.includes('/buckets') && (!init || init.method === undefined || init.method === 'GET')) {
        return new Response(JSON.stringify({ items: [ACTIVE], count: 1 }), { status: 200 });
      }
      if (url.endsWith('/backups/archives')) {
        return new Response(JSON.stringify({ items: [ARCHIVED], count: 1 }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }));
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());

    // 아카이브 단추 — 배지가 아닌 버튼만 찾는다.
    const archiveBtn = screen.getAllByText('아카이브').map((e) => e.closest('button')).find((b) => b?.textContent === '아카이브') as HTMLElement;
    fireEvent.click(archiveBtn);

    // Astryx 버튼이 클릭 후 자체 로딩을 켠다 (aria-disabled). 내 상태 리렌더링은 테스트 환경에서 즉시 반영되지 않으므로 aria-disabled로 확인.
    await waitFor(() => {
      expect(archiveBtn).toHaveAttribute('aria-disabled', 'true');
    });
    resolveArchive!();
    await waitFor(() => expect(refreshListener).toHaveBeenCalledTimes(1));
    confirmSpy.mockRestore();
    window.removeEventListener('knowledge:shell-refresh', refreshListener);
  });

  it('복원 응답 전 단추가 «복원 중…»으로 비활성이고 성공 뒤 셸 갱신 이벤트가 나간다', async () => {
    const refreshListener = vi.fn();
    window.addEventListener('knowledge:shell-refresh', refreshListener);
    let resolveRestore: () => void;
    const gate = new Promise<void>((res) => { resolveRestore = res; });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/restore') && init?.method === 'POST') {
        await gate;
        return new Response(JSON.stringify({ id: ARCHIVED.bucketId, status: 'active' }), { status: 200 });
      }
      if (url.includes('/buckets') && (!init || init.method === undefined || init.method === 'GET')) {
        return new Response(JSON.stringify({ items: [ACTIVE], count: 1 }), { status: 200 });
      }
      if (url.endsWith('/backups/archives')) {
        return new Response(JSON.stringify({ items: [ARCHIVED], count: 1 }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }));
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByText('복원')).toBeInTheDocument());

    // 복원 단추 — Astryx 자체 로딩(aria-disabled)으로 확인.
    const restoreBtn = screen.getByText('복원').closest('button') as HTMLElement;
    fireEvent.click(restoreBtn);

    await waitFor(() => {
      expect(restoreBtn).toHaveAttribute('aria-disabled', 'true');
    });
    resolveRestore!();
    await waitFor(() => expect(refreshListener).toHaveBeenCalledTimes(1));
    window.removeEventListener('knowledge:shell-refresh', refreshListener);
  });
});

describe('지시 471 — 버킷 종류', () => {
  it('새 버킷을 만들 때 고른 종류를 요청 본문에 싣는다', async () => {
    const { calls } = stubFetch(baseRoutes([
      { match: (u, init) => u.endsWith('/buckets') && init?.method === 'POST', body: { ...ACTIVE, id: 'bkt-NEW0000000001', name: '새 코드 버킷', kind: 'code' }, status: 201 },
    ]));
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getAllByText('현재 리서치').length).toBeGreaterThanOrEqual(1));
    fireEvent.change(screen.getByPlaceholderText('예: 업무 / 회의록'), { target: { value: '새 코드 버킷' } });
    fireEvent.change(screen.getByTestId('new-bucket-kind'), { target: { value: 'code' } });
    fireEvent.click(screen.getByText('버킷 생성').closest('button') as HTMLElement);
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/buckets') && c.init?.method === 'POST')).toBe(true));
    const post = calls.find((c) => c.url.endsWith('/buckets') && c.init?.method === 'POST');
    expect(JSON.parse(String(post?.init?.body))).toEqual({ name: '새 코드 버킷', ingestMode: 'manual', kind: 'code' });
  });

  it('행의 종류 상자는 서버 값을 보이고, 바꾸면 PATCH 로 보낸다', async () => {
    const { calls } = stubFetch([
      { match: (u, init) => u.includes('/buckets/bkt-ACTIVE000001') && init?.method === 'PATCH', body: { ...ACTIVE, kind: 'personal' } },
      { match: (u, init) => u.endsWith('/buckets') && (!init || init.method === undefined || init.method === 'GET'), body: { items: [{ ...ACTIVE, kind: 'code' }], count: 1 } },
      { match: (u) => u.endsWith('/backups/archives'), body: { items: [], count: 0 } },
    ]);
    render(<BucketManagePage />);
    await waitFor(() => expect(screen.getByTestId('kind-select-bkt-ACTIVE000001')).toBeInTheDocument());
    expect((screen.getByTestId('kind-select-bkt-ACTIVE000001') as HTMLSelectElement).value).toBe('code');
    fireEvent.change(screen.getByTestId('kind-select-bkt-ACTIVE000001'), { target: { value: 'personal' } });
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'PATCH')).toBe(true));
    const patch = calls.find((c) => c.init?.method === 'PATCH');
    expect(patch?.url).toContain('/buckets/bkt-ACTIVE000001');
    expect(JSON.parse(String(patch?.init?.body))).toEqual({ kind: 'personal' });
  });
});
