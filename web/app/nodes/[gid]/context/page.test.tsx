/**
 * 노드 맥락 뷰 화면 테스트 (지시 35 화면 22).
 * 지시 35 요구: 맥락(원문 발췌 등 목업 요소) 표시 / 빈 맥락 / 검수 행 → 22 진입.
 * fetch 는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import NodeContextPage from './page';
import ReviewQueuePage from '../../../review/page';
import { SCREEN22_MOCK_RELATED_NODES } from '@/src/lib/mock/screen-22';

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

  it('체크 상자 3개가 목업 모양(체크 2·빈 1)이고 준비 중 비활성이다 (지시 424)', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    const boxes = Array.from(document.querySelectorAll('button[data-mock="true"]'));
    // 체크 상자만 목 자료 단추다 — «검수 큐로»·«노드 상세로» 등 기존 단추와 구분.
    expect(boxes).toHaveLength(3);
    expect(boxes[0].getAttribute('type')).toBe('button');
    // 지시 424: 비활성 + title «준비 중인 기능입니다».
    for (const box of boxes) {
      expect(box).toHaveAttribute('disabled');
      expect(box).toHaveAttribute('aria-disabled', 'true');
      expect(box).toHaveAttribute('title', '준비 중인 기능입니다');
    }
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

  it('전체 목 요소 개수 — 원문 5 + 루브릭 5 + 체크 3 + 주석 2 + 점수 줄 1 + 신뢰도 알약 1 + 눈금 묶음 1 = 18개', async () => {
    // 지시 340 항목 4: 머리 상자의 점수 줄(data-mock)과 신뢰도 알약(태그를 못
    // 읽으면 목업 예시 «AMBIGUOUS», data-mock)이 추가돼 15 → 17이 됐다.
    // 지시 349 화면 22 항목 3: 눈금 설명 두 줄을 감싼 묶음 div(data-mock)가
    // 하나 더 돼 17 → 18이 됐다. 지시 403 의 «예시» 표시는 data-mock-note 라
    // 셀렉터가 달라 개수에 포함되지 않는다.
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(18);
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
    // 지시 340 항목 4: 머리 상자의 «검수 대상 노드» 라벨은 «노드: {gid}» 한 줄로
    // 바뀌었다 (목업 첫 줄 «엣지: …» 자리 — 검수 큐 항목 컨텍스트가 없어 노드 기준).
    expect(screen.getByText(`노드: ${GID}`)).toBeInTheDocument();
  });
  it('EXTRACTED면 검수 단추가 없고 «검수 대기 항목이 아닙니다» 안내가 보인다 (지시 403 (다))', async () => {
    stubByUrl({
      [`/nodes/${ENCODED_GID}`]: { status: 200, body: nodeBody('EXTRACTED') },
      [`/nodes/${ENCODED_GID}/context`]: { status: 200, body: CONTEXT },
    });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('검수 대기 항목이 아닙니다')).toBeInTheDocument());
    // 지시 403 (다): 예전 «검수 대상이 아닙니다 (EXTRACTED)» 문구는 없다.
    expect(screen.queryByText('검수 대상이 아닙니다 (EXTRACTED)')).toBeNull();
    // 검수 판정 API 를 쓰는 단추는 없다 (지시 229 규칙 유지).
    // 지시 403 (다): 단추 자리에는 비활성 목업 단추 2개가 있다 — 눌러도
    // 요청이 없다 (아래 지시 403 절에서 검증).
    // 지시 340 항목 4: «노드» 단독 라벨은 «노드: {gid}» 한 줄로 바뀌었다.
    expect(screen.getByText(`노드: ${GID}`)).toBeInTheDocument();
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

// 지시 340 — 화면 22 보정: 붉은 머리 상자 + 두 카드 좌우 배치 + 인용 상자.
describe('지시 340 — 화면 22 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('머리 상자는 붉은 바탕이고 «노드: {gid}»·신뢰도 알약·점수 줄이 있다 (항목 3·4)', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    // 붉은 머리 상자 — 알약에서 올라가며 배경이 붉은 조상을 찾는다.
    // (인라인 스타일은 렌더에서 rgb 로 변환된다.)
    let el: HTMLElement | null = screen.getByTestId('confidence-pill');
    let header: HTMLElement | null = null;
    while (el && !header) {
      if ((el.getAttribute('style') ?? '').includes('background: rgb(254, 242, 242)')) header = el;
      el = el.parentElement;
    }
    expect(header).toBeTruthy();
    // 첫 줄 «노드: {gid}» (15px 700) — 노드 기준 표시 유지 (지시 35).
    expect(screen.getByText(`노드: ${GID}`)).toBeInTheDocument();
    // 신뢰도 알약 — 태그를 못 읽으면 목업 예시 «AMBIGUOUS» (data-mock).
    const pill = screen.getByTestId('confidence-pill');
    expect(pill).toHaveTextContent('AMBIGUOUS');
    expect(pill.getAttribute('data-mock')).toBe('true');
    // 점수 줄 — 목업 글자 그대로 (data-mock).
    expect(screen.getByText('score 0.55 (추정) · 출처: 시맨틱 추출 · 지식 버킷')).toBeInTheDocument();
  });

  it('두 카드(원문 맥락·추정 근거)가 좌우로 나란히 배치된다 (항목 1·2)', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    const left = screen.getByText('원문 맥락 (출처 문서)').closest('div[class]') as HTMLElement;
    const right = screen.getByText('추정 근거 (왜 INFERRED인가)').closest('div[class]') as HTMLElement;
    // 같은 행(형제)에 있다 — 세로 쌓기가 아니라 좌우 배치.
    expect(left.parentElement).toBe(right.parentElement);
    // 흰 바탕 — 카드 각각에 배경이 지정돼 있다.
    expect(left.getAttribute('style')).toContain('background: rgb(255, 255, 255)');
    expect(right.getAttribute('style')).toContain('background: rgb(255, 255, 255)');
    // 목업 치수 — 왼쪽 560, 오른쪽 408.
    expect(left.getAttribute('style')).toContain('width: 560px');
    expect(right.getAttribute('style')).toContain('width: 408px');
  });

  it('원문을 읽지 못하면 목업 인용 상자(«파사드»·«재정렬» 파랑 굵게)가 보인다 (항목 6)', async () => {
    stubFetch({ ...CONTEXT, contextAvailable: false, reason: '원본에서 발췌 위치를 찾지 못함', before: '', after: '' });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    expect(screen.getByText('원본에서 발췌 위치를 찾지 못함')).toBeInTheDocument();
    // 인용 상자 — 배경이 회색(#f9fafb → 렌더에서 rgb)인 목 자료 div.
    const quote = document.querySelector('div[data-mock="true"][style*="rgb(249, 250, 251)"]') as HTMLElement;
    expect(quote).toBeTruthy();
    expect(screen.getByText('파사드')).toBeInTheDocument();
    expect(screen.getByText('재정렬')).toBeInTheDocument();
  });

  it('«검수 체크리스트»·«판정 결과»는 11px 700 회색, 승인 줄 초록·거부 줄 붉은색 (항목 9)', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    const checklist = screen.getByText('검수 체크리스트');
    expect(checklist.getAttribute('style')).toContain('font-size: 11px');
    expect(checklist.getAttribute('style')).toContain('font-weight: 700');
    expect(checklist.getAttribute('style')).toContain('color: rgb(107, 114, 128)');
    const approve = screen.getByText('승인 → EXTRACTED로 승격, 기본 그래프 포함 (F6)');
    expect(approve.getAttribute('style')).toContain('color: rgb(4, 120, 87)');
    const reject = screen.getByText('거부 → 큐 제외, 원본 데이터는 보존 (F6)');
    expect(reject.getAttribute('style')).toContain('color: rgb(185, 28, 28)');
  });
});

// 지시 349 — 화면 22 보정: 머리 상자 폭, EXTRACTED일 때 목업 «승인» «거부»
// 자리, 눈금 설명 두 줄 간격.
describe('지시 349 — 화면 22 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('최상위 폭 maxWidth 1020px (항목 1)', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    // 최상위 Stack — 페이지 자체의 폭 제한.
    const top = document.querySelector('.astryx-stack[style*="max-width: 1020px"]');
    expect(top).not.toBeNull();
    // 예전 값 1004px 은 없다.
    expect(document.querySelector('.astryx-stack[style*="max-width: 1004px"]')).toBeNull();
  });

  it('EXTRACTED여도 목업 «승인» «거부» 자리이고 비활성 단추다 — 눌러도 요청이 없다 (지시 403 (다))', async () => {
    stubByUrl349({ tag: 'EXTRACTED' });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('검수 대기 항목이 아닙니다')).toBeInTheDocument());
    // 지시 403 (다): 지시 349·352의 목 조작부(aria-hidden 무동작 단추) 대신
    // 비활성 실제 단추 2개를 둔다 (목업 모양 유지 — 지시문 «검수 대기 항목이
    // 아닙니다» + 비활성). 눌러도 아무 일 하지 않는다.
    // 검수 큐가 아닌 항목의 단추 자리 — 머리 카드(배경 #fef2f2) 안의 단추.
    let header: HTMLElement | null = null;
    let el: HTMLElement | null = screen.getByText('검수 대기 항목이 아닙니다');
    while (el && !header) {
      if ((el.getAttribute('style') ?? '').includes('background: rgb(254, 242, 242)')) header = el;
      el = el.parentElement;
    }
    expect(header).not.toBeNull();
    const buttons = Array.from(header!.querySelectorAll('button'));
    expect(buttons).toHaveLength(2);
    expect((buttons[0] as HTMLButtonElement).textContent).toBe('승인');
    expect((buttons[1] as HTMLButtonElement).textContent).toBe('거부');
    expect(buttons[0]).toHaveAttribute('aria-disabled', 'true');
    expect(buttons[1]).toHaveAttribute('aria-disabled', 'true');
    // 누르면 아무 일도 하지 않는다 (요청·화면 이동 없음).
    const before = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.length;
    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[1]);
    expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before);
    expect(pushMock).not.toHaveBeenCalled();
    // 지시 349의 목 조작부 묶음(data-mock, aria-hidden)은 이제 없다.
    expect(document.querySelector('[data-mock="true"][aria-hidden="true"]')).toBeNull();
  });

  it('INFERRED이면 기존 판정 단추(검수 큐 API)가 그대로다 (항목 2)', async () => {
    stubByUrl349({ tag: 'INFERRED' });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '승인' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '거부' })).toBeInTheDocument();
    // 목업 자리용 묶음(aria-hidden)은 INFERRED에 없다.
    expect(document.querySelector('[data-mock="true"][aria-hidden="true"]')).toBeNull();
  });

  it('눈금 설명 두 줄 — 묶음 안, 줄간격 16px (항목 3)', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    const first = screen.getByText('0.95 명시적 참조 → 0.85 강한 근거 → 0.75 합리적');
    const second = screen.getByText('→ 0.65 이름 유사만 → 0.55 추측');
    expect(first).toHaveStyle({ lineHeight: '16px' });
    expect(second).toHaveStyle({ lineHeight: '16px' });
    // 두 줄이 한 묶음 div(data-mock) 안에 있다.
    const box = first.parentElement;
    expect(box).toBe(second.parentElement);
    expect(box!.getAttribute('data-mock')).toBe('true');
    expect(box!.getAttribute('style')).toContain('flex-direction: column');
  });
});

// 지시 349 시험용 — 노드 태그를 정하는 스텁 (지시 229 절의 helper와 같은 꼴).
function stubByUrl349(opts: { tag: string }) {
  const body = { gid: GID, label: '노드', type: 'Concept', bucketId: 'bkt-1', confidenceTag: opts.tag, confidence: 0.75, source: 'x', excerpt: '', createdAt: null };
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/context')) return new Response(JSON.stringify(CONTEXT), { status: 200, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  global.fetch = fn;
  return fn;
}

// 지시 352 — 화면 22 보정: «승인» «거부» 불투명, 머리 상자 오른쪽 여백 8px.
describe('지시 352 — 화면 22 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('«승인» «거부» 묶음은 비활성 단추다 — 반투명(opacity 0.5)이 없다 (지시 403 (다))', async () => {
    stubByUrl349({ tag: 'EXTRACTED' });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('검수 대기 항목이 아닙니다')).toBeInTheDocument());
    // 지시 403 (다): 지시 352의 목 조작부 묶음(data-mock, aria-hidden) 대신
    // 비활성 실제 단추 2개다 — 반투명 모양은 없다.
    const group = document.querySelector('[data-mock="true"][aria-hidden="true"]');
    expect(group).toBeNull();
    const approve = screen.getByRole('button', { name: '승인' });
    const reject = screen.getByRole('button', { name: '거부' });
    // 지시 403 (다): 검수 큐가 아닌 항목의 단추는 비활성이다 — 지시 349·352의
    // 무동작 목 조작부 대신 실제 단추에 비활성(aria-disabled)을 준다.
    expect(approve).toHaveAttribute('aria-disabled', 'true');
    expect(reject).toHaveAttribute('aria-disabled', 'true');
    expect(approve.parentElement).not.toHaveStyle({ opacity: '0.5' });
  });

  it('머리 상자 패딩 «12px 8px 12px 24px» — 단추 오른쪽 끝 x=1232 (항목 1)', async () => {
    stubByUrl349({ tag: 'EXTRACTED' });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('검수 대기 항목이 아닙니다')).toBeInTheDocument());
    // 붉은 머리 상자(배경 #fef2f2)의 패딩.
    let box: HTMLElement | null = screen.getByText(/노드: /).parentElement;
    let found = '';
    while (box) {
      const s = box.getAttribute('style') ?? '';
      if (s.includes('background: rgb(254, 242, 242)')) { found = s; break; }
      box = box.parentElement;
    }
    expect(found).toContain('padding: 12px 8px 12px 24px');
  });
});

// 지시 356 — 화면 22 보정: «추정 근거» 아래 절반 간격 (체크 줄 28, 가로줄
// 12/8, 승인·거부 20, 주석 위 8).
describe('지시 356 — 화면 22 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('둘째·셋째 체크 줄에 위 여백 3px — 줄 간격 28 (항목 1)', async () => {
    stubByUrl349({ tag: 'EXTRACTED' });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('검수 대기 항목이 아닙니다')).toBeInTheDocument());
    // 체크 줄 — 글자(Text span)의 형제 요소인 묶음 span.
    const row2 = screen.getByText('관계 방향이 맞는가? (A→B vs B→A)').parentElement as HTMLElement;
    const row3 = screen.getByText('관계 타입이 적절한가? (REFERENCES 외)').parentElement as HTMLElement;
    expect(row2.tagName).toBe('SPAN');
    expect(row3.tagName).toBe('SPAN');
    expect(row2).toHaveStyle({ marginTop: '3px' });
    expect(row3).toHaveStyle({ marginTop: '3px' });
    // 첫째 줄 («두 개념이…») 은 그대로 — 위 여백 없음.
    const row1 = screen.getByText('두 개념이 실제로 관련 있는가?').parentElement as HTMLElement;
    expect(row1).not.toHaveStyle({ marginTop: '3px' });
  });

  it('가로줄 위 12 아래 8, 거부 줄 위 -6, 첫 주석 위 8 (항목 1)', async () => {
    stubByUrl349({ tag: 'EXTRACTED' });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('판정 결과')).toBeInTheDocument());
    // 체크리스트와 판정 결과 사이 가로줄.
    const rule = screen.getByText('판정 결과').previousElementSibling as HTMLElement;
    expect(rule).toHaveStyle({ borderTop: '1px solid rgb(229, 231, 235)', margin: '12px 0 8px' });
    // 거부 줄 — 위 여백 -6px (승인·거부 간격 20).
    const deny = screen.getByText('거부 → 큐 제외, 원본 데이터는 보존 (F6)');
    expect(deny).toHaveStyle({ marginTop: '-6px' });
    // 승인 줄은 그대로.
    expect(screen.getByText('승인 → EXTRACTED로 승격, 기본 그래프 포함 (F6)')).not.toHaveStyle({ marginTop: '-6px' });
    // 첫 주석 — 위 여백 8px. 지시 403: 주석 첫 줄 뒤 «예시» 표시를 붙여
    // 묶음(span)이 생겼으므로 묶음에 위 여백이 있다.
    const note = screen.getByText('일괄 승인 시 체크리스트 생략 — 신중 사용 권장');
    expect(note.parentElement).toHaveStyle({ marginTop: '8px' });
  });
});

// 지시 370 — 화면 22 보정: 안내 글을 출처 줄 옆으로, 인용 상자 높이 88·줄 간격 20,
// «관련 원문 노드» 머리글 위 여백 14px.
describe('지시 370 — 화면 22 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('«원문 맥락을 사용할 수 없습니다» 안내는 출처 글자와 같은 줄이다 (항목 1)', async () => {
    stubFetch({ ...CONTEXT, contextAvailable: false, reason: '', before: '', after: '' });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    const notice = screen.getByText('원문 맥락을 사용할 수 없습니다.');
    // 출처 글자와 같은 가로 묶음 — 세로 흐름(카드 컨테이너)의 직계 아님이 아니다.
    const source = screen.getByText(CONTEXT.source);
    const row = source.parentElement as HTMLElement;
    expect(row).toContainElement(notice);
    expect(row).toHaveStyle({ 'flex-direction': 'row' });
  });

  it('인용 상자 — 패딩 «15px 16px», 묶음 간격 2px, 줄간격 18px (항목 1)', async () => {
    stubFetch({ ...CONTEXT, contextAvailable: false, reason: '', before: '', after: '' });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    const box = document.querySelector('div[data-mock="true"][style*="background: rgb(249, 250, 251)"]') as HTMLElement;
    expect(box).not.toBeNull();
    expect(box).toHaveStyle({ padding: '15px 16px', gap: '2px', 'min-height': '88px', width: '512px' });
    const line = box.firstElementChild as HTMLElement;
    expect(line).toHaveStyle({ 'line-height': '18px', 'font-size': '12px' });
  });

  it('«관련 원문 노드» 머리글 위 여백 14px (항목 1)', async () => {
    stubFetch({ ...CONTEXT, contextAvailable: false, reason: '', before: '', after: '' });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    const heading = screen.getByText(SCREEN22_MOCK_RELATED_NODES.heading);
    // 지시 403: 머리글 뒤에 «예시» 표시를 붙여 묶음(span)이 생겼다 —
    // 묶음에 위 여백 14px 이 있다.
    expect(heading.parentElement).toHaveStyle({ marginTop: '14px' });
    expect(heading).toHaveStyle({ 'font-weight': 700 });
  });
});

// 지시 375 — 화면 22 보정: 추정 관계 묶음 위 여백 10px(인용 상자 아랫변과
// 첫 줄 사이를 목업 19px 로), 머리 카드 묶음 간격 4→6px(알약 줄을 목업 위치로).
describe('지시 375 — 화면 22 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('추정 관계 묶음에 위 여백 10px (항목 1)', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    const line = screen.getByText('추정 관계가 발견된 문장 — 두 개념(파사드, 스토어 분할 규칙)이');
    // 지시 403: 줄 뒤에 «예시» 표시를 붙여 묶음(span)이 생겼다 — 묶음의
    // 형제가 묶음 div(data-mock)다.
    const group = line.parentElement?.parentElement as HTMLElement;
    expect(group).toHaveStyle({ marginTop: '10px' });
  });

  it('머리 카드 묶음 간격 6px (항목 2)', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    // 머리 카드 제목 «노드: …» 의 직계 조상 Stack — 간격 6px (지시 375 전 4px).
    const heading = screen.getByText(/노드:/);
    const group = heading.parentElement as HTMLElement;
    expect(group).toHaveStyle({ gap: '6px' });
  });
});

// 지시 403 — 화면 22 보정: 고정 예시에 «예시» 표시 (가), 판정 성공·실패 갱신
// (나), 검수 큐가 아닌 항목 문구·비활성 단추 (다).
describe('지시 403 — 화면 22 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('점수 줄·추정 관계·«관련 원문 노드»·«원문 클릭» 안내·루브릭·주석 첫 줄에 «예시» 표시가 붙는다 (가)', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    const notes = document.querySelectorAll('[data-mock-note="true"]');
    // 점수 줄 뒤 1 + 추정 관계 마지막 줄 뒤 1 + «관련 원문 노드» 뒤 1 +
    // «원문 클릭…» 안내 뒤 1 + 루브릭 제목 뒤 1 + 주석 첫 줄 뒤 1 = 6개
    // (원문 사용 불가 분기는 컨텍스트가 있어 해당 없음).
    // 지시 424: «검수 체크리스트» 제목 뒤 1개가 추가돼 7개.
    expect(notes).toHaveLength(7);
    // 모든 «예시» 알약이 같은 규격이다.
    for (const note of Array.from(notes)) {
      expect(note).toHaveTextContent('예시');
      expect(note).toHaveAttribute('title', '실제 값이 아닌 예시입니다');
      expect(note).toHaveAttribute('aria-label', '실제 값이 아닌 예시입니다');
    }
  });

  it('원문 사용 불가 분기의 인용 상자 안내 옆에도 «예시» 표시가 붙는다 (가)', async () => {
    stubFetch({ ...CONTEXT, contextAvailable: false, reason: '원본에서 발췌 위치를 찾지 못함', before: '', after: '' });
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    const notice = screen.getByText('원본에서 발췌 위치를 찾지 못함');
    // 안내 글과 «예시» 표시가 같은 가로 묶음 안에 있다.
    const row = notice.parentElement as HTMLElement;
    const notes = row.querySelectorAll('[data-mock-note="true"]');
    expect(notes).toHaveLength(1);
    expect(row).toHaveStyle({ 'flex-direction': 'row' });
  });

  it('승인 성공 시 판정 결과가 단추 줄 아래에 뜨고 단추가 비활성이 된다 (나)', async () => {
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/approve')) {
        return new Response(JSON.stringify({ gid: GID, confidenceTag: 'EXTRACTED', confidence: 0.75 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/context')) return new Response(JSON.stringify(CONTEXT), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ gid: GID, label: '노드', type: 'Concept', bucketId: 'bkt-1', confidenceTag: 'INFERRED', confidence: 0.75, source: 'x', excerpt: '', createdAt: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    global.fetch = fn;
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '승인' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '승인' }));
    await waitFor(() => expect(screen.getByText('승인했습니다. EXTRACTED로 승격되어 기본 그래프에 포함됩니다 (F6).')).toBeInTheDocument());
    // 판정 결과는 머리 카드 아래 전체 폭 줄에 있다 — 머리 카드 안이 아니다.
    const msg = screen.getByText('승인했습니다. EXTRACTED로 승격되어 기본 그래프에 포함됩니다 (F6).');
    const approve = screen.getByRole('button', { name: '승인' });
    // 머리 카드(배경 #fef2f2)는 판정 결과 문구의 조상이 아니다.
    let header: HTMLElement | null = null;
    let el: HTMLElement | null = msg;
    while (el && !header) {
      if ((el.getAttribute('style') ?? '').includes('background: rgb(254, 242, 242)')) header = el;
      el = el.parentElement;
    }
    expect(header).toBeNull();
    expect(msg).toHaveStyle({ 'font-size': '12px', width: '988px' });
    // 단추 비활성 — 지시 349·352의 목 조작부와 달리 실제 단추에 비활성
    // (Astryx Button 은 네이티브 disabled 대신 aria-disabled 를 쓴다).
    expect(approve).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: '거부' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('지시 475: 승인 성공 뒤 신뢰도 알약이 EXTRACTED 로 바뀐다', async () => {
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/approve')) {
        return new Response(JSON.stringify({ gid: GID, confidenceTag: 'EXTRACTED', confidence: 0.75 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/context')) return new Response(JSON.stringify(CONTEXT), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ gid: GID, label: '노드', type: 'Concept', bucketId: 'bkt-1', confidenceTag: 'INFERRED', confidence: 0.75, source: 'x', excerpt: '', createdAt: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    global.fetch = fn;
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '승인' })).toBeInTheDocument());
    expect(screen.getByTestId('confidence-pill')).toHaveTextContent('INFERRED');
    fireEvent.click(screen.getByRole('button', { name: '승인' }));
    await waitFor(() => expect(screen.getByTestId('confidence-pill')).toHaveTextContent('EXTRACTED'));
    expect(screen.getByText('승인했습니다. EXTRACTED로 승격되어 기본 그래프에 포함됩니다 (F6).')).toBeInTheDocument();
  });

  it('거부 성공 시 «거부했습니다…» 결과가 뜨고 단추가 비활성이 된다 (나)', async () => {
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/reject')) return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('/context')) return new Response(JSON.stringify(CONTEXT), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ gid: GID, label: '노드', type: 'Concept', bucketId: 'bkt-1', confidenceTag: 'INFERRED', confidence: 0.75, source: 'x', excerpt: '', createdAt: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    global.fetch = fn;
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '거부' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '거부' }));
    await waitFor(() => expect(screen.getByText('거부했습니다. 큐에서 제외되며 원본 데이터는 보존됩니다 (F6).')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '승인' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: '거부' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('판정 실패 시 오류 문구가 단추 줄 아래에 뜨고 단추는 활성 그대로다 (나)', async () => {
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/approve')) return new Response(JSON.stringify({ detail: '서버 오류' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('/context')) return new Response(JSON.stringify(CONTEXT), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ gid: GID, label: '노드', type: 'Concept', bucketId: 'bkt-1', confidenceTag: 'INFERRED', confidence: 0.75, source: 'x', excerpt: '', createdAt: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    global.fetch = fn;
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '승인' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '승인' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByRole('alert')).toHaveTextContent('판정에 실패했습니다.');
    // 단추는 다시 누를 수 있다 (실패 — 비활성 아님). 오류 문구(단추 줄 아래)와
    // 단추 상태 갱신은 별 렌더일 수 있어 실제 조건을 기다린다 (지시 391 주석과
    // 같은 이유 — 한 번만 읽으면 갈릴 수 있다).
    await waitFor(() => expect(screen.getByRole('button', { name: '승인' })).not.toHaveAttribute('aria-disabled', 'true'));
  });

  it('판정이 409면 «이미 판정된 항목입니다» + 단추 비활성 (나)', async () => {
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/approve')) return new Response(JSON.stringify({ type: 'about:blank', title: 'conflict', status: 409, detail: '이미 판정' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('/context')) return new Response(JSON.stringify(CONTEXT), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ gid: GID, label: '노드', type: 'Concept', bucketId: 'bkt-1', confidenceTag: 'INFERRED', confidence: 0.75, source: 'x', excerpt: '', createdAt: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    global.fetch = fn;
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '승인' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '승인' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByRole('alert')).toHaveTextContent('이미 판정된 항목입니다.');
    expect(screen.getByRole('button', { name: '승인' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: '거부' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('판정 404 문구 «검수 큐에 없는 노드입니다.»는 유지되고 단추는 활성 그대로다', async () => {
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/approve')) return new Response(JSON.stringify({ type: 'about:blank', title: 'node-not-found', status: 404, detail: '검수 큐에 없습니다' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('/context')) return new Response(JSON.stringify(CONTEXT), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ gid: GID, label: '노드', type: 'Concept', bucketId: 'bkt-1', confidenceTag: 'INFERRED', confidence: 0.75, source: 'x', excerpt: '', createdAt: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    global.fetch = fn;
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '승인' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '승인' }));
    await waitFor(() => expect(screen.getByText('검수 큐에 없는 노드입니다.')).toBeInTheDocument());
    // 404는 재시도 가능 — 단추 비활성 아님. 문구와 단추 갱신은 별 렌더일 수
    // 있어 실제 조건을 기다린다.
    await waitFor(() => expect(screen.getByRole('button', { name: '승인' })).not.toHaveAttribute('aria-disabled', 'true'));
  });
});

// 지시 424 — 사용성 보정 P4: 화면 22 반응 없는 단추·목 묶음 «예시» 표시.
describe('지시 424 — 사용성 보정 (화면 22)', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('«검수 체크리스트» 제목 줄에 «예시» 표시가 붙는다 (체크 상태가 목업 고정값)', async () => {
    stubFetch(CONTEXT);
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());
    const header = screen.getByText('검수 체크리스트').parentElement as HTMLElement;
    expect(header.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });
});

// 지시 438 — 화면 22: 승인·거부 성공 뒤 셸 갱신.
describe('지시 438 — 화면 22 판정 성공 뒤 셸 갱신', () => {
  it('승인 성공 뒤 knowledge:shell-refresh 이벤트가 나간다', async () => {
    const refreshListener = vi.fn();
    window.addEventListener('knowledge:shell-refresh', refreshListener);
    let resolveApprove: () => void;
    const gate = new Promise<void>((res) => { resolveApprove = res; });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/approve')) {
        await gate;
        return new Response(JSON.stringify({ gid: GID, confidenceTag: 'EXTRACTED', confidence: 0.9 }), { status: 200 });
      }
      return new Response(JSON.stringify(CONTEXT), { status: 200 });
    }));
    render(<NodeContextPage />);
    await waitFor(() => expect(screen.getByText('원문 맥락 (출처 문서)')).toBeInTheDocument());

    const approveBtn = screen.getByRole('button', { name: '승인' });
    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(approveBtn).toHaveAttribute('aria-disabled', 'true');
    });
    resolveApprove!();
    await waitFor(() => expect(refreshListener).toHaveBeenCalledTimes(1));
    window.removeEventListener('knowledge:shell-refresh', refreshListener);
  });
});
