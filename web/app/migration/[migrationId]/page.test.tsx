/**
 * 마이그레이션 상태 화면 테스트 (지시 34 화면 19).
 * 지시 34 요구: running → 단계 표시·2초 뒤 재요청 / 성공(completed) 뒤 요청 없음 /
 * 실패(failed) 시 사유 표시 / 언마운트 뒤 요청 없음.
 * fetch 는 전부 가짜, 타이머는 가짜로 밀어준다 (vi.useFakeTimers).
 */

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import MigrationStatusPage from './page';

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
    expect(screen.getByText('진행 중')).toBeInTheDocument();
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
      expect(screen.getByText('완료')).toBeInTheDocument();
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
});
