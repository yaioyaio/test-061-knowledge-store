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

/** 맥락 응답 스텁 — 지시 44 D-37 원문 확장 컨텍스트 필드 포함. */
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
  excerpt: '통합 모드는 사용자가 선택하며, 기본값은 논리적 통합이다.',
  before: '이전 문맥: 논리적 통합은 그대로 둔다. ',
  after: ' 이후 문맥: 물리적 통합은 별도 결정이 필요하다.',
  contextAvailable: true,
  reason: '',
  truncatedBefore: false,
  truncatedAfter: false,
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

  it('원문 앞 문맥·뒤 문맥을 발췌 양쪽에 표시한다 (지시 44 원문 확장 컨텍스트)', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);

    await waitFor(() => {
      expect(screen.getByText(CONTEXT.excerpt)).toBeInTheDocument();
    });
    // 앞 문맥·뒤 문맥 모두 텍스트로 표시 (렌더 시 공백이 정리되므로 잘라 비교)
    expect(screen.getByText(CONTEXT.before.trim())).toBeInTheDocument();
    expect(screen.getByText(CONTEXT.after.trim())).toBeInTheDocument();
    // 잘리지 않았으면 '…' 없음
    expect(document.body.textContent).not.toContain('…');
  });

  it('앞뒤가 잘렸으면 잘린 쪽에 … 를 표시한다', async () => {
    stubFetch({ ...CONTEXT, truncatedBefore: true, truncatedAfter: true });
    render(<NodeContextPage />);

    await waitFor(() => {
      expect(screen.getByText(CONTEXT.excerpt)).toBeInTheDocument();
    });
    expect(screen.getByText(`…${CONTEXT.before.trim()}`)).toBeInTheDocument();
    expect(screen.getByText(`${CONTEXT.after.trim()}…`)).toBeInTheDocument();
  });

  it('맥락을 사용할 수 없으면 reason 안내를 표시한다', async () => {
    stubFetch({
      ...CONTEXT,
      contextAvailable: false,
      reason: '원본에서 발췌 위치를 찾지 못함',
      before: '',
      after: '',
    });
    render(<NodeContextPage />);

    await waitFor(() => {
      expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument();
    });
    expect(screen.getByText('원본에서 발췌 위치를 찾지 못함')).toBeInTheDocument();
    // 발췌·문맥은 표시하지 않음
    expect(screen.queryByText(CONTEXT.excerpt)).not.toBeInTheDocument();
    expect(screen.queryByText(CONTEXT.before)).not.toBeInTheDocument();
  });

  it('원문에 <script>가 있어도 태그로 렌더링하지 않는다 (텍스트로만)', async () => {
    stubFetch({
      ...CONTEXT,
      before: '앞 문맥 <script>alert(1)</script> ',
      excerpt: '발췌 <b>강조</b> 내용',
      after: ' 뒤 문맥 &lt;img onerror&gt;',
    });
    const { container } = render(<NodeContextPage />);

    await waitFor(() => {
      expect(screen.getByText(/발췌 <b>강조<\/b> 내용/)).toBeInTheDocument();
    });
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    // 텍스트로는 보인다 (정규화된 문자열로 비교)
    expect(screen.getByText(/앞 문맥 <script>alert\(1\)<\/script>/)).toBeInTheDocument();
    expect(screen.getByText(/발췌 <b>강조<\/b> 내용/)).toBeInTheDocument();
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

describe('지시 303 — 목업 복제', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('원문 카드에 «추정 관계가 발견된 문장…» 2줄과 «관련 원문 노드» 행 2개가 보인다', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    expect(screen.getByText('추정 관계가 발견된 문장 — 두 개념(파사드, 스토어 분할 규칙)이')).toBeInTheDocument();
    expect(screen.getByText('같은 문맥에서 언급되어 REFERENCES 관계로 추정됨')).toBeInTheDocument();
    expect(screen.getByText('관련 원문 노드')).toBeInTheDocument();
    expect(screen.getByText('Concept: 통합 모드 파사드')).toBeInTheDocument();
    expect(screen.getByText('이 문서에서 추출 · INFERRED 0.85')).toBeInTheDocument();
    expect(screen.getByText('Decision: 스토어 분할 규칙')).toBeInTheDocument();
    expect(screen.getByText('개인 노트에서 추출 · EXTRACTED 1.0')).toBeInTheDocument();
    expect(screen.getByText('원문 클릭 시 해당 위치로 이동 · 원본 PDF는 보존')).toBeInTheDocument();
    // 개수 확인 — 원문 카드 목 요소: 문장 묶음 1 + «관련 원문 노드» 제목 1 + 행 2 + 하단 안내 1 = 5개.
    const card = screen.getByText('원문 맥락 (출처 문서)').closest('div[class]') as HTMLElement;
    expect(card.querySelectorAll('[data-mock="true"]').length).toBeGreaterThanOrEqual(5);
  });

  it('추정 근거 카드에 «신뢰도 루브릭 (Graphify)» 바·값·스케일이 보인다', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    expect(screen.getByText('신뢰도 루브릭 (Graphify)')).toBeInTheDocument();
    expect(screen.getByText('0.55 — speculative (추정)')).toBeInTheDocument();
    expect(screen.getByText('0.95 명시적 참조 → 0.85 강한 근거 → 0.75 합리적')).toBeInTheDocument();
    expect(screen.getByText('→ 0.65 이름 유사만 → 0.55 추측')).toBeInTheDocument();
    // 개수 확인 — 루브릭 목 요소: 제목 1 + 바 1 + 값 1 + 스케일 2 = 5개.
    const rubricTitle = screen.getByText('신뢰도 루브릭 (Graphify)');
    expect(rubricTitle.getAttribute('data-mock')).toBe('true');
    expect(document.querySelectorAll('[data-mock="true"]').length).toBeGreaterThanOrEqual(5);
  });

  it('체크 상자 3개가 목업 모양(체크 2·빈 1)이고 눌러도 아무 일도 하지 않는다', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    const boxes = Array.from(document.querySelectorAll('button[data-mock="true"]'));
    // 체크 상자만 목 자료 단추다 — «검수 큐로»·«노드 상세로» 등 기존 단추와 구분.
    expect(boxes).toHaveLength(3);
    expect(boxes[0].getAttribute('type')).toBe('button');
    const before = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.length;
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[2]);
    expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before);
    expect(pushMock).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
    // 글자는 기존 그대로 보인다.
    expect(screen.getByText('두 개념이 실제로 관련 있는가?')).toBeInTheDocument();
    expect(screen.getByText('관계 타입이 적절한가? (REFERENCES 외)')).toBeInTheDocument();
  });

  it('추정 근거 카드 아래 «일괄 승인…» «에이전트 지침…» 주석 2줄이 보인다', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    expect(screen.getByText('일괄 승인 시 체크리스트 생략 — 신중 사용 권장')).toBeInTheDocument();
    expect(screen.getByText('에이전트 지침: 낮은 신뢰도 노드는 근거 먼저 제시 (R-SEA-4)')).toBeInTheDocument();
  });

  it('전체 목 요소 개수 — 원문 5 + 루브릭 5 + 체크 3 + 주석 2 = 15개', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(15);
  });
});

