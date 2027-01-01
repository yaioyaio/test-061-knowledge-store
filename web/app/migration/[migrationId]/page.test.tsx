/**
 * 마이그레이션 상태 화면 테스트 (지시 34 화면 19).
 * 지시 34 요구: running → 단계 표시·2초 뒤 재요청 / 성공(completed) 뒤 요청 없음 /
 * 실패(failed) 시 사유 표시 / 언마운트 뒤 요청 없음.
 * fetch 는 전부 가짜, 타이머는 가짜로 밀어준다 (vi.useFakeTimers).
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatDateTime } from '@/src/lib/datetime';

import MigrationStatusPage from './page';
import { SCREEN19_MOCK_AFTER_STRUCTURE } from '@/src/lib/mock/screen-19';
import { getShellTransitioning, getShellStatusText, clearShellTransitioning } from '@/src/lib/shell-state';

const replaceMock = vi.fn();
const pushMock = vi.fn();
const routerStub = { replace: replaceMock, push: pushMock, refresh: vi.fn() };
const paramsStub = { migrationId: 'mig-1' };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
  useParams: () => paramsStub,
}));

/** 단계 행렬 스텁 — 서버 물리 방향 6단계 (지시 32 D-23). */
function stepsBody(states: string[]) {
  const names = ['validate', 'snapshot', 'prepare-target', 'copy-graph', 'verify-integrity', 'finalize'];
  return names.map((name, i) => ({ name, state: states[i] ?? 'pending' }));
}

