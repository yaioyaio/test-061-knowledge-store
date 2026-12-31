/**
 * 지식 / 문서 버킷 대시보드 화면 테스트 (지시 36 B, 화면 03).
 * 요건: 통계 카드 3종, 최근 문서 목록, 선별 인제스트 안내, 빠른 이동.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';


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
    expect(screen.getByText('2026-12-28 08:02')).toBeInTheDocument();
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
    expect(screen.getByText('노트 편집기 (개인 노트와 동일 규격)')).toBeInTheDocument();
    expect(screen.getByText('위키 뷰 (문서 개념 페이지)')).toBeInTheDocument();
    expect(screen.getByText('문서 업로드 (12에서 업로드)')).toBeInTheDocument();
  });
});

// 지시 323 — 화면 03 목업 복제: 목업에 있는데 없던 글자를 목 자료로 그린다.
// 지시 410: 문서 업로드 잡 0건·조회 실패일 때의 예시 자료(«최근 문서 (3)»·목 값
// «어제»·각주 «문서 2건 · 이미지 1건 대기»·예시 행 2개)는 그리지 않는다 — 아래
// 반전된 시험들 참고.
describe('지시 323 — 목업 복제', () => {
  // Response 는 본문을 한 번만 읽는다 — 시험마다 새 객체로 조립한다.
  const routes = (jobs: unknown) => [
    { match: (u: string) => u.includes('/buckets/bkt-2/stats'), response: json(200, statsResponse) },
    { match: (u: string) => u.includes('/buckets/bkt-2/ingest/status'), response: json(200, jobs) },
    { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
  ];

  it('«최종 업로드» 카드 각주 «문서 2건 · 이미지 1건 대기»를 그리지 않는다 (지시 410에서 반전)', async () => {
    stubFetch(routes(ingestStatus));
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByText('선별적 시맨틱 추출 (R-ING-1)')).toBeInTheDocument());
    // 지시 410: 각주 «문서 2건 · 이미지 1건 대기»는 목업 글자 — 그리지 않는다.
    expect(screen.queryByText('문서 2건 · 이미지 1건 대기')).not.toBeInTheDocument();
    // 목 요소가 하나도 없다 (각주 1개 → 0개).
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('업로드된 문서가 없으면 «없음» 안내와 «인제스트로» 링크가 보인다 (지시 410에서 반전)', async () => {
    stubFetch(routes({ items: [], count: 0 }));
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByText('선별적 시맨틱 추출 (R-ING-1)')).toBeInTheDocument());
    // 지시 410: 목업 예시 행 2개를 그리지 않고 «없음» 안내가 보인다.
    expect(screen.getByText('업로드한 문서가 없습니다. 인제스트 화면에서 문서를 올리세요.')).toBeInTheDocument();
    expect(screen.getByText('최근 문서 (0)')).toBeInTheDocument();
    // 예시 행 글자가 없다.
    expect(screen.queryByText('아키텍처-결정서.pdf')).not.toBeInTheDocument();
    expect(screen.queryByText('릴리즈-가이드.docx')).not.toBeInTheDocument();
    expect(screen.queryByText('추출 완료')).not.toBeInTheDocument();
    expect(screen.queryByText('문서 1')).not.toBeInTheDocument();
    expect(screen.queryByText('문서 2')).not.toBeInTheDocument();
    // 최종 업로드 값은 «—» (목 «어제»가 아니다).
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByText('어제')).not.toBeInTheDocument();
    // «인제스트로» 링크 — /ingest 로 간다.
    const link = screen.getByRole('link', { name: '인제스트로' });
    expect(link).toHaveAttribute('href', '/ingest');
    // 목 요소가 하나도 없다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('실제 문서 행이 있으면 목업 예시 행을 섞지 않는다', async () => {
    stubFetch(routes(ingestStatus));
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByText('선별적 시맨틱 추출 (R-ING-1)')).toBeInTheDocument());
    // 실제 행 이름이 보인다 — 목업 예시 행 이름은 없다.
    expect(screen.getByText('job-10/운영매뉴얼.md')).toBeInTheDocument();
    expect(screen.queryByText('아키텍처-결정서.pdf')).not.toBeInTheDocument();
    expect(screen.queryByText('릴리즈-가이드.docx')).not.toBeInTheDocument();
  });

  it('전체 목 요소 개수 — 목 요소가 하나도 없다 (빈 상태, 지시 410에서 반전)', async () => {
    stubFetch(routes({ items: [], count: 0 }));
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByText('선별적 시맨틱 추출 (R-ING-1)')).toBeInTheDocument());
    // 지시 410: 빈 상태에서도 목 요소를 그리지 않는다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('전체 목 요소 개수 — 실제 행이 있으면 목 요소가 하나도 없다 (지시 410에서 반전)', async () => {
    stubFetch(routes(ingestStatus));
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByText('선별적 시맨틱 추출 (R-ING-1)')).toBeInTheDocument());
    // 지시 410: 각주를 그리지 않으므로 실제 행 상태에도 목 요소가 없다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });
});

describe('지시 333 — 화면 03 보정', () => {
  const routes = (jobs: unknown) => [
    { match: (u: string) => u.includes('/buckets/bkt-2/stats'), response: json(200, statsResponse) },
    { match: (u: string) => u.includes('/buckets/bkt-2/ingest/status'), response: json(200, jobs) },
    { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
  ];
  it('부제에서 스토어 경로를 뺀다 (지시 413에서 반전)', async () => {
    stubFetch(routes(ingestStatus));
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByText('반자동 인제스트 · 시맨틱 추출 (로컬 Ollama)')).toBeInTheDocument());
    // 지시 413: «스토어: ws-local/knowledge.rl» 는 실제 값이 있는 자리가 아니라
    // 가짜 고정 글 — 대체 없이 뺀다.
    expect(screen.queryByText(/스토어:/)).toBeNull();
  });
  it('값이 없으면 최종 업로드 «—»이고 제목이 (0)이다 (지시 410에서 반전)', async () => {
    stubFetch(routes({ items: [], count: 0 }));
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByText('최근 문서 (0)')).toBeInTheDocument());
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByText('어제')).not.toBeInTheDocument();
    expect(screen.getByText('업로드한 문서가 없습니다. 인제스트 화면에서 문서를 올리세요.')).toBeInTheDocument();
  });
});

describe('지시 343 — 화면 03 보정', () => {
  it('최종 업로드는 앞 16글자만 보인다', async () => {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-2/stats'), response: json(200, statsResponse) },
      { match: (u) => u.includes('/buckets/bkt-2/ingest/status'), response: json(200, ingestStatus) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByText('2026-12-28 08:02')).toBeInTheDocument());
    expect(screen.queryByText('2026-12-28T08:02:00Z')).not.toBeInTheDocument();
  });
});

describe('지시 368 — 화면 03 보정', () => {
  it('목 자료 행이 좌우 24px 들여쓰기이다 (지시 410에서 반전)', async () => {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-2/stats'), response: json(200, statsResponse) },
      { match: (u) => u.includes('/buckets/bkt-2/ingest/status'), response: json(200, { items: [], count: 0 }) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<KnowledgeBucketPage />);
    // 지시 410: 빈 상태에 목 자료 행을 그리지 않는다 — 제목이 실제 건수 (0)이다.
    await waitFor(() => expect(screen.getByText('최근 문서 (0)')).toBeInTheDocument());
    const title = screen.getByText('최근 문서 (0)');
    expect(title.style.paddingLeft).toBe('24px');
    expect(screen.queryByText('아키텍처-결정서.pdf')).not.toBeInTheDocument();
  });
});

// 지시 410 — 화면 03 사용성 보정: 조회 실패 때 예시 행 없음, «인제스트로» 링크.
describe('지시 410 — 화면 03 보정', () => {
  const routes = (jobs: unknown) => [
    { match: (u: string) => u.includes('/buckets/bkt-2/stats'), response: json(200, statsResponse) },
    { match: (u: string) => u.includes('/buckets/bkt-2/ingest/status'), response: json(200, jobs) },
    { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
  ];

  it('조회 실패면 오류 문구만 있고 예시 행이 없다', async () => {
    // 통계 조회 실패 — 지시 410: 예시 행을 그리지 않고 오류 문구만.
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-2/stats'), response: json(500, { detail: '실패' }) },
      { match: (u) => u.includes('/buckets/bkt-2/ingest/status'), response: json(200, { items: [], count: 0 }) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByText(/버킷 통계를 불러오지 못했습니다/)).toBeInTheDocument();
    // 예시 행·«없음» 안내를 그리지 않는다.
    expect(screen.queryByText('아키텍처-결정서.pdf')).not.toBeInTheDocument();
    expect(screen.queryByText('업로드한 문서가 없습니다. 인제스트 화면에서 문서를 올리세요.')).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('문서 업로드 0건이면 «인제스트로» 링크가 /ingest 로 간다', async () => {
    stubFetch(routes({ items: [], count: 0 }));
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByRole('link', { name: '인제스트로' })).toBeInTheDocument());
    const link = screen.getByRole('link', { name: '인제스트로' });
    expect(link).toHaveAttribute('href', '/ingest');
  });
});

// 지시 413 — 사용성 보정 P3: 실제 값과 예시(data-mock) 분리.
describe('지시 413 — 화면 03 실제·예시 분리', () => {
  const routes = (jobs: unknown) => [
    { match: (u: string) => u.includes('/buckets/bkt-2/stats'), response: json(200, statsResponse) },
    { match: (u: string) => u.includes('/buckets/bkt-2/ingest/status'), response: json(200, jobs) },
    { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
  ];

  it('«인제스트로» 아래 안쪽 여백 20px — 최근 문서 카드 패딩 «18px 0 20px»', async () => {
    // «인제스트로» 링크는 문서 0건일 때 보인다 — 빈 상태로 전제를 맞춘다.
    stubFetch(routes({ items: [], count: 0 }));
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByText('최근 문서 (0)')).toBeInTheDocument());
    const link = screen.getByRole('link', { name: '인제스트로' });
    // 카드는 부품이 패딩을 CSS 변수로 내보낸다 — 계산 스타일로 확인한다.
    let card: HTMLElement | null = link;
    while (card && !(card.getAttribute('style') ?? '').includes('--x-width: 988px')) card = card.parentElement;
    expect(card).not.toBeNull();
    expect(card).toHaveStyle({ paddingTop: '18px', paddingBottom: '20px' });
  });

  it('화면에 남는 예시(data-mock)가 하나도 없고 «예시» 표시도 없다', async () => {
    stubFetch(routes(ingestStatus));
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByText('10')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-mock-note="true"]')).toHaveLength(0);
  });

  it('뺀 가짜 글 — «스토어: …» 부제가 없다', async () => {
    stubFetch(routes(ingestStatus));
    render(<KnowledgeBucketPage />);
    await waitFor(() => expect(screen.getByText('반자동 인제스트 · 시맨틱 추출 (로컬 Ollama)')).toBeInTheDocument());
    expect(screen.queryByText(/스토어:/)).toBeNull();
  });
});
