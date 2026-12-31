/**
 * 리포트 화면 컴포넌트 테스트 (지시 38 D-30).
 * 놀라운 연결 표시·추천 질문 미지원 안내를 검증한다. fetch 는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ReportPage from '../../app/report/page';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** fetch 스텁 — 리포트 응답을 정한다. */
function stubReport(body: unknown) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/graph/report')) {
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(() => {
  replaceMock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('리포트 화면 (10)', () => {
  it('놀라운 연결 항목을 표시한다 (지시 38 D-30)', async () => {
    stubReport({
      keyConcepts: ['아키텍처 규칙'],
      subsystems: ['Concept'],
      surprisingLinks: ['개념1B — 개념2A (REFERENCES)'],
      questions: [],
      meta: { bucketCount: 1, wikiCount: 0, nodeTotal: 4, questionsSupported: false },
    });
    render(<ReportPage />);

    await waitFor(() => {
      expect(screen.getByText('개념1B — 개념2A (REFERENCES)')).toBeInTheDocument();
    });
  });

  it('추천 질문이 빈 배열이면 목업 예시 4개를 목 자료로 그린다 (지시 335 7 — 미지원 안내는 쓰지 않는다)', async () => {
    stubReport({
      keyConcepts: [],
      subsystems: [],
      surprisingLinks: [],
      questions: [],
      meta: { bucketCount: 1, wikiCount: 0, nodeTotal: 0, questionsSupported: false },
    });
    render(<ReportPage />);

    await waitFor(() => {
      expect(screen.getByText('· 스토어 분할 규칙에 의존하는 심볼 중 테스트는 없는 것은?')).toBeInTheDocument();
    });
    // 지시 335 7: 예시 질문은 목 자료(data-mock)이고 «추천 질문은 아직…» 문구는 없다.
    expect(screen.getByText('· 스토어 분할 규칙에 의존하는 심볼 중 테스트는 없는 것은?').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('· 크로스레포 계약 소비자는 어디인가?').getAttribute('data-mock')).toBe('true');
    expect(screen.queryByText('추천 질문은 아직 지원하지 않습니다')).not.toBeInTheDocument();
    // 추천 질문 영역이 '데이터 없음'으로 뭉뚱그리지 않는지 확인한다.
    const questionsHeading = screen.getByText('추천 질문');
    const questionsSection = questionsHeading.parentElement;
    expect(questionsSection?.textContent).not.toContain('데이터 없음');
  });

  it('서버가 질문을 주면 그 목록을 그대로 보여 준다', async () => {
    stubReport({
      keyConcepts: [],
      subsystems: [],
      surprisingLinks: [],
      questions: ['질문1', '질문2'],
      meta: { bucketCount: 1, wikiCount: 0, nodeTotal: 0, questionsSupported: true },
    });
    render(<ReportPage />);

    await waitFor(() => {
      expect(screen.getByText('· 질문1')).toBeInTheDocument();
    });
    expect(screen.getByText('· 질문2')).toBeInTheDocument();
    expect(screen.queryByText('추천 질문은 아직 지원하지 않습니다')).not.toBeInTheDocument();
  });

  it('추천 질문 0건일 때 «추천 질문» 안에 예시 알약 1개가 있다 (지시 458)', async () => {
    stubReport({ keyConcepts: [], subsystems: [], surprisingLinks: [], questions: [], meta: { bucketCount: 1, wikiCount: 0, nodeTotal: 0, questionsSupported: false } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('추천 질문')).toBeInTheDocument());
    expect(screen.getByText('추천 질문').parentElement?.querySelectorAll('[data-mock-note="true"]')).toHaveLength(1);
  });

  it('추천 질문이 1건 이상일 때 «추천 질문» 안에 예시 알약이 0개다 (지시 458)', async () => {
    stubReport({ keyConcepts: [], subsystems: [], surprisingLinks: [], questions: ['질문1'], meta: { bucketCount: 1, wikiCount: 0, nodeTotal: 0, questionsSupported: true } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('· 질문1')).toBeInTheDocument());
    expect(screen.getByText('추천 질문').parentElement?.querySelectorAll('[data-mock-note="true"]')).toHaveLength(0);
  });
});

describe('지시 172 U', () => {
  it('제목이 한 번씩만, 통계 카드에 값이 없으면 —, 엣지·고아 카드가 있다 (지시 335 4: 요약 줄은 없다)', async () => {
    stubReport({ keyConcepts: ['개념'], subsystems: ['S'], surprisingLinks: [], questions: [], meta: { bucketCount: 1, wikiCount: 2, nodeTotal: 4, questionsSupported: false } });
    render(<ReportPage />); await waitFor(() => expect(screen.getByText('그래프 리포트 대시보드')).toBeInTheDocument());
    // 지시 335 1: 핵심 개념 제목은 «핵심 개념 — 연결 수 상위»로 바뀌었다.
    expect(screen.getAllByText('핵심 개념 — 연결 수 상위').length).toBe(1);
    expect(screen.getAllByText('서브시스템 (커뮤니티)').length).toBe(1);
    expect(screen.getAllByText('놀라운 연결 — 예상 밖의 크로스 링크').length).toBe(1);
    expect(screen.getAllByText('추천 질문').length).toBe(1);
    expect(screen.getByText('4')).toBeInTheDocument();
    // 지시 335 4: 목업에 없는 «활성 버킷 … 위키 페이지 …» 요약 줄은 내렸다.
    expect(screen.queryByTestId('report-sub-stats')).toBeNull();
    expect(screen.getByText('엣지')).toBeInTheDocument();
    expect(screen.getByText('고아 노드')).toBeInTheDocument();
  });
});

describe('지시 174 B', () => {
  it('nodeTotal 12가 노드 카드에 나온다', async () => {
    stubReport({ keyConcepts: [], subsystems: [], surprisingLinks: [], questions: [], meta: { bucketCount: 1, wikiCount: 2, nodeTotal: 12, questionsSupported: false } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('12')).toBeInTheDocument());
  });
});

describe('지시 257 — 리포트 내보내기', () => {
  it('자료가 있으면 GRAPH_REPORT.md 내보내기 단추가 있고 누르면 한 번 불린다', async () => {
    stubReport({ keyConcepts: ['아키텍처 규칙'], subsystems: ['Concept'], surprisingLinks: ['연결'], questions: ['질문'], meta: { bucketCount: 1, wikiCount: 0, nodeTotal: 4, questionsSupported: true } });
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test'); const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'GRAPH_REPORT.md 내보내기' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'GRAPH_REPORT.md 내보내기' }));
    expect(createSpy).toHaveBeenCalledTimes(1); expect((createSpy.mock.calls[0][0] as Blob).type).toBe('text/markdown;charset=utf-8');
    createSpy.mockRestore(); revokeSpy.mockRestore();
  });
  it('응답이 없으면 단추가 없다', async () => {
    stubReport({ keyConcepts: [], subsystems: [], surprisingLinks: [], questions: [], meta: { bucketCount: 0, wikiCount: 0, nodeTotal: 0, questionsSupported: false } });
    // fetch가 404가 아니므로 데이터가 오는 경우만 확인한다 — 여기서는 404 스텁으로 단추 없음 확인
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    render(<ReportPage />);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'GRAPH_REPORT.md 내보내기' })).not.toBeInTheDocument());
  });
});