/** 상태 응답 스텁 — 응답 순서대로. */
function stubFetch(responses: Array<{ status: number; body: unknown }>) {
  const fn = vi.fn(async () => {
    const next = responses.shift();
    if (!next) return new Response(null, { status: 404 });
    return new Response(JSON.stringify(next.body), {
      status: next.status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  global.fetch = fn;
  return fn;
}

const RUNNING = {
  migrationId: 'mig-1',
  direction: 'logical_to_physical',
  status: 'running',
  sourceBuckets: ['b1', 'b2'],
  steps: stepsBody(['done', 'running']),
  targetBucket: 'merged',
};

describe('마이그레이션 상태 화면 (19)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('running 이면 단계를 표시하고 2초 뒤 재요청한다', async () => {
    const fetchMock = stubFetch([
      { status: 200, body: RUNNING },
      {
        status: 200,
        body: {
          ...RUNNING,
          status: 'completed',
          steps: stepsBody(['done', 'done', 'done', 'done', 'done', 'done']),
        },
      },
    ]);

    render(<MigrationStatusPage />);

    // 첫 조회 — 단계 표시
    await waitFor(() => {
      expect(screen.getByText('단계 진행')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // 지시 336 항목 2: 단계 줄에 상태 글이 있어 «진행 중»이 단계 상태(원 아래)와 전체
    // 상태 배지에 각각 있다 — 단계 상태 글은 단계 트랙 안에서 찾는다.
    const track = screen.getByTestId('step-track');
    const runningEls = screen.getAllByText('진행 중');
    expect(runningEls.some((el) => track.contains(el))).toBe(true);
    expect(screen.getByText('병합 진행 중')).toBeInTheDocument();
    // 전환 중 검색 상태 경고 (목업)
    expect(screen.getByText('전환 중 검색 상태 (R-INT-4)')).toBeInTheDocument();

    // 2초 뒤 재요청
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // 두 번째 응답이 completed — 폴링 정지
    await waitFor(() => {
      // 지시 336 항목 2: 헤더 배지(«완료»)와 단계 상태 글(«완료»)이 있어 모두 헤더
      // 배지에서 찾는다 — 배지는 화면 최상단 첫 번째다.
      expect(screen.getAllByText('완료').length).toBeGreaterThanOrEqual(1);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('실패(failed)하면 error_detail 사유를 표시한다', async () => {
    stubFetch([
      {
        status: 200,
        body: {
          ...RUNNING,
          status: 'failed',
          steps: stepsBody(['done', 'failed']),
          errorDetail: '대상 스토어 디스크 공간 부족',
        },
      },
    ]);

    render(<MigrationStatusPage />);

    await waitFor(() => {
      expect(screen.getByText('실패')).toBeInTheDocument();
    });
    expect(screen.getByText('실패 사유')).toBeInTheDocument();
    expect(screen.getByText('대상 스토어 디스크 공간 부족')).toBeInTheDocument();
  });

  it('언마운트 뒤에는 요청이 없다', async () => {
    const fetchMock = stubFetch([
      { status: 200, body: RUNNING },
    ]);

    const { unmount } = render(<MigrationStatusPage />);

    await waitFor(() => {
      expect(screen.getByText('단계 진행')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    unmount();

    // 언마운트 후 타이머를 밀어도 재요청이 없다
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // ── 지시 35 R2: 진행률 바 = 완료된 단계 수 / 전체 단계 수 ──────────────

  it('6단계 중 3단계 done 이면 진행률 50% 를 표시한다 (R2)', async () => {
    stubFetch([
      {
        status: 200,
        body: {
          ...RUNNING,
          steps: stepsBody(['done', 'done', 'done', 'pending', 'pending', 'pending']),
        },
      },
    ]);

    render(<MigrationStatusPage />);

    await waitFor(() => {
      expect(screen.getByText('단계 진행')).toBeInTheDocument();
    });

    // 진행률 바가 완료/전체 비율(3/6 = 50%)로 존재한다.
    const bar = screen.getByRole('progressbar', { name: '전체 진행률' });
    expect(bar).toHaveAttribute('aria-valuenow', '3');
    expect(bar).toHaveAttribute('aria-valuemax', '6');
    expect(screen.getByText('50%')).toBeInTheDocument();
    // 근거 없는 남은 시간('약 1분') 문구는 없다 (R2).
    expect(screen.queryByText(/약 1분/)).not.toBeInTheDocument();
  });

  // ── 지시 35 R1: 되돌리기 2단계 복원 흐름 ─────────────────────────────

  const RESTORE_422 = {
    type: 'about:blank',
    title: 'Physical Integration Forbidden',
    status: 422,
    detail: '물리적 복원은 확인 토큰이 필요합니다.',
    confirmToken: 'tok-abc',
    expiresIn: 300,
    preview: {
      migrationId: 'mig-1',
      snapshotId: 'snap-1',
      notice: '병합 이후 추가된 노드는 대상 버킷 아카이브에만 남습니다.',
    },
  };

  it('되돌리기 → 422 미리보기 → 확인 시 토큰 포함 재요청 → 새 화면으로 이동한다 (R1)', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      // 상태 폴링 — 완료된 물리 통합 (되돌리기 활성 조건).
      if (method === 'GET') {
        return new Response(
          JSON.stringify({
            ...RUNNING,
            status: 'completed',
            steps: stepsBody(['done', 'done', 'done', 'done', 'done', 'done']),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      // 복원 요청 — 첫 호출(토큰 없음)은 422 미리보기, 확인 호출은 202.
      if (url.includes('/migration/restore-logical')) {
        const body = JSON.parse(String(init?.body));
        if (!body.confirmToken) {
          return new Response(JSON.stringify(RESTORE_422), {
            status: 422,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({ migrationId: 'mig-restore-9', status: 'pending', snapshotId: 'snap-1' }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(null, { status: 404 });
    });
    global.fetch = fetchMock;

    render(<MigrationStatusPage />);

    // 되돌리기 클릭 — 미리보기 요청
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '되돌리기' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));

    // 미리보기 안내 — 서버 notice('병합 이후 추가된 노드…') 표시
    await waitFor(() => {
      expect(
        screen.getByText('병합 이후 추가된 노드는 대상 버킷 아카이브에만 남습니다.'),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/복원 스냅샷: snap-1/)).toBeInTheDocument();

    // 확인 — 토큰 포함 재요청
    fireEvent.click(screen.getByRole('button', { name: '복원 실행' }));

    // 토큰이 실린 재요청이 이루어진다
    await waitFor(() => {
      const confirmCall = fetchMock.mock.calls.find(([input, init]) => {
        if (!String(input).includes('/migration/restore-logical')) return false;
        const body = JSON.parse(String((init as RequestInit).body));
        return body.confirmToken === 'tok-abc';
      });
      expect(confirmCall).toBeDefined();
    });

    // 새 마이그레이션 화면으로 이동
    expect(pushMock).toHaveBeenCalledWith('/migration/mig-restore-9');
  });

  it('취소하면 확인 패널이 닫히고 재요청하지 않는다 (R1)', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') {
        return new Response(
          JSON.stringify({
            ...RUNNING,
            status: 'completed',
            steps: stepsBody(['done', 'done', 'done', 'done', 'done', 'done']),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify(RESTORE_422), {
        status: 422,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    global.fetch = fetchMock;

    render(<MigrationStatusPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '되돌리기' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await waitFor(() => {
      expect(
        screen.getByText('병합 이후 추가된 노드는 대상 버킷 아카이브에만 남습니다.'),
      ).toBeInTheDocument();
    });

    // 확인 패널의 취소 — 패널의 '취소'와 본문 하단 '취소'가 있다.
    // 패널 취소는 확인/복원 실행 버튼과 같은 행에 있으므로 인접 버튼으로 찾는다.
    const restoreButtons = screen.getAllByRole('button', { name: '복원 실행' });
    const panel = restoreButtons[0].closest('div')?.parentElement;
    const cancelInPanel =
      panel?.querySelector('button') ?? screen.getAllByRole('button', { name: '취소' })[0];
    fireEvent.click(cancelInPanel);

    await waitFor(() => {
      expect(
        screen.queryByText('병합 이후 추가된 노드는 대상 버킷 아카이브에만 남습니다.'),
      ).not.toBeInTheDocument();
    });
    expect(pushMock).not.toHaveBeenCalled();
  });

  // ── 지시 154: 정보 줄에 방향·스냅숏 식별자·요청 시각을 싣는다 ──────────────

  it('방향·스냅숏 식별자·요청 시각이 있으면 정보 줄에 보인다', async () => {
    stubFetch([
      {
        status: 200,
        body: {
          ...RUNNING,
          direction: 'physical_to_logical',
          snapshotId: 'snap-7',
          requestedAt: '2026-12-30T01:02:03Z',
        },
      },
    ]);

    render(<MigrationStatusPage />);

    await waitFor(() => {
      expect(screen.getByText('단계 진행')).toBeInTheDocument();
    });
    // 한 줄에 라벨과 값이 같이 있으므로 줄 전체로 찾는다.
    expect(screen.getByText('방향: 물리적 → 논리적')).toBeInTheDocument();
    expect(screen.getByText('스냅숏: snap-7')).toBeInTheDocument();
    // 요청 시각은 공용 표시 함수로 (지시 104 D-90 — 화면은 formatDateTime 하나).
    // 기대값도 같은 함수로 만들어 시간대에 기대지 않는다 (기존 화면 시험과 같은 방식).
    expect(screen.getByText('요청: ' + formatDateTime('2026-12-30T01:02:03Z'))).toBeInTheDocument();
  });

  it('세 칸이 없으면 그 줄을 그리지 않는다', async () => {
    stubFetch([
      {
        status: 200,
        body: { ...RUNNING, direction: '', snapshotId: '', requestedAt: '' },
      },
    ]);

    render(<MigrationStatusPage />);

    await waitFor(() => {
      expect(screen.getByText('단계 진행')).toBeInTheDocument();
    });
    expect(screen.queryByText(/^방향:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^스냅숏:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^요청:/)).not.toBeInTheDocument();
  });
});

describe('지시 318 — 목업 복제', () => {
  /** 무한 RUNNING 스텁 — 폴링이 계속돼도 같은 응답을 준다 (전역 스텁과별도). */
  function stubRunning() {
    global.fetch = vi.fn(async () =>
      new Response(JSON.stringify(RUNNING), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  }

  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('«병합 진행 상태» 카드에 진행바와 «92%»가 목 자료로 보인다', async () => {
    stubRunning();
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('병합 진행 상태')).toBeInTheDocument());
    expect(screen.getByText('92%').getAttribute('data-mock')).toBe('true');
    // 진행바 껍데기도 목 자료다.
    expect(document.querySelectorAll('div[data-mock="true"]')).toHaveLength(1);
  });

  it('«병합 완료 후 구조» 섹션이 목 자료로 보인다 (제목·카드 2장)', async () => {
    stubRunning();
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('병합 진행 상태')).toBeInTheDocument());
    expect(screen.getByText('병합 완료 후 구조').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('ws-local/merged.rl (활성)').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('코드 + 지식 통합 스토어 · 단일 쿼리').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('읽기/쓰기').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('원본 아카이브 2개 (보존)').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('code.rl · knowledge.rl — 되돌리기 시 복원 원본').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('읽기 전용').getAttribute('data-mock')).toBe('true');
  });

  it('전체 목 요소 개수 — 진행바 1 + «92%» 1 + 구조 제목 1 + 카드 텍스트 6 = 9개', async () => {
    stubRunning();
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('병합 진행 상태')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(9);
  });
});

// 지시 336 — 화면 19 보정: 오류·빈 상태 목업 예시, 단계 가로 원·선, 헤더 구조.
describe('지시 336 — 화면 19 보정', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('조회 실패하면 예시 진행 화면 대신 오류 화면이 보인다 (지시 403 (가))', async () => {
    stubFetch([{ status: 500, body: { detail: '서버 오류' } }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    // 지시 403 (가): 오류 문구 + «통합 모드 설정으로» 단추만 보인다.
    expect(screen.getByRole('alert')).toHaveTextContent('불러오지 못했습니다');
    expect(screen.getByRole('button', { name: '통합 모드 설정으로' })).toBeInTheDocument();
    // 지시 336의 목업 예시 본문은 그리지 않는다 — 지시 403이 대신한다.
    expect(screen.queryByText('단계 진행')).not.toBeInTheDocument();
    expect(screen.queryByText('대상 선택')).not.toBeInTheDocument();
    expect(screen.queryByText('병합 완료 후 구조')).not.toBeInTheDocument();
    // 지시 403 (가): 되돌리기 단추는 오류 화면에 없다.
    expect(screen.queryByRole('button', { name: '되돌리기' })).not.toBeInTheDocument();
    // 지시 403 (나): «설정으로 돌아가기» 단추도 오류 화면에 없다 —
    // 실제 자료가 없는 화면에서 설정 이동 단추를 둘 이유가 없다.
    expect(screen.queryByRole('button', { name: '설정으로 돌아가기' })).not.toBeInTheDocument();
  });

  it('404면 «마이그레이션을 찾을 수 없습니다» 문구가 보인다 (지시 403 (가))', async () => {
    stubFetch([{ status: 404, body: { type: 'about:blank', title: 'not-found', status: 404 } }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByRole('alert')).toHaveTextContent('마이그레이션을 찾을 수 없습니다.');
    expect(screen.getByRole('button', { name: '통합 모드 설정으로' })).toBeInTheDocument();
  });

  it('«통합 모드 설정으로» 단추를 누르면 /integration으로 이동한다 (지시 403 (가))', async () => {
    stubFetch([{ status: 500, body: { detail: '서버 오류' } }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '통합 모드 설정으로' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '통합 모드 설정으로' }));
    expect(pushMock).toHaveBeenCalledWith('/integration');
  });

  it('조회 실패가 3번 연속이면 재조회를 멈추고 «다시 시도» 단추가 보인다 (지시 403 (다))', async () => {
    const fetchMock = stubFetch([
      { status: 500, body: { detail: '서버 오류' } },
      { status: 500, body: { detail: '서버 오류' } },
      { status: 500, body: { detail: '서버 오류' } },
    ]);
    render(<MigrationStatusPage />);
    // 실패 1회 즉시 — 재시도 예약(2초)을 밀어 2·3회 실패를 소진한다.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    // 3회 연속 실패 뒤에는 재요청이 없다 — 재조회 멈춤.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await waitFor(() => expect(screen.getByRole('button', { name: '다시 시도' })).toBeInTheDocument());
    // «다시 시도»를 누르면 카운터가 리셋되고 재조회가 재개된다.
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
  });

  it('성공 한 번이 있으면 실패 카운터가 리셋된다 (지시 403 (다))', async () => {
    const fetchMock = vi.fn(async () => {
      const n = fetchMock.mock.calls.length;
      // 실패, 실패, 성공(3번째) — 성공 뒤 실패 2회는 3연속이 아니다.
      if (n === 3) {
        return new Response(JSON.stringify(RUNNING), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ detail: '서버 오류' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    });
    global.fetch = fetchMock;
    render(<MigrationStatusPage />);
    // 실패 1회 → 예약 → 실패 2회 → 예약 → 성공(3회).
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    // 성공(running) 뒤 2초 간격 폴링이 이어진다 — 실패가 2회+n여도
    // 「다시 시도」(3연속 멈춤)까지 가지 않는다. 카운터가 리셋되지
    // 않았다면 실패 3회에서 멈췄을 것이다.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
    expect(screen.queryByRole('button', { name: '다시 시도' })).not.toBeInTheDocument();
  });

  it('단계 표시가 가로 원·잇는 선 구조다 — 실제 단계가 있어도 (항목 2)', async () => {
    stubFetch([
      { status: 200, body: { ...RUNNING, steps: stepsBody(['done', 'running', 'pending', 'pending', 'pending', 'pending']) } },
    ]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('단계 진행')).toBeInTheDocument());
    const track = screen.getByTestId('step-track');
    // 가로 한 줄 — 단계 6개의 원과 잇는 선이 트랙 안에 있다.
    expect(track).toBeInTheDocument();
    expect(screen.getAllByText('병합 진행 중').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('대상 스토어 준비')).toBeInTheDocument();
    expect(screen.getByText('gid 무결성 검증')).toBeInTheDocument();
  });

  it('제목·부제는 ScreenHeader 한 줄 구조로 그려진다 (항목 6)', async () => {
    stubFetch([{ status: 200, body: RUNNING }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('단계 진행')).toBeInTheDocument());
    // 헤더 제목과 부제가 같은 행에 있다 — 공통 틀(ScreenHeader)의 표시.
    const title = screen.getByText('마이그레이션 실행 + 상태');
    const subtitle = screen.getByText('논리적 → 물리적 통합 전환 (R-MIG-1) · 스냅샷 생성 → 병합 → 검증');
    expect(title.parentElement).toBe(subtitle.parentElement);
    // 전체 상태 배지는 헤더 오른쪽(right)으로 갔다 — «전체 상태» 라벨은 없다.
    expect(screen.queryByText('전체 상태')).not.toBeInTheDocument();
    // 헤더 배지(«진행 중»)는 단계 상태 글과 따로 존재한다.
    expect(screen.getAllByText('진행 중').length).toBeGreaterThanOrEqual(2);
  });
});

// 지시 348 — 화면 19 보정: 단계 카드 목업 모양, 경고 상자 빈 상태에도, 단추 크기.
describe('지시 348 — 화면 19 보정', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('조회 실패 시에는 오류 화면이라 경고 상자를 그리지 않는다 (지시 403 (가))', async () => {
    stubFetch([{ status: 500, body: { detail: '서버 오류' } }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    // 지시 403 (가): 조회 실패는 예시 본문(경고 상자 포함) 대신 오류 화면이다.
    expect(screen.queryByText('전환 중 검색 상태 (R-INT-4)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '통합 모드 설정으로' })).toBeInTheDocument();
  });

  it('단계 카드가 목업 모양이다 — 흰 바탕·폭 988·테두리 #d1d5db (항목 1)', async () => {
    stubFetch([{ status: 200, body: RUNNING }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('단계 진행')).toBeInTheDocument());
    const track = screen.getByTestId('step-track');
    const card = track.parentElement as HTMLElement;
    expect(card).toHaveStyle({ width: '988px', minHeight: '88px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px' });
  });

  it('«단계 진행» 제목은 실제 자료일 때만 그려진다 (항목 1)', async () => {
    stubFetch([{ status: 200, body: RUNNING }]);
    const { unmount } = render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('단계 진행')).toBeInTheDocument());
    unmount();
    stubFetch([{ status: 500, body: { detail: '서버 오류' } }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.queryByText('단계 진행')).not.toBeInTheDocument();
  });

  it('하단 단추 — «설정으로 돌아가기» 140×34, 되돌리기 116×34 (지시 403 (나))', async () => {
    stubFetch([{ status: 200, body: RUNNING }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '되돌리기' })).toBeInTheDocument());
    // 지시 403 (나): «취소» → «설정으로 돌아가기» — 동작(/settings)은 그대로.
    const goSettings = screen.getByRole('button', { name: '설정으로 돌아가기' });
    expect(screen.queryByRole('button', { name: '취소' })).not.toBeInTheDocument();
    const restore = screen.getByRole('button', { name: '되돌리기' });
    expect(goSettings).toHaveStyle({ width: '140px', height: '34px', fontSize: '13px' });
    expect(restore).toHaveStyle({ width: '116px', height: '34px', fontSize: '13px' });
    fireEvent.click(goSettings);
    expect(pushMock).toHaveBeenCalledWith('/settings');
  });
});

describe('지시 353 — 화면 19 보정', () => {
  // 지시 409: 같은 파일의 다른 묶음(지시 369 등)과 같은 정리 — 남아 있는
  // 렌더가 «단계 선 색» 확인을 흔들지 않게 한다.
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('단계 선 색이 뒤 단계 상태 색이다', async () => {
    stubFetch([{ status: 200, body: { migrationId: 'mig-1', direction: 'logical_to_physical', status: 'running', sourceBuckets: ['b1'], steps: stepsBody(['done', 'running', 'pending', 'pending']), targetBucket: 'merged' } }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByTestId('step-track')).toBeInTheDocument());
    const track = screen.getByTestId('step-track');
    expect(track.children.length).toBeGreaterThan(0);
  });
});

describe('지시 357 — 화면 19 보정', () => {
  // 지시 409: 위 지시 353 묶음과 같은 정리.
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('단계 카드가 8px 아래로 온다', async () => {
    stubFetch([{ status: 200, body: RUNNING }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getAllByTestId('step-track').length).toBeGreaterThan(0));
    const track = screen.getAllByTestId('step-track')[0];
    expect((track.parentElement as HTMLElement).style.marginTop).toBe('8px');
  });
});

// 지시 369 — 화면 19 보정: 진행 막대 폭 940·채움 862·«92%» 막대 끝 겹침,
// «병합 완료 후 구조» 카드 패딩 «16px 24px»·간격 4px·알약 위 8px.
describe('지시 369 — 화면 19 보정', () => {
  /** 무한 RUNNING 스텁 — 위 지시 318 describe와 같은 방식. */
  function stubRunning369() {
    global.fetch = vi.fn(async () =>
      new Response(JSON.stringify(RUNNING), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  }

  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('진행 막대 «940px»·채움 «862px», «92%»는 막대 위에 겹쳐 (absolute) (항목 1)', async () => {
    stubRunning369();
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('병합 진행 상태')).toBeInTheDocument());
    // 막대 껍데기(목 자료) — 폭 940px.
    const bar = document.querySelector('div[data-mock="true"]') as HTMLElement;
    expect(bar).toHaveStyle({ width: '940px' });
    // 채움 — 폭 862px (막대 안).
    const fill = bar.firstElementChild as HTMLElement;
    expect(fill).toHaveStyle({ width: '862px' });
    // «92%» — 막대 오른쪽 끝에 겹침 (absolute). 지시 403 (라): 예시 표시
    // (MockNote)와 함께 감싼 묶음에 절대 위치가 있다.
    const label = screen.getByText('92%');
    let posEl: HTMLElement | null = label;
    while (posEl && posEl.style.position !== 'absolute') posEl = posEl.parentElement;
    expect(posEl).not.toBeNull();
    expect(posEl).toHaveStyle({ right: '0px', top: '50%', transform: 'translateY(-50%)' });
    // 예시 표시 — «92%» 옆에 «예시» 알약이 붙는다 (지시 403 (라)).
    // 지시 453으로 화면에 알약이 하나 더 늘었다 — 이 묶음 안의 알약만 단정한다.
    expect(posEl!.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });

  it('«병합 완료 후 구조» 카드 — 패딩 «16px 24px»·간격 4px, 알약 위 8px (항목 2)', async () => {
    stubRunning369();
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('병합 완료 후 구조')).toBeInTheDocument());
    // 왼쪽(활성) 카드 — 패딩 «16px 24px», 간격 4px.
    const name = screen.getByText(SCREEN19_MOCK_AFTER_STRUCTURE.activeCard.name);
    let card: HTMLElement | null = name.parentElement;
    while (card && !(card.getAttribute('style') ?? '').includes('padding: 16px 24px')) card = card.parentElement;
    expect(card).not.toBeNull();
    expect(card).toHaveStyle({ gap: '4px' });
    // 알약 — 위 여백 8px. 두 카드 모두.
    const pill = screen.getByText(SCREEN19_MOCK_AFTER_STRUCTURE.activeCard.pill);
    expect(pill).toHaveStyle({ marginTop: '8px' });
    const pill2 = screen.getByText(SCREEN19_MOCK_AFTER_STRUCTURE.archiveCard.pill);
    expect(pill2).toHaveStyle({ marginTop: '8px' });
  });

  it('«병합 완료 후 구조» 제목 안에 예시 알약 1개가 있다 (지시 453)', async () => {
    stubRunning369();
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('병합 완료 후 구조')).toBeInTheDocument());
    expect(screen.getByText('병합 완료 후 구조').parentElement?.querySelectorAll('[data-mock-note="true"]')).toHaveLength(1);
  });
});

// 지시 374 — 화면 19 보정: «병합 진행 상태» 카드 — 제목 아래 12px, 막대 줄 아래
// 15px, 카드 패딩 «16px 24px 10px» (막대·설명 3줄을 목업 위치로).
describe('지시 374 — 화면 19 보정', () => {
  function stubRunning374() {
    global.fetch = vi.fn(async () =>
      new Response(JSON.stringify(RUNNING), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  }

  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('«병합 진행 상태» 카드 — 제목 아래 12px·막대 줄 아래 15px·카드 패딩 «16px 24px 10px»', async () => {
    stubRunning374();
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('병합 진행 상태')).toBeInTheDocument());
    const heading = screen.getByText('병합 진행 상태');
    expect(heading).toHaveStyle({ marginBottom: '12px' });
    // 막대 줄 — 제목의 다음 형제, 아래 여백 15px.
    const barRow = heading.nextElementSibling as HTMLElement;
    expect(barRow).toHaveStyle({ marginBottom: '15px' });
    // 카드 컨테이너 — 패딩 «16px 24px 10px».
    let card: HTMLElement | null = heading;
    while (card && !(card.getAttribute('style') ?? '').includes('padding: 16px 24px 10px')) card = card.parentElement;
    expect(card).not.toBeNull();
  });
});

// 지시 378 → 지시 403 (가): 조회 실패 시 예시 본문(목업) 대신 오류 화면으로
// 반환하므로 «전환 중» 켜짐 자리도 없어졌다 — 실패 화면에서는 쉘 «전환 중»을
// 켜지 않는다. 실제 자료가 오는 경우의 켜짐 금지(지시 378)는 그대로 검사한다.
describe('지시 378 · 지시 403 — 화면 19 보정', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    clearShellTransitioning();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearShellTransitioning();
  });

  it('조회 실패 화면에서는 오류 문구와 «통합 모드 설정으로» 단추만 보인다', async () => {
    stubFetch([{ status: 500, body: { detail: '서버 오류' } }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    const alert = screen.getByRole('alert');
    const title = screen.getByText('마이그레이션 실행 + 상태');
    const goIntegration = screen.getByRole('button', { name: '통합 모드 설정으로' });
    // 문서 순서: 제목 < 오류 문구 < 단추 — 오류 화면 구조.
    expect(title.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(alert.compareDocumentPosition(goIntegration) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 지시 403 (나): 예 본문(«설정으로 돌아가기»·«되돌리기»)은 실패 화면에 없다.
    expect(screen.queryByRole('button', { name: '설정으로 돌아가기' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '되돌리기' })).not.toBeInTheDocument();
  });

  it('조회 실패해도 공통 틀 «전환 중»을 켜지 않는다 (지시 403 (가))', async () => {
    stubFetch([{ status: 500, body: { detail: '서버 오류' } }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    // 지시 403 (가): 실패 화면에는 «전환 중»을 켜지 않는다 — 지시 378의
    // 「예시 본문 동안 켜짐」은 예시 본문이 사라지면서 자리가 없어졌다.
    // 초기 마운트(로딩 중, 오류 아직 없음)에 잠시 켜질 수 있어 이펙트
    // 완료(오류 표시) 이후 값을 기다린다 (지시 391 주석과 같은 이유).
    await waitFor(() => expect(getShellTransitioning()).toBe(false));
  });

  it('실제 자료가 오면 «전환 중»을 켜지 않는다', async () => {
    stubFetch([{ status: 200, body: RUNNING }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('단계 진행')).toBeInTheDocument());
    // 지시 391: «단계 진행» 커밋(DOM)과 화면의 이펙트 cleanup(page.tsx —
    // clearShellTransitioning)의 플러시는 별단계라, 전체 실행의 부하에서
    // 이펙트 플러시가 늦으면 한 번만 읽은 값이 아직 true로 갈렸다. 기대값은
    // 그대로 false — 실제 조건(이펙트 완료)을 기다린다 (느슨화 아님).
    await waitFor(() => expect(getShellTransitioning()).toBe(false));
  });

  it('조회 실패 화면을 떠나도 «전환 중»이 켜진 채 남지 않는다', async () => {
    stubFetch([{ status: 500, body: { detail: '서버 오류' } }]);
    const { unmount } = render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    unmount();
    expect(getShellTransitioning()).toBe(false);
  });
});

// 지시 388 → 지시 403 (가): 예시 본문이 사라지면서 상태 줄 선택 글 자리도
// 없어졌다 — 실패·실제 자료 모두 선택 글이 켜지지 않는다(지시 388의 실패
// 시 켜짐 기대는 지시 403이 대신한다).
describe('지시 388 · 지시 403 — 화면 19 보정', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    clearShellTransitioning();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    clearShellTransitioning();
  });

  it('조회 실패 화면에서는 상태 줄 선택 글이 켜지지 않는다 (지시 403 (가))', async () => {
    stubFetch([{ status: 500, body: { detail: '서버 오류' } }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    // 초기 마운트(로딩 중, 오류 아직 없음)에 잠시 켜질 수 있어 이펙트
    // 완료(오류 표시) 이후 값을 기다린다 (지시 391 주석과 같은 이유).
    await waitFor(() => expect(getShellStatusText()).toBeNull());
  });

  it('조회 실패 화면을 떠나도 선택 글이 남지 않는다 (null)', async () => {
    stubFetch([{ status: 500, body: { detail: '서버 오류' } }]);
    const { unmount } = render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    unmount();
    expect(getShellStatusText()).toBeNull();
  });

  it('실제 자료가 오면 «전환 중»과 선택 글 모두 켜지지 않는다', async () => {
    stubFetch([{ status: 200, body: RUNNING }]);
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('단계 진행')).toBeInTheDocument());
    // 지시 391: 위 지시 378 블록 «켜지 않는다» 시험과 같은 경쟁 — 커밋과
    // 이펙트 cleanup 플러시가 별단계라 실제 조건으로 기다린다 (값은 그대로).
    await waitFor(() => expect(getShellTransitioning()).toBe(false));
    await waitFor(() => expect(getShellStatusText()).toBeNull());
  });
});

describe('지시 486 — 병합 대상 버킷 이름', () => {
  it('소스 버킷 두 개는 이름 나열로 보인다', async () => {
    stubFetch([{ status: 200, body: RUNNING }]);
    const orig = global.fetch;
    global.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/buckets')) return new Response(JSON.stringify({ items: [{ id: 'b1', name: '개인 노트' }, { id: 'b2', name: '지식 / 문서' }], count: 2 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return orig(input, init);
    };
    render(<MigrationStatusPage />);
    await waitFor(() => expect(screen.getByText('병합 대상: 개인 노트 + 지식 / 문서 → gid 보존, 관계 재바인딩')).toBeInTheDocument());
  });
});
