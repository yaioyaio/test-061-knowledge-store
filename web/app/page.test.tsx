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
  it('값이 없으면 그 줄이 없다', async () => {
    stubOverviewWithStats({ bucketId: 'bkt-1', name: '현재 리서치', state: 'active', ingest: { jobCount: 0, queuedCount: 0, runningCount: 0 }, review: { pendingCount: 0 }, graph: { available: false }, meta: { note: '' } });
    render(<OverviewPage />);
    await waitFor(() => expect(screen.getByText('현재 리서치')).toBeInTheDocument());
    expect(screen.queryByTestId('overview-bucket-counts')).toBeNull();
  });
});