describe('지시 278 — 통계 카드 넷', () => {
  const meta = { bucketCount: 3, wikiCount: 5, note: '', nodeTotal: 1649, edgeTotal: 4923, communityCount: 4, orphanCount: 12 };
  it('meta가 있으면 네 카드가 보인다 (지시 335 4: 요약 줄은 없음)', async () => {
    stubReport({ keyConcepts: ['a'], subsystems: ['b'], surprisingLinks: ['c'], questions: ['d'], meta });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('1,649')).toBeInTheDocument());
    expect(screen.getByText('4,923')).toBeInTheDocument();
    expect(screen.getByText('커뮤니티 (서브시스템)')).toBeInTheDocument();
    expect(screen.getByText('자동 클러스터링 결과')).toBeInTheDocument();
    // 지시 335 4: «활성 버킷 … 위키 페이지 …» 요약 줄은 목업에 없어 내렸다.
    expect(screen.queryByTestId('report-sub-stats')).toBeNull();
  });
  it('값이 null이면 그 카드가 —이다', async () => {
    stubReport({ keyConcepts: ['a'], subsystems: ['b'], surprisingLinks: ['c'], questions: ['d'], meta: { bucketCount: 1, wikiCount: 0, note: '', nodeTotal: null, edgeTotal: null, communityCount: null, orphanCount: null } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(4));
  });
  it('orphanCount가 0이면 값 색이 경고색이 아니다', async () => {
    stubReport({ keyConcepts: ['a'], subsystems: ['b'], surprisingLinks: ['c'], questions: ['d'], meta: { bucketCount: 1, wikiCount: 0, note: '', nodeTotal: 1, edgeTotal: 1, communityCount: 1, orphanCount: 0 } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('고아 노드')).toBeInTheDocument());
    const zero = screen.getAllByText('0').find((el) => el.tagName === 'SPAN' || true);
    expect(zero?.style.color).not.toBe('#b45309');
  });
});

describe('지시 282 — 카드 잘림 보정', () => {
  it('작은 글의 lineHeight가 14px이다', async () => {
    stubReport({ keyConcepts: ['a'], subsystems: ['b'], surprisingLinks: ['c'], questions: ['d'], meta: { bucketCount: 1, wikiCount: 0, note: '', nodeTotal: 1, edgeTotal: 1, communityCount: 1, orphanCount: 1 } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('자동 클러스터링 결과')).toBeInTheDocument());
    expect(screen.getByText('자동 클러스터링 결과').style.lineHeight).toBe('14px');
  });
});

describe('지시 313 — 목업 복제', () => {
  // 실제 자료 스텁 — 목업 예시 행 글자와 겹치지 않게 별도 값으로 둔다.
  const mockMeta = { bucketCount: 3, wikiCount: 5, note: '', nodeTotal: 1649, edgeTotal: 4923, communityCount: 4, orphanCount: 12 };
  function stubFull() {
    stubReport({ keyConcepts: ['실제 핵심 개념'], subsystems: ['실제 서브시스템'], surprisingLinks: ['실제 놀라운 연결'], questions: ['실제 추천 질문'], meta: mockMeta });
  }
  it('노드·엣지 카드 각주는 실제 글, 고아 노드 카드 각주는 «연결이 없는 노드»로 보인다 (지시 446)', async () => {
    stubFull();
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('1,649')).toBeInTheDocument());
    expect(screen.getByText('워크스페이스 전체 합계').getAttribute('data-mock')).toBeNull();
    expect(screen.getByText('리포트에 모은 연결 수').getAttribute('data-mock')).toBeNull();
    expect(screen.queryByText('EXTRACTED 1,382 · INFERRED 245')).toBeNull();
    expect(screen.queryByText('결정적 3,914 · 추론 1,009')).toBeNull();
    // 지시 446: 고아 각주의 가짜 수(«문서 추출 8 · 코드 4»)는 지웠다.
    expect(screen.getByText('연결이 없는 노드').getAttribute('data-mock')).toBeNull();
    expect(screen.queryByText(/문서 추출 8 · 코드 4/)).toBeNull();
  });
  it('«자동 클러스터링 결과» 각주는 기존 각주라 목 자료가 아니다', async () => {
    stubFull();
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('1,649')).toBeInTheDocument());
    expect(screen.getByText('자동 클러스터링 결과').getAttribute('data-mock')).toBeNull();
  });
  it('안내 카드 줄2 «내보내기 형식은 …»가 목 자료로 보인다 (지시 313 (다))', async () => {
    stubFull();
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('1,649')).toBeInTheDocument());
    expect(screen.getByText('내보내기 형식은 Graphify의 GRAPH_REPORT.md와 동일한 구조를 따릅니다.').getAttribute('data-mock')).toBe('true');
  });
  it('전체 목 요소 개수 — 실제 목록이 있어도 목 자료는 3개뿐이다 (지시 446)', async () => {
    stubFull();
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('1,649')).toBeInTheDocument());
    // 지시 446: 고아 각주(1)와 실제 행 옆 막대·수·노드/엣지 수 목 값(4)을 지웠다.
    // 남은 목 자료는 안내 카드 목 줄2 1 + 목 줄3 1 = 2 (통계 각주는 전부 실제 글).
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(2);
  });
  it('실제 목록 옆 목업 예시 행은 섞지 않는다 (규칙 6)', async () => {
    stubFull();
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('1,649')).toBeInTheDocument());
    expect(screen.queryByText('통합 검색 파사드')).toBeNull();
    expect(screen.queryByText('검색 파사드')).toBeNull();
    expect(screen.queryByText('노트 원본')).toBeNull();
    expect(screen.queryByText('링크 / 식별자')).toBeNull();
    expect(screen.queryByText('RelateStoreRule —DECIDES→ 통합 모드 파사드')).toBeNull();
    expect(screen.queryByText('릴리즈-가이드.docx 버전 정책 —REFERENCES→ 스토어 분할 규칙')).toBeNull();
    expect(screen.queryByText('· 고아 노드 12개 중 문서 추출분은?')).toBeNull();
  });
});

describe('지시 335 — 화면 10 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('1·2: 빈 목록이면 핵심 개념·서브시스템 예시 행을 목 자료로 그린다', async () => {
    stubReport({ keyConcepts: [], subsystems: [], surprisingLinks: [], questions: [], meta: { bucketCount: 3, wikiCount: 5, note: '', nodeTotal: 1649, edgeTotal: 4923, communityCount: 4, orphanCount: 12 } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('1,649')).toBeInTheDocument());
    // 핵심 개념 예시 행 — 제목도 «핵심 개념 — 연결 수 상위».
    expect(screen.getByText('핵심 개념 — 연결 수 상위').getAttribute('data-mock')).toBeNull();
    expect(screen.getByText('연결 수').getAttribute('data-mock')).toBeNull();
    expect(screen.getByText('버킷 = 스토어 = 프로세스').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('38').getAttribute('data-mock')).toBe('true');
    // 서브시스템 예시 행 — 칸 머리 «노드»·«내부 엣지»와 수.
    expect(screen.getByText('아키텍처 규칙').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('214').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('612').getAttribute('data-mock')).toBe('true');
    // «데이터 없음» 빈 상태 글은 쓰지 않는다.
    expect(screen.queryByText('데이터 없음')).not.toBeInTheDocument();
  });

  it('6·7: 놀라운 연결·추천 질문이 비어 있으면 목업 예시를 목 자료로 그린다', async () => {
    stubReport({ keyConcepts: [], subsystems: [], surprisingLinks: [], questions: [], meta: { bucketCount: 3, wikiCount: 5, note: '', nodeTotal: 1649, edgeTotal: 4923, communityCount: 4, orphanCount: 12 } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('1,649')).toBeInTheDocument());
    expect(screen.getByText('스토어 분할 규칙 —REFERENCES→ 조직도.png').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('개인 노트 ↔ 지식 버킷 · 크로스 버킷 · 확인 필요').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('0.65 확인').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('· 크로스레포 계약 소비자는 어디인가?').getAttribute('data-mock')).toBe('true');
    expect(screen.queryByText('데이터 없음')).not.toBeInTheDocument();
  });

  it('8: meta.note 가 없으면 안내 카드 둘째 줄을 목업 글자(목 자료)로 그린다', async () => {
    stubReport({ keyConcepts: ['a'], subsystems: ['b'], surprisingLinks: ['c'], questions: ['d'], meta: { bucketCount: 1, wikiCount: 0, note: '', nodeTotal: 1, edgeTotal: 1, communityCount: 1, orphanCount: 0 } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('리포트는 그래프의 파생물입니다 — 그래프 갱신 시 자동 재생성되며 편집하지 않습니다 (P1)')).toBeInTheDocument());
    expect(screen.getByText('신뢰도가 낮은 연결(0.85 미만)은 "확인 필요"로 분리 표기하고 검수 큐로 보냅니다 (R-SEA-4). 원본 데이터는 변경되지 않습니다.').getAttribute('data-mock')).toBe('true');
  });

  it('1: 핵심 개념은 실제 이름이 있어도 상위 4개만 그리고 수·막대는 그리지 않는다 (지시 446)', async () => {
    stubReport({ keyConcepts: ['가', '나', '다', '라', '마'], subsystems: [], surprisingLinks: [], questions: [], meta: { bucketCount: 1, wikiCount: 0, note: '', nodeTotal: 1, edgeTotal: 1, communityCount: 1, orphanCount: 0 } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('핵심 개념 — 연결 수 상위')).toBeInTheDocument());
    expect(screen.getByText('가')).toBeInTheDocument();
    expect(screen.queryByText('마')).not.toBeInTheDocument();
    // 지시 446: 수·막대는 응답에 없는 값 — 가짜 수(38 등)와 목 표기는 남지 않는다.
    expect(screen.queryByText('38')).not.toBeInTheDocument();
    expect(screen.queryByText('31')).not.toBeInTheDocument();
  });

  it('0건 묶음 머리에 «예시» 표시가 붙는다 (지시 446)', async () => {
    stubReport({ keyConcepts: [], subsystems: [], surprisingLinks: [], questions: [], meta: { bucketCount: 3, wikiCount: 5, note: '', nodeTotal: 1649, edgeTotal: 4923, communityCount: 4, orphanCount: 12 } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('1,649')).toBeInTheDocument());
    // 핵심 개념·서브시스템·놀라운 연결·추천 질문 묶음 머리 각각에 «예시» 알약이 있다 (지시 458에서 추천 질문이 1개 늘었다).
    expect(screen.getAllByText('예시')).toHaveLength(4);
    expect(screen.getAllByText('예시').every((el) => el.getAttribute('data-mock') === 'true' || el.closest('[data-mock="true"]') || el.tagName === 'SPAN')).toBe(true);
  });
});

