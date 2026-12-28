/**
 * 역링크 뷰 화면 테스트 (지시 35 화면 27).
 * 지시 35 요구: 목록 표시 / 0건 빈 상태 / 항목 클릭(이동 →) 시 그 노드 상세.
 * fetch 는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import BacklinksPage from './page';

const replaceMock = vi.fn();
const pushMock = vi.fn();
const routerStub = { replace: replaceMock, push: pushMock, refresh: vi.fn() };

// 지시 35: gid는 콜론을 포함 — 라우터는 인코딩된 세그먼트를 준다.
const GID = 'ws-01:test:node-0042';
const ENCODED_GID = encodeURIComponent(GID);

const paramsStub = { gid: ENCODED_GID };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
  useParams: () => paramsStub,
}));

const ITEMS = [
  {
    gid: 'ws-01:test:node-0007',
    label: '아키텍처 결정록',
    type: 'Document',
    bucketId: 'bkt-1',
    confidenceTag: 'EXTRACTED',
    confidence: 1.0,
    source: '아키텍처 결정록.md',
    excerpt: '본 노드의 원본 위치',
    edgeType: 'REFERENCES',
  },
  {
    gid: 'ws-02:test:node-0011',
    label: '통합 모드 비교 메모',
    type: 'Note',
    bucketId: 'bkt-2',
    confidenceTag: 'INFERRED',
    confidence: 0.85,
    source: '비교 메모.md',
    excerpt: '보류 결정의 근거 문서',
    edgeType: 'REFERENCES',
  },
];

function stubFetch(body: unknown) {
  const fn = vi.fn(async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  global.fetch = fn;
  return fn;
}

describe('역링크 뷰 화면 (27)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('역링크 목록을 표시한다 (인코딩된 gid로 조회)', async () => {
    const fetchMock = stubFetch({ items: ITEMS, count: 2 });
    render(<BacklinksPage />);

    await waitFor(() => {
      expect(screen.getByText('아키텍처 결정록')).toBeInTheDocument();
    });
    expect(screen.getByText('통합 모드 비교 메모')).toBeInTheDocument();
    expect(screen.getByText('관계: REFERENCES')).toBeInTheDocument();
    // 조회 URL에 인코딩된 gid (스텅 호출 인자 — vi.fn 시그니처가 빈 튜플로 추론되는 것 회피)
    const urls: string[] = (fetchMock.mock.calls as unknown[][]).map((call) => String(call[0] ?? ''));
    expect(urls.some((u) => u.includes(`/nodes/${ENCODED_GID}/backlinks`))).toBe(true);
    // 그룹 타이틀 (버킷별 개수)
    expect(screen.getByText(/bkt-1 버킷 \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/bkt-2 버킷 \(1\)/)).toBeInTheDocument();
  });

  it('역링크 0건이면 빈 상태를 표시한다', async () => {
    stubFetch({ items: [], count: 0 });
    render(<BacklinksPage />);

    await waitFor(() => {
      expect(
        screen.getByText('이 노드를 참조하는 역링크가 없습니다.'),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/역링크 0건/)).toBeInTheDocument();
  });

  it('항목의 이동 → 클릭 시 그 노드 상세로 간다', async () => {
    stubFetch({ items: ITEMS, count: 2 });
    render(<BacklinksPage />);

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: '이동 →' }).length).toBe(2);
    });

    // 첫 항목 (아키텍처 결정록) 이동
    const moveButtons = screen.getAllByRole('button', { name: '이동 →' });
    fireEvent.click(moveButtons[0]);

    expect(pushMock).toHaveBeenCalledWith(
      `/nodes/${encodeURIComponent(ITEMS[0].gid)}`,
    );
  });
});