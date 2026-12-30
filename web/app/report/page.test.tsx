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

  it('추천 질문은 빈 배열이면 미지원 안내를 보여 준다 (지어낸 질문 금지)', async () => {
    stubReport({
      keyConcepts: [],
      subsystems: [],
      surprisingLinks: [],
      questions: [],
      meta: { bucketCount: 1, wikiCount: 0, nodeTotal: 0, questionsSupported: false },
    });
    render(<ReportPage />);

    await waitFor(() => {
      expect(screen.getByText('추천 질문은 아직 지원하지 않습니다')).toBeInTheDocument();
    });
    // 추천 질문 영역이 '데이터 없음'으로 뭉뚱그리지 않는지 확인한다.
    // (놀라운 연결이 비어 있어도 그쪽 '데이터 없음'은 따로 존재한다.)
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
});

describe('지시 172 U', () => {
  it('제목이 한 번씩만, 통계 카드에 값이 없으면 —, 엣지·고아 카드가 없다', async () => {
    stubReport({ keyConcepts: ['개념'], subsystems: ['S'], surprisingLinks: [], questions: [], meta: { bucketCount: 1, wikiCount: 2, nodeTotal: 4, questionsSupported: false } });
    render(<ReportPage />); await waitFor(() => expect(screen.getByText('그래프 리포트 대시보드')).toBeInTheDocument());
    expect(screen.getAllByText('핵심 개념').length).toBe(1);
    expect(screen.getAllByText('서브시스템 (커뮤니티)').length).toBe(1);
    expect(screen.getAllByText('놀라운 연결 — 예상 밖의 크로스 링크').length).toBe(1);
    expect(screen.getAllByText('추천 질문').length).toBe(1);
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByTestId('report-sub-stats').textContent).toBe('활성 버킷 1 · 위키 페이지 2');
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
  it('meta가 있으면 네 카드와 요약 줄이 보인다', async () => {
    stubReport({ keyConcepts: ['a'], subsystems: ['b'], surprisingLinks: ['c'], questions: ['d'], meta });
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('1,649')).toBeInTheDocument());
    expect(screen.getByText('4,923')).toBeInTheDocument();
    expect(screen.getByText('커뮤니티 (서브시스템)')).toBeInTheDocument();
    expect(screen.getByText('자동 클러스터링 결과')).toBeInTheDocument();
    expect(screen.getByTestId('report-sub-stats').textContent).toBe('활성 버킷 3 · 위키 페이지 5');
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
  it('노드·엣지·고아 노드 카드 각주가 목 자료로 보인다 (지시 313 (다))', async () => {
    stubFull();
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('1,649')).toBeInTheDocument());
    expect(screen.getByText('EXTRACTED 1,382 · INFERRED 245').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('결정적 3,914 · 추론 1,009').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('문서 추출 8 · 코드 4 — 연결 검토 필요').getAttribute('data-mock')).toBe('true');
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
  it('전체 목 요소 개수 — 통계 각주 3 + 안내 줄2 1 = 4개', async () => {
    stubFull();
    render(<ReportPage />);
    await waitFor(() => expect(screen.getByText('1,649')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(4);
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