describe('지시 229 — 판정 단추 조건', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  function stubByUrl(routes: Record<string, { status: number; body: unknown }>) {
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      for (const [path, res] of Object.entries(routes)) {
        if (url.includes(path) && (path.includes('/context') || path.includes('/approve') || url.split('?')[0].endsWith(path))) return new Response(JSON.stringify(res.body), { status: res.status, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ detail: 'stub' }), { status: 500 });
    });
    global.fetch = fn;
    return fn;
  }
  function nodeBody(tag: string) {
    return { gid: GID, label: '노드', type: 'Concept', bucketId: 'bkt-1', confidenceTag: tag, confidence: 0.75, source: 'x', excerpt: '', createdAt: null };
  }
  it('INFERRED면 두 단추가 보인다', async () => {
    stubByUrl({
      [`/nodes/${ENCODED_GID}`]: { status: 200, body: nodeBody('INFERRED') },
      [`/nodes/${ENCODED_GID}/context`]: { status: 200, body: CONTEXT },
    });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '승인' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '거부' })).toBeInTheDocument();
    expect(screen.getByText('검수 대상 노드')).toBeInTheDocument();
  });
  it('EXTRACTED면 두 단추가 없고 안내가 보인다', async () => {
    stubByUrl({
      [`/nodes/${ENCODED_GID}`]: { status: 200, body: nodeBody('EXTRACTED') },
      [`/nodes/${ENCODED_GID}/context`]: { status: 200, body: CONTEXT },
    });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('검수 대상이 아닙니다 (EXTRACTED)')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: '승인' })).toBeNull();
    expect(screen.queryByRole('button', { name: '거부' })).toBeNull();
    expect(screen.getByText('노드')).toBeInTheDocument();
  });
  it('노드 읽기 실패면 단추와 맥락이 보인다', async () => {
    stubByUrl({
      [`/nodes/${ENCODED_GID}`]: { status: 500, body: { detail: '실패' } },
      [`/nodes/${ENCODED_GID}/context`]: { status: 200, body: CONTEXT },
    });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '승인' })).toBeInTheDocument());
    expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument();
  });
  it('판정이 404면 검수 큐에 없는 노드 문구가 보인다', async () => {
    stubByUrl({
      [`/nodes/${ENCODED_GID}`]: { status: 200, body: nodeBody('INFERRED') },
      [`/nodes/${ENCODED_GID}/context`]: { status: 200, body: CONTEXT },
      [`/review/items/${GID}/approve`]: { status: 404, body: { type: 'about:blank', title: 'node-not-found', status: 404, detail: '검수 큐에 없습니다' } },
    });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '승인' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '승인' }));
    await waitFor(() => expect(screen.getByText('검수 큐에 없는 노드입니다.')).toBeInTheDocument());
  });
});
