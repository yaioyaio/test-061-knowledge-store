/**
 * 저장소 연결 + 인제스트 화면 테스트 (지시 36 B, 화면 20).
 * 요건: 추출 미지원 안내 표시, 제출 비활성, 연결된 저장소 목록(저장소 인제스트 잡),
 * 진행률·상세·해제 버튼 비활성.
 * 주의: 저장소 인제스트 입력 검증(SSRF·경로 탈출)은 서버에 없으므로 화면이
 * 검증 없는 실행 경로를 만들지 않는지(제출 비활성)가 핵심 검증 항목이다.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import RepoIngestPage from './page';

const bucketItems = [
  { id: 'bkt-1', name: '핵심 서비스', state: 'active', ingestMode: 'auto' },
];

const ingestStatus = {
  items: [
    {
      id: 'job-20',
      bucketId: 'bkt-1',
      kind: 'repository',
      state: 'committed',
      sourceRef: 'repo/backend',
      createdAt: '2026-12-28T10:00:00Z',
    },
    {
      id: 'job-21',
      bucketId: 'bkt-1',
      kind: 'document',
      state: 'committed',
      sourceRef: 'job-21/문서.md',
      createdAt: '2026-12-28T09:00:00Z',
    },
  ],
  count: 2,
};

// 라우터 스텁 — 매 렌더 같은 객체여야 useEffect 무한 루프가 없다.
const routerStub = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** 응답을 조립해 돌려주는 fetch 스텁. 호출을 기록한다. */
function stubFetch(responses: Array<{ match: (url: string) => boolean; response: Response }>) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    for (const r of responses) {
      if (r.match(url)) return r.response;
    }
    return new Response(JSON.stringify({ detail: 'stub: 매칭 없음' }), {
      status: 500,
      headers: { 'Content-Type': 'application/problem+json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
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

describe('저장소 연결 + 인제스트 화면', () => {
  it('추출 미지원 안내를 표시하고 저장소 연결 제출이 비활성이다', async () => {
    const { calls } = stubFetch([
      {
        match: (u) => u.includes('/buckets/bkt-1/ingest/status'),
        response: json(200, ingestStatus),
      },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);

    render(<RepoIngestPage />);

    // 추출 미지원 안내 문구 (목업 미지원 사실 고지).
    await waitFor(() => {
      expect(
        screen.getByText('저장소 인제스트는 아직 추출을 지원하지 않습니다.'),
      ).toBeInTheDocument();
    });
    // 제출 버튼 비활성 — 검증 없는 실행 경로를 만들지 않는다.
    expect(screen.getByRole('button', { name: '저장소 연결' })).toHaveAttribute('aria-disabled', 'true');
    // 어떤 경로로도 저장소 연결 요청이 나가지 않는다.
    expect(calls.filter((u) => u.includes('/ingest/repos'))).toHaveLength(0);
  });

  it('연결된 저장소 목록은 저장소 인제스트 잡만 표시하고 상세·해제가 비활성이다', async () => {
    stubFetch([
      {
        match: (u) => u.includes('/buckets/bkt-1/ingest/status'),
        response: json(200, ingestStatus),
      },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);

    render(<RepoIngestPage />);

    await waitFor(() => {
      expect(screen.getByText('연결된 저장소 (1)')).toBeInTheDocument();
    });
    expect(screen.getByText('repo/backend')).toBeInTheDocument();
    // 문서 업로드 잡은 저장소 목록에 나가지 않는다.
    expect(screen.queryByText('job-21/문서.md')).not.toBeInTheDocument();
    // 진행률·상세 세부는 API 없음 — 버튼 비활성.
    expect(screen.getByRole('button', { name: '상세' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: '해제' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('버킷이 없으면 안내 문구를 표시하고 폼을-show하지 않는다', async () => {
    stubFetch([
      { match: () => true, response: json(200, { items: [], count: 0 }) },
    ]);

    render(<RepoIngestPage />);

    await waitFor(() => {
      expect(screen.getByText(/활성 버킷이 없습니다/)).toBeInTheDocument();
    });
    // 저장소 연결 폼 없음.
    expect(screen.queryByRole('button', { name: '저장소 연결' })).not.toBeInTheDocument();
  });
});
