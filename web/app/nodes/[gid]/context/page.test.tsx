/**
 * 노드 맥락 뷰 화면 테스트 (지시 35 화면 22).
 * 지시 35 요구: 맥락(원문 발췌 등 목업 요소) 표시 / 빈 맥락 / 검수 행 → 22 진입.
 * fetch 는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import NodeContextPage from './page';
import ReviewQueuePage from '../../../review/page';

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

/** 맥락 응답 스텁 — 빈 발췌는 excerpt ''. */
function stubFetch(contextBody: unknown) {
  const fn = vi.fn(async () =>
    new Response(JSON.stringify(contextBody), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  global.fetch = fn;
  return fn;
}

const CONTEXT = {
  gid: GID,
  source: '아키텍처-결정서.pdf · p.3 · 시맨틱 추출 입력 원문',
  excerpt: '…통합 모드는 사용자가 선택하며, 기본값은 논리적 통합이다.',
  meta: { note: '원문 확장 컨텍스트는 마크다운 원본 파싱 연동 후속' },
};

describe('노드 맥락 뷰 화면 (22)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('맥락(원문 발췌·출처 등 목업 요소)을 표시한다', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);

    await waitFor(() => {
      expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument();
    });
    // 출처·발췌
    expect(screen.getByText(CONTEXT.source)).toBeInTheDocument();
    expect(screen.getByText(CONTEXT.excerpt)).toBeInTheDocument();
    // 추정 근거 섹션 (목업 문구)
    expect(screen.getByText('추정 근거 (왜 INFERRED인가)')).toBeInTheDocument();
    expect(screen.getByText('두 개념이 실제로 관련 있는가?')).toBeInTheDocument();
    // 판정 결과 안내
    expect(screen.getByText('승인 → EXTRACTED로 승격, 기본 그래프 포함 (F6)')).toBeInTheDocument();
  });

  it('빈 맥락이면 발췌 없음 안내를 표시한다', async () => {
    stubFetch({ ...CONTEXT, excerpt: '' });
    render(<NodeContextPage />);

    await waitFor(() => {
      expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument();
    });
    expect(screen.getByText('원문 발췌가 없습니다.')).toBeInTheDocument();
  });

  it('검수 큐 행 클릭으로 맥락 화면에 진입한다', async () => {
    // 검수 큐 렌더 — 항목 1건
    const reviewFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/review/queue/stats')) {
        return new Response(
          JSON.stringify({ pending: 1, threshold: 5, overThreshold: false }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/review/queue')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'rv-1',
                bucketId: 'bkt-1',
                targetGid: GID,
                targetKind: 'edge',
                confidenceAtSubmit: 0.55,
                promotedTag: 'EXTRACTED',
                createdAt: '2026-12-28T00:00:00Z',
              },
            ],
            count: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      );
    });
    global.fetch = reviewFn;

    render(<ReviewQueuePage />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: GID }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: GID }));

    // 노드 맥락으로 이동 — 인코딩된 gid + context 세그먼트
    expect(pushMock).toHaveBeenCalledWith(`/nodes/${ENCODED_GID}/context`);
  });
});
