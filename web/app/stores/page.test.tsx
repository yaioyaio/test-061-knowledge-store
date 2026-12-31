/**
 * 스토어 화면 컴포넌트 테스트 (지시 39 H4).
 * 그래프 재구축(POST /stores/rebuild)의 확인 대화와 결과 표시를 검증한다.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import StoreManagePage from './page';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** fetch 스텁 — 경로별 응답을 정하고 호출을 기록한다. */
function stubFetch(routes: Record<string, { status: number; body: unknown }>) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    for (const [path, res] of Object.entries(routes)) {
      // 목록 매칭: '/stores?' 대신 정확히 '/stores' 끝자리를 찾는다.
      const hit = path.endsWith('?')
        ? url.replace(/\?.*$/, '').endsWith(path.slice(0, -1)) || url.includes(path)
        : url.includes(path);
      if (hit) {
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
  return { fn, calls };
}

// StoreItem 실측 필드 — 지시 56 W2: 스토어 경로는 응답에도 화면에도 싣지 않는다.
const storeItem = {
  bucketId: 'bkt-1',
  storePath: 'ws-local/code.rl',
  state: 'stopped',
  pid: null,
  startedAt: null,
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('스토어 화면 (지시 39 H4)', () => {
  it('스토어 목록을 표시한다', async () => {
    stubFetch({
      '/stores?': { status: 200, body: { items: [storeItem], count: 1 } },
    });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    // 지시 56 W2: 스토어 폴더 경로는 화면에 싣지 않는다.
    expect(screen.queryByText('ws-local/code.rl')).not.toBeInTheDocument();
  });

  it('재구축 확인 후 POST /stores/rebuild 가 나가고 서버가 준 수를 표시한다', async () => {
    const { calls } = stubFetch({
      '/stores?': { status: 200, body: { items: [storeItem], count: 1 } },
      '/stores/rebuild': {
        status: 200,
        body: {
          bucketId: 'bkt-1',
          jobs: 2,
          nodes: 9,
          skippedJobs: 1,
          promoted: 3,
          links: 4,
          skippedLinks: 0,
        },
      },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());

    fireEvent.click(screen.getByText('재구축'));

    await waitFor(() => {
      const post = calls.find((u) => u.includes('/stores/rebuild'));
      expect(post).toBeTruthy();
    });
    // 서버가 준 수만 표시한다 (지어내지 않음).
    await waitFor(() => expect(screen.getByText('재구축 결과')).toBeInTheDocument());
    expect(screen.getByText(/재적재 노드 9건 · 잡 2건 · 건너뛴 잡 1건/)).toBeInTheDocument();
    expect(screen.getByText(/검수 반영 3건 · 다시 넣은 링크 4건 · 건너뛴 링크 0건/)).toBeInTheDocument();
  });

  it('재구축 확인을 취소하면 호출하지 않는다', async () => {
    const { calls } = stubFetch({
      '/stores?': { status: 200, body: { items: [storeItem], count: 1 } },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());

    fireEvent.click(screen.getByText('재구축'));

    expect(calls.filter((u) => u.includes('/rebuild'))).toHaveLength(0);
  });

  it('재구축 409 — 서버 detail 을 표시한다', async () => {
    stubFetch({
      '/stores?': { status: 200, body: { items: [storeItem], count: 1 } },
      '/stores/rebuild': {
        status: 409,
        body: {
          type: 'about:blank',
          title: 'conflict',
          status: 409,
          detail: '실행 중인 스토어는 재구축할 수 없습니다.',
        },
      },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());

    fireEvent.click(screen.getByText('재구축'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('실행 중인 스토어는 재구축할 수 없습니다.'),
    );
  });

  it('재구축 502 store-busy (서버 detail 없음) — 한국어 안내 문구가 보인다 (지시 178)', async () => {
    stubFetch({
      '/stores?': { status: 200, body: { items: [storeItem], count: 1 } },
      '/stores/rebuild': {
        status: 502,
        body: {
          type: 'https://knowledge-studio.dev/errors/store-busy',
          title: 'Store Busy',
          status: 502,
        },
      },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());

    fireEvent.click(screen.getByText('재구축'));

    await waitFor(() =>
      expect(
        screen.getByRole('alert'),
      ).toHaveTextContent('그래프 스토어가 다른 작업을 처리 중입니다. 잠시 뒤 다시 시도하세요.'),
    );
  });
});

describe('지시 156 K', () => {
  it('K-1 부제와 K-2 표 머리와 K-3 카드가 있다', async () => {
    stubFetch({ '/stores?': { status: 200, body: { items: [{ bucketId: 'bkt-1', state: 'running', pid: 123, startedAt: '2026-12-28T00:00:00Z', lastSeenAt: '2026-12-28T01:00:00Z' }], count: 1 } }, '/buckets': { status: 200, body: { items: [{ id: 'bkt-1', name: '지식 / 문서' }], count: 1 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText(/버킷당 Relate 프로세스 1개/)).toBeInTheDocument());
    expect(screen.getByText('스토어 / 버킷')).toBeInTheDocument();
    expect(screen.getByText('프로세스')).toBeInTheDocument();
    expect(screen.getByText('PID 123')).toBeInTheDocument();
    expect(screen.getByText('지식 / 문서')).toBeInTheDocument();
    // 지시 336 항목 1(나): 기동/중지는 상태에 따라 하나만 — 실행 중이면 «중지».
    expect(screen.getByText('중지')).toBeInTheDocument();
  });
});

describe('지시 305 — 목업 복제', () => {
  it('«메모리» 표 머리 열이 보인다', async () => {
    stubFetch({ '/stores?': { status: 200, body: { items: [storeItem], count: 1 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    expect(screen.getByText('메모리')).toBeInTheDocument();
  });

  it('행 메모리 칸은 빈 값 «—» 로 목 자료로 보인다', async () => {
    stubFetch({ '/stores?': { status: 200, body: { items: [storeItem], count: 1 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    const memoryCol = screen.getByTestId('store-col-memory');
    expect(memoryCol.textContent).toBe('—');
    expect(memoryCol.querySelector('[data-mock="true"]')).toBeTruthy();
  });

  it('«단일 프로세스 제약» 안내 카드의 제목과 불릿 4줄이 보인다', async () => {
    stubFetch({ '/stores?': { status: 200, body: { items: [storeItem], count: 1 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    const card = screen.getByTestId('constraint-card');
    expect(screen.getByText('단일 프로세스 제약 (Relate 한계 — §2.1)')).toBeInTheDocument();
    expect(screen.getByText('· 스토어는 한 프로세스에서만 사용 가능 — 멀티유저·멀티클라이언트 동시 쓰기는 지원되지 않음 (로컬 퍼스트 단일 사용자, P6)')).toBeInTheDocument();
    expect(screen.getByText('· 라이브 그래프는 RAM 상주 — 페이징 없음. 메모리 사용량이 임계 Near이면 인제스트 일시를 분산하십시오.')).toBeInTheDocument();
    expect(screen.getByText('· 중지 시 해당 버킷의 검색·인제스트가 중단됩니다. 재시작은 WAL 재생으로 정상 상태 복원됩니다.')).toBeInTheDocument();
    expect(screen.getByText('· "열기"는 읽기 전용(--read-only) 또는 라이브 팔로우 모드로.studio UI 외부에서 Cypher 직접 쿼리 가능')).toBeInTheDocument();
    // 카드 안 글자는 전부 목 자료다.
    expect(card.querySelectorAll('[data-mock="true"]')).toHaveLength(5);
  });

  it('빈 상태에서도 «단일 프로세스 제약» 안내 카드는 보인다', async () => {
    stubFetch({ '/stores?': { status: 200, body: { items: [], count: 0 } } });
    render(<StoreManagePage />);
    // 지시 409: 빈 상태에 «없음» 안내가 보이고 예시 행은 없다. 제약 카드는 유지.
    await waitFor(() => expect(screen.getByText('스토어가 없습니다. 버킷에 자료를 적재하면 스토어가 생깁니다.')).toBeInTheDocument());
    expect(screen.queryByTestId('store-mock-list')).not.toBeInTheDocument();
    expect(screen.queryByText('등록된 스토어가 없습니다. 버킷을 생성하면 스토어가 초기화됩니다.')).not.toBeInTheDocument();
    expect(screen.getByTestId('constraint-card')).toBeInTheDocument();
    expect(screen.getByText('단일 프로세스 제약 (Relate 한계 — §2.1)')).toBeInTheDocument();
  });

  it('전체 목 요소 개수 — 메모리 행 1 + 예정 행 7 + 안내 카드 5 = 13개 (스토어 1건일 때)', async () => {
    stubFetch({ '/stores?': { status: 200, body: { items: [storeItem], count: 1 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    // 지시 336 항목 4: «merged.rl (예정)» 행이 목록 끝에 항상 그림 — 행 안 목 요소 7개
    // (점·이름 2·프로세스 2·메모리 1·체크포인트 1… 행 전체가 목 자료라 카드 자체 포함
    // 8개: 카드 1 + 이름 1 + 설명 1 + «—» 1 + 알약 «대기» 1 + «—» 2). 계산: 행 카드 포함
    // data-mock 8개 + 메모리 행 1 + 안내 카드 제목 1 + 불릿 4 = 14.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(14);
  });

  it('스토어 0건이면 예시 행 없이 «없음» 안내만 있고 목 요소는 0개다 (지시 409)', async () => {
    stubFetch({ '/stores?': { status: 200, body: { items: [], count: 0 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('스토어가 없습니다. 버킷에 자료를 적재하면 스토어가 생깁니다.')).toBeInTheDocument());
    // 지시 409: 예시 행 3개·«merged.rl (예정)» 행 미출력. 표 머리는 유지.
    expect(screen.queryByTestId('store-mock-row')).not.toBeInTheDocument();
    expect(screen.queryByTestId('store-planned-row')).not.toBeInTheDocument();
    expect(screen.getByText('스토어 / 버킷')).toBeInTheDocument();
    // 설명 성격 고정 글(제약 상자)의 목 요소만 남는다 — 제목 1 + 불릿 4 = 5개.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(5);
  });

  it('목록 조회 실패면 예시 행 없이 오류 문구만 보인다 (지시 409)', async () => {
    stubFetch({ '/stores?': { status: 500, body: { type: 'about:blank', title: 'Error', status: 500 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('스토어 목록을 불러오지 못했습니다.')).toBeInTheDocument());
    expect(screen.queryByText('스토어가 없습니다. 버킷에 자료를 적재하면 스토어가 생깁니다.')).not.toBeInTheDocument();
    expect(screen.queryByTestId('store-mock-row')).not.toBeInTheDocument();
  });
});

// 지시 336 — 화면 13 보정: 빈 상태 목업 예시 행, 예정 행, 헤더 표 머리, 행 칸 구성.
describe('지시 336 — 화면 13 보정 (지시 409에서 반전)', () => {
  it('스토어 0건이면 표 머리만 유지하고 예시 행은 그리지 않는다 (항목 7 반전)', async () => {
    stubFetch({ '/stores?': { status: 200, body: { items: [], count: 0 } } });
    render(<StoreManagePage />);
    // 지시 409: 예시 행 3개를 그리지 않고 «없음» 안내가 보인다.
    await waitFor(() => expect(screen.getByText('스토어가 없습니다. 버킷에 자료를 적재하면 스토어가 생깁니다.')).toBeInTheDocument());
    expect(screen.queryAllByTestId('store-mock-row')).toHaveLength(0);
    // 표 머리는 목업 그대로 유지된다.
    expect(screen.getByText('스토어 / 버킷')).toBeInTheDocument();
  });

  it('«merged.rl (예정)» 행이 실제 목록 끝에 항상 그려진다 (항목 4)', async () => {
    stubFetch({ '/stores?': { status: 200, body: { items: [storeItem], count: 1 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    const planned = screen.getByTestId('store-planned-row');
    expect(planned).toHaveTextContent('merged.rl (예정)');
    expect(planned).toHaveTextContent('물리적 통합 시 생성 — 현재 미사용');
    expect(planned).toHaveTextContent('대기');
    expect(planned).toHaveTextContent('물리적 통합 실행 시 생성 (SCREEN-07)');
    expect(planned.getAttribute('data-mock')).toBe('true');
  });

  it('«merged.rl (예정)» 행 안에 예시 알약 1개가 있다 (지시 452)', async () => {
    stubFetch({ '/stores?': { status: 200, body: { items: [storeItem], count: 1 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    expect(screen.getByTestId('store-planned-row').querySelectorAll('[data-mock-note="true"]')).toHaveLength(1);
  });

  it('표 머리가 목업대로 «마지막 체크포인트»고 칸 폭이 행과 같다 (항목 2·3)', async () => {
    stubFetch({ '/stores?': { status: 200, body: { items: [storeItem], count: 1 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    expect(screen.getByText('마지막 체크포인트')).toBeInTheDocument();
    expect(screen.queryByText('마지막 확인')).not.toBeInTheDocument();
    // 행 칸 폭이 목업 열 폭(284/160/120/180)이다.
    const target = screen.getByTestId('store-col-target');
    expect((target as HTMLElement).style.width).toBe('284px');
    const memory = screen.getByTestId('store-col-memory');
    expect((memory as HTMLElement).style.width).toBe('120px');
    const seen = screen.getByTestId('store-col-seen');
    expect((seen as HTMLElement).style.width).toBe('180px');
  });

  it('실행 중 행에는 «중지»만, 정지 행에는 «기동»만 있다 (항목 1나)', async () => {
    stubFetch({
      '/stores?': {
        status: 200,
        body: {
          items: [
            { bucketId: 'bkt-run', state: 'running', pid: 1, startedAt: null, lastSeenAt: null },
            { bucketId: 'bkt-stop', state: 'stopped', pid: null, startedAt: null, lastSeenAt: null },
          ],
          count: 2,
        },
      },
    });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getAllByText('재시작')).toHaveLength(2));
    // 행마다 기동·중지 단추 중 하나만 — «기동» 단추는 정지 행 것 1개뿐이다.
    expect(screen.getAllByText('기동')).toHaveLength(1);
    // «중지»는 정지 행의 상태 알약(STATE_LABEL)과 실행 중 행의 단추가 각각 있다.
    expect(screen.getAllByText('중지')).toHaveLength(2);
    // 단추 묶음 폭은 208px — 카드 밖으로 넘치지 않는다.
    const actions = screen.getAllByTestId('store-col-actions');
    expect((actions[0] as HTMLElement).style.width).toBe('208px');
  });

  it('행 둘째 줄은 버킷 이름 «… 버킷»이고 PID는 monospace다 (항목 5·6)', async () => {
    stubFetch({
      '/stores?': { status: 200, body: { items: [{ bucketId: 'bkt-1', state: 'running', pid: 4821, startedAt: null, lastSeenAt: null }], count: 1 } },
      '/buckets': { status: 200, body: { items: [{ id: 'bkt-1', name: '코드 / 프로젝트' }], count: 1 } },
    });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    // 둘째 줄 — 버킷 이름이 있으면 «… 버킷» (ID 원문 아님).
    expect(screen.getByText('코드 / 프로젝트 버킷')).toBeInTheDocument();
    // PID monospace.
    const pid = screen.getByText('PID 4821');
    expect((pid as HTMLElement).style.fontFamily).toBe('monospace');
  });
});

describe('지시 383 — 화면 13 보정 (지시 409에서 대상 전환)', () => {
  it('제약 상자의 글 줄 간격은 20px이고 스토어 이름은 오른쪽 여백 12px·한 줄 말줄임이다', async () => {
    // 지시 409: 0건에 예시 행이 없어져 이름 검사는 실제 행(1건)의 첫 칸으로 옮긴다 —
    // 실제 행의 이름 칸도 목업대로 같은 스타일이다 (page.tsx store-col-target).
    stubFetch({ '/stores?': { status: 200, body: { items: [storeItem], count: 1 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    const card = screen.getByTestId('constraint-card');
    expect(card.style.padding).toBe('10px 24px');
    expect((card.querySelectorAll('[data-mock="true"]')[1] as HTMLElement).style.lineHeight).toBe('20px');
    const firstName = screen.getByTestId('store-col-target').querySelector('span') as HTMLElement;
    expect(firstName.style.marginRight).toBe('12px');
    expect(firstName.style.textOverflow).toBe('ellipsis');
    expect(firstName.style.whiteSpace).toBe('nowrap');
    expect(firstName.getAttribute('aria-label')).toBeTruthy();
    expect(firstName.getAttribute('title')).toBeTruthy();
    expect(firstName.style.maxWidth).toBe('240px');
    expect(firstName.style.display).toBe('block');
  });
});

describe('지시 387 — 화면 13 보정 (지시 409에서 대상 전환)', () => {
  it('스토어 이름은 최대 폭 240px·말줄임·title이 있고 오른쪽 끝이 x≈544를 넘지 않는다', async () => {
    // 지시 409: 예시 행이 없어져 실제 행(1건)의 이름 칸으로 검사를 옮긴다.
    stubFetch({ '/stores?': { status: 200, body: { items: [storeItem], count: 1 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    const name = screen.getByTestId('store-col-target').querySelector('span') as HTMLElement;
    expect(name.style.maxWidth).toBe('240px');
    expect(name.style.minWidth).toBe('0px');
    expect(name.style.overflow).toBe('hidden');
    expect(name.style.textOverflow).toBe('ellipsis');
    expect(name.style.whiteSpace).toBe('nowrap');
    expect(name.style.display).toBe('block');
    expect(name.getAttribute('title')).toBeTruthy();
    expect(name.getAttribute('aria-label')).toBeTruthy();
  });
});