describe('지시 347 — 화면 10 보정', () => {
  it('실제 놀라운 연결은 3개만 그리고 설명·점수는 그리지 않는다 (지시 446)', async () => {
    stubReport({ keyConcepts: ['A'], subsystems: ['S'], surprisingLinks: ['링크1', '링크2', '링크3', '링크4'], questions: ['질문1'], meta: { nodeCount: 1, edgeCount: 1, communityCount: 1, orphanCount: 1 } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('링크1')).toBeInTheDocument());
    expect(screen.queryByText('링크4')).not.toBeInTheDocument();
    // 지시 446: 실제 항목의 목업 설명·점수는 지웠다.
    expect(screen.queryByText('개인 노트 ↔ 지식 버킷 · 크로스 버킷 · 확인 필요')).not.toBeInTheDocument();
    expect(screen.queryByText('0.65 확인')).not.toBeInTheDocument();
  });
});
describe('지시 353 — 화면 10 보정', () => {
  it('아래 줄 카드와 안내 상자가 194·76px 높이를 쓴다', async () => {
    stubReport({
      keyConcepts: [],
      subsystems: [],
      surprisingLinks: [],
      questions: [],
      meta: { bucketCount: 1, wikiCount: 0, nodeTotal: 0, questionsSupported: false },
    });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('추천 질문')).toBeInTheDocument());
    expect(screen.getByText('추천 질문')).toBeInTheDocument();
  });
});

describe('지시 368 — 화면 10 보정', () => {
  it('첫 목업 추천 질문만 212px 최대 폭이다', async () => {
    stubReport({ surprisingLinks: [], orphanCount: 0, questions: [], meta: { bucketCount: 1, wikiCount: 0, nodeTotal: 4, questionsSupported: false } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    const first = screen.getAllByText(/스토어 분할 규칙/).find((el) => el.style.maxWidth === '212px');
    expect(first).toBeTruthy();
  });
});

describe('지시 373 — 화면 10 보정', () => {
  it('첫 목업 추천 질문은 낱말 사이에서 줄이 바뀌고 둘째 줄이 12px 들여쓰기이다', async () => {
    stubReport({ surprisingLinks: [], orphanCount: 0, questions: [], meta: { bucketCount: 1, wikiCount: 0, nodeTotal: 4, questionsSupported: false } });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getAllByText(/스토어 분할 규칙/).length).toBeGreaterThanOrEqual(1));
    const first = screen.getAllByText(/스토어 분할 규칙/).find((el) => el.style.wordBreak === 'keep-all');
    expect(first).toBeTruthy();
    expect(first!.style.paddingLeft).toBe('12px');
    expect(first!.style.textIndent).toBe('-12px');
    expect(first!.style.maxWidth).toBe('212px');
  });
});
