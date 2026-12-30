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
    expect(screen.getByText('기동')).toBeInTheDocument();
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
    await waitFor(() => expect(screen.getByText('등록된 스토어가 없습니다. 버킷을 생성하면 스토어가 초기화됩니다.')).toBeInTheDocument());
    expect(screen.getByTestId('constraint-card')).toBeInTheDocument();
    expect(screen.getByText('단일 프로세스 제약 (Relate 한계 — §2.1)')).toBeInTheDocument();
  });

  it('전체 목 요소 개수 — 메모리 행 1 + 안내 카드 5 = 6개 (스토어 1건일 때)', async () => {
    stubFetch({ '/stores?': { status: 200, body: { items: [storeItem], count: 1 } } });
    render(<StoreManagePage />);
    await waitFor(() => expect(screen.getByText('재구축')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(6);
  });
});
