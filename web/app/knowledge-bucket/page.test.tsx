/**
 * 지식 / 문서 버킷 대시보드 화면 테스트 (지시 36 B, 화면 03).
 * 요건: 통계 카드 3종, 최근 문서 목록, 선별 인제스트 안내, 빠른 이동.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

import { formatDateTime } from '@/src/lib/datetime';

import KnowledgeBucketPage from './page';

const bucketItems = [
  { id: 'bkt-2', name: '운영 지식', state: 'active', ingestMode: 'semi_auto' },
];

const statsResponse = {
  bucketId: 'bkt-2',
  name: '운영 지식',
  state: 'active',
  ingest: { jobCount: 5, queuedCount: 0, runningCount: 0 },
  review: { pendingCount: 0 },
  graph: { available: true, nodeCount: 10, relCount: 4 },
  meta: { note: 'stub' },
};

const ingestStatus = {
  items: [
    {
      id: 'job-10',
      bucketId: 'bkt-2',
      kind: 'document',
      state: 'committed',
      sourceRef: 'job-10/운영매뉴얼.md',
      createdAt: '2026-12-28T08:00:00Z',
      finishedAt: '2026-12-28T08:02:00Z',
    },
    {
      id: 'job-11',
      bucketId: 'bkt-2',
      kind: 'repository',
      state: 'committed',
      sourceRef: 'repo/docs',
      createdAt: '2026-12-28T07:00:00Z',
      finishedAt: '2026-12-28T07:01:00Z',
    },
  ],
  count: 2,
};

// 라우터 스텁 — 매 렌더 같은 객체여야 useEffect 무한 루프가 없다.
const routerStub = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** 응답을 조립해 돌려주는 fetch 스텁. */
function stubFetch(responses: Array<{ match: (url: string) => boolean; response: Response }>) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const r of responses) {
      if (r.match(url)) return r.response;
    }
    return new Response(JSON.stringify({ detail: 'stub: 매칭 없음' }), {
      status: 500,
      headers: { 'Content-Type': 'application/problem+json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return { fn };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('지식 / 문서 버킷 화면', () => {
  it('통계 카드 3종(노드·엣지·최종 업로드)을 표시한다', async () => {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-2/stats'), response: json(200, statsResponse) },
      {
        match: (u) => u.includes('/buckets/bkt-2/ingest/status'),
        response: json(200, ingestStatus),
      },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);

    render(<KnowledgeBucketPage />);

    await waitFor(() => {
      expect(screen.getByText('10')).toBeInTheDocument();
    });
    expect(screen.getByText('4')).toBeInTheDocument();
    // 최종 업로드 시각 — 문서 업로드 잡 커밋 시각만 쓴다 (저장소 잡 시각 아님).
    // 표기는 환경 시간대에 따라 달라지므로 기대값을 조립하지 않고 공용 함수로
    // 만든다 — 화면이 원문 ISO 를 찍으면 이 단언은 깨진다.
    expect(screen.getByText(formatDateTime('2026-12-28T08:02:00Z'))).toBeInTheDocument();
    expect(screen.queryByText('2026-12-28T08:02:00Z')).not.toBeInTheDocument();
  });

  it('최근 문서 목록에 문서 업로드 잡만 표시한다', async () => {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-2/stats'), response: json(200, statsResponse) },
      {
        match: (u) => u.includes('/buckets/bkt-2/ingest/status'),
        response: json(200, ingestStatus),
      },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);

    render(<KnowledgeBucketPage />);

    await waitFor(() => {
      expect(screen.getByText('최근 문서 (1)')).toBeInTheDocument();
    });
    expect(screen.getByText('job-10/운영매뉴얼.md')).toBeInTheDocument();
    // 저장소 인제스트 잡은 지식 버킷의 최근 문서에 나가지 않는다.
    expect(screen.queryByText('repo/docs')).not.toBeInTheDocument();
  });

  it('선별 인제스트 안내와 빠른 이동 버튼을 표시한다', async () => {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-2/stats'), response: json(200, statsResponse) },
      {
        match: (u) => u.includes('/buckets/bkt-2/ingest/status'),
        response: json(200, ingestStatus),
      },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);

    render(<KnowledgeBucketPage />);

    await waitFor(() => {
      expect(screen.getByText('선별적 시맨틱 추출 (R-ING-1)')).toBeInTheDocument();
    });
    // 빠른 이동 버튼 3종 (목업 문구).
    expect(screen.getByRole('button', { name: '노트 편집기 (개인 노트와 동일 규격)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '위키 뷰 (문서 개념 페이지)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '문서 업로드 (12에서 업로드)' })).toBeInTheDocument();
  });
});
