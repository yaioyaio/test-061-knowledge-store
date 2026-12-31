/**
 * 코드 / 프로젝트 버킷 대시보드 화면 테스트 (지시 36 B, 화면 02).
 * 요건: 통계 카드 3종, 인제스트 소스 목록, 품질 게이트 안내, 빠른 이동.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';


import CodeBucketPage from './page';

const bucketItems = [
  { id: 'bkt-1', name: '핵심 서비스', state: 'active', ingestMode: 'auto' },
];

const statsResponse = {
  bucketId: 'bkt-1',
  name: '핵심 서비스',
  state: 'active',
  ingest: { jobCount: 3, queuedCount: 0, runningCount: 0 },
  review: { pendingCount: 1 },
  graph: { available: true, nodeCount: 42, relCount: 17 },
  meta: { note: 'stub' },
};

const ingestStatus = {
  items: [
    {
      id: 'job-1',
      bucketId: 'bkt-1',
      kind: 'repository',
      state: 'committed',
      sourceRef: 'repo/backend',
      createdAt: '2026-12-28T10:00:00Z',
      finishedAt: '2026-12-28T10:05:00Z',
    },
    {
      id: 'job-2',
      bucketId: 'bkt-1',
      kind: 'document',
      state: 'committed',
      sourceRef: 'job-2/문서.md',
      createdAt: '2026-12-28T09:00:00Z',
      finishedAt: '2026-12-28T09:03:00Z',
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

describe('코드 / 프로젝트 버킷 화면', () => {
  it('통계 카드 3종(노드·엣지·최종 인제스트)을 표시한다', async () => {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-1/stats'), response: json(200, statsResponse) },
      {
        match: (u) => u.includes('/buckets/bkt-1/ingest/status'),
        response: json(200, ingestStatus),
      },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);

    render(<CodeBucketPage />);

    await waitFor(() => {
      expect(screen.getByText('42')).toBeInTheDocument();
    });
    // 엣지 카운트.
    expect(screen.getByText('17')).toBeInTheDocument();
    // 최종 인제스트 시각 — 저장소 잡 커밋 시각 (지시 104: 공용 함수로 표시).
    // 표기는 환경 시간대에 따라 달라지므로 기대값을 조립하지 않고 공용 함수로
    // 만든다 — 화면이 원문 ISO 를 찍으면 이 단언은 깨진다.
    expect(screen.getByText('2026-12-28 10:05')).toBeInTheDocument();
    expect(screen.queryByText('2026-12-28T10:05:00Z')).not.toBeInTheDocument();
  });

  it('지시 473: 종류가 code 인 버킷을 먼저 고른다 — 목록 첫 버킷이 아니어도', async () => {
    stubFetch([
      { match: (u) => u.includes('/stats'), response: json(200, { ...statsResponse, bucketId: 'bkt-2' }) },
      { match: (u) => u.includes('/ingest/status'), response: json(200, ingestStatus) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: [
        { id: 'bkt-1', name: '문서 모음', state: 'active', ingestMode: 'manual', kind: 'knowledge' },
        { id: 'bkt-2', name: '핵심 서비스', state: 'active', ingestMode: 'auto', kind: 'code' },
      ], count: 2 }) },
    ]);
    render(<CodeBucketPage />);
    await waitFor(() => expect((screen.getByLabelText('버킷 선택') as HTMLSelectElement).value).toBe('bkt-2'));
  });

  it('연결 소스 목록에 저장소 인제스트 잡만 표시한다', async () => {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-1/stats'), response: json(200, statsResponse) },
      {
        match: (u) => u.includes('/buckets/bkt-1/ingest/status'),
        response: json(200, ingestStatus),
      },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);

    render(<CodeBucketPage />);

    await waitFor(() => {
      expect(screen.getByText('연결 소스 (1)')).toBeInTheDocument();
    });
    // 저장소 인제스트 잡의 소스 경로가 표시된다.
    expect(screen.getByText('repo/backend')).toBeInTheDocument();
    // 문서 업로드 잡은 코드 버킷 연결 소스에 나가지 않는다.
    expect(screen.queryByText('job-2/문서.md')).not.toBeInTheDocument();
  });

  it('품질 게이트 안내와 빠른 이동 버튼을 표시한다', async () => {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-1/stats'), response: json(200, statsResponse) },
      {
        match: (u) => u.includes('/buckets/bkt-1/ingest/status'),
        response: json(200, ingestStatus),
      },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);

    render(<CodeBucketPage />);

    await waitFor(() => {
      expect(screen.getByText('인제스트 품질 게이트 (R-ING-1)')).toBeInTheDocument();
    });
    // 빠른 이동 버튼 3종 (목업 문구).
    expect(screen.getByText('그래프 탐색기 (코드 그래프 뷰)')).toBeInTheDocument();
    expect(screen.getByText('검수 큐 — 이 버킷 필터')).toBeInTheDocument();
    expect(screen.getByText('인제스트 상태 (03에서 소스 관리)')).toBeInTheDocument();
  });
});
describe('화면 02 선택 상자 (지시 138)', () => {
  it('버킷 선택이 선택 상자 하나이다', async () => {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-1/stats'), response: json(200, statsResponse) },
      { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByLabelText('버킷 선택')).toBeInTheDocument());
  });
});

// 지시 322 — 화면 02 목업 복제: 목업에 있는데 없던 글자를 목 자료로 그린다.
// 지시 410: 저장소 인제스트 잡 0건·조회 실패일 때의 예시 자료는 그리지 않는다 —
// 아래 반전된 시험들 참고. 실제 행이 있는 상태의 각주(지시 322 (다))는 유지.
describe('지시 322 — 목업 복제', () => {
  // Response 는 본문을 한 번만 읽는다 — 시험마다 새로 만든다 (공유 객체 금지).
  const statsRoute = () => ({ match: (u: string) => u.includes('/buckets/bkt-1/stats'), response: json(200, statsResponse) });
  const bucketRoute = () => ({ match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) });

  it('«최종 인제스트» 카드 각주 «전체 성공 · 0건 경고»가 없다 (지시 413에서 반전)', async () => {
    stubFetch([statsRoute(), { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) }, bucketRoute()]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByText('42')).toBeInTheDocument());
    // 지시 413: 성공·경고 건수를 단정하는 가짜 고정 글 — 실제 값이 있는 자리(인제스트
    // 카드 제목 «최종 인제스트»)로 남기고 각주는 뺀다. 통계 카드 아래 «심볼 · 계약 ·
    // 리포지토리…» 설명 글은 유지된다.
    expect(screen.queryByText('전체 성공 · 0건 경고')).toBeNull();
  });

  it('저장소 인제스트가 없으면 «없음» 안내와 «저장소 연결로» 링크가 보인다 (지시 410에서 반전)', async () => {
    const emptyIngest = { items: [], count: 0 };
    stubFetch([statsRoute(), { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, emptyIngest) }, bucketRoute()]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByText('인제스트 품질 게이트 (R-ING-1)')).toBeInTheDocument());
    // 지시 410: 목업 예시 행 2개를 그리지 않고 «없음» 안내가 보인다.
    expect(screen.getByText('연결된 저장소가 없습니다. 저장소 연결 화면에서 저장소를 연결하세요.')).toBeInTheDocument();
    expect(screen.getByText('연결 소스 (0)')).toBeInTheDocument();
    // 예시 행 글자가 없다.
    expect(screen.queryByText('knowledge-store (이 저장소)')).not.toBeInTheDocument();
    expect(screen.queryByText('relate (외부 오픈소스)')).not.toBeInTheDocument();
    expect(screen.queryByText('동기화됨')).not.toBeInTheDocument();
    expect(screen.queryByText('저장소 1')).not.toBeInTheDocument();
    expect(screen.queryByText('저장소 2')).not.toBeInTheDocument();
    // «저장소 연결로» 링크 — /repo-ingest 로 간다.
    const link = screen.getByRole('link', { name: '저장소 연결로' });
    expect(link).toHaveAttribute('href', '/repo-ingest');
    // 목 요소가 하나도 없다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('실제 저장소 행이 있으면 목업 예시 행을 섞지 않는다', async () => {
    stubFetch([statsRoute(), { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) }, bucketRoute()]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByText('인제스트 품질 게이트 (R-ING-1)')).toBeInTheDocument());
    // 실제 행 이름이 보인다 — 목업 예시 행 이름은 없다.
    expect(screen.getByText('repo/backend')).toBeInTheDocument();
    expect(screen.queryByText('knowledge-store (이 저장소)')).not.toBeInTheDocument();
    expect(screen.queryByText('relate (외부 오픈소스)')).not.toBeInTheDocument();
  });

  it('전체 목 요소 개수 — 각주 1개만 (빈 상태 예시 행 없음, 지시 410에서 반전)', async () => {
    const emptyIngest = { items: [], count: 0 };
    stubFetch([statsRoute(), { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, emptyIngest) }, bucketRoute()]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByText('인제스트 품질 게이트 (R-ING-1)')).toBeInTheDocument());
    // 지시 410: 빈 상태에서도 목 요소가 없다 — 각주만 남는다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('전체 목 요소 개수 — 각주 1개만 (실제 행이 있을 때, 지시 413에서 반전)', async () => {
    stubFetch([statsRoute(), { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) }, bucketRoute()]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByText('인제스트 품질 게이트 (R-ING-1)')).toBeInTheDocument());
    // 지시 413: «전체 성공 · 0건 경고» 각주도 제거 — 목 요소 0개.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });
});

describe('지시 333 — 화면 02 보정', () => {
  const statsRoute = () => ({ match: (u: string) => u.includes('/buckets/bkt-1/stats'), response: json(200, statsResponse) });
  const bucketRoute = () => ({ match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) });
  it('부제에서 스토어 경로를 뺀다 (지시 413에서 반전)', async () => {
    stubFetch([statsRoute(), { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) }, bucketRoute()]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByText('자동 인제스트 · 코드 데이터 외부 전송 없음')).toBeInTheDocument());
    // 지시 413: «스토어: ws-local/code.rl» 는 실제 값이 있는 자리가 아니라 가짜 고정
    // 글 — 대체 없이 뺀다. (R-ING-1)은 지시 333에서 이미 뺌.
    expect(screen.queryByText(/스토어:/)).toBeNull();
  });
  it('빈 상태면 제목이 (0)이고 «없음» 안내가 보인다 (지시 410에서 반전)', async () => {
    const emptyIngest = { items: [], count: 0 };
    stubFetch([statsRoute(), { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, emptyIngest) }, bucketRoute()]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByText('연결 소스 (0)')).toBeInTheDocument());
    expect(screen.queryByText('연결 소스 (3)')).not.toBeInTheDocument();
    expect(screen.getByText('연결된 저장소가 없습니다. 저장소 연결 화면에서 저장소를 연결하세요.')).toBeInTheDocument();
  });
});

describe('지시 343 — 화면 02 보정', () => {
  it('최종 인제스트는 앞 16글자만 한 줄로 보인다', async () => {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-1/stats'), response: json(200, statsResponse) },
      { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByText('2026-12-28 10:05')).toBeInTheDocument());
    expect(screen.queryByText('2026-12-28T10:05:00Z')).not.toBeInTheDocument();
  });
});

describe('지시 410 — 화면 02 보정', () => {
  const statsRoute = () => ({ match: (u: string) => u.includes('/buckets/bkt-1/stats'), response: json(200, statsResponse) });
  const bucketRoute = () => ({ match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) });

  it('조회 실패면 오류 문구만 있고 예시 행이 없다', async () => {
    // 통계 조회 실패 — 지시 410: 예시 행을 그리지 않고 오류 문구만.
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-1/stats'), response: json(500, { detail: '실패' }) },
      { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, { items: [], count: 0 }) },
      bucketRoute(),
    ]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByText(/버킷 통계를 불러오지 못했습니다/)).toBeInTheDocument();
    // 예시 행·«없음» 안내를 그리지 않는다.
    expect(screen.queryByText('knowledge-store (이 저장소)')).not.toBeInTheDocument();
    expect(screen.queryByText('연결된 저장소가 없습니다. 저장소 연결 화면에서 저장소를 연결하세요.')).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('저장소 인제스트 0건이면 «저장소 연결로» 링크가 /repo-ingest 로 간다', async () => {
    stubFetch([statsRoute(), { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, { items: [], count: 0 }) }, bucketRoute()]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByRole('link', { name: '저장소 연결로' })).toBeInTheDocument());
    const link = screen.getByRole('link', { name: '저장소 연결로' });
    expect(link).toHaveAttribute('href', '/repo-ingest');
  });
});

describe('지시 368 — 화면 02 보정', () => {
  it('목 자료 행이 좌우 24px 들여쓰기이다 (지시 410에서 반전)', async () => {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-1/stats'), response: json(200, statsResponse) },
      { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, { items: [], count: 0 }) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<CodeBucketPage />);
    // 지시 410: 빈 상태에 목 자료 행을 그리지 않는다 — 제목이 실제 건수 (0)이다.
    await waitFor(() => expect(screen.getByText('연결 소스 (0)')).toBeInTheDocument());
    expect(screen.getByText('연결 소스 (0)').style.paddingLeft).toBe('24px');
    expect(screen.queryByText('knowledge-store (이 저장소)')).not.toBeInTheDocument();
  });
});

// 지시 413 — 사용성 보정 P3: 실제 값과 예시(data-mock) 분리.
describe('지시 413 — 화면 02 실제·예시 분리', () => {
  const statsRoute = () => ({ match: (u: string) => u.includes('/buckets/bkt-1/stats'), response: json(200, statsResponse) });
  const bucketRoute = () => ({ match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) });

  it('«저장소 연결로» 아래 안쪽 여백 20px — 연결 소스 카드 패딩 «18px 0 20px»', async () => {
    // «저장소 연결로» 링크는 저장소 인제스트 0건일 때 보인다 — 빈 상태로 전제를 맞춘다.
    stubFetch([statsRoute(), { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, { items: [], count: 0 }) }, bucketRoute()]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByText('연결 소스 (0)')).toBeInTheDocument());
    const link = screen.getByRole('link', { name: '저장소 연결로' });
    // 카드는 부품이 패딩을 CSS 변수로 내보낸다 — 계산 스타일로 확인한다.
    let card: HTMLElement | null = link;
    while (card && !(card.getAttribute('style') ?? '').includes('--x-width: 988px')) card = card.parentElement;
    expect(card).not.toBeNull();
    expect(card).toHaveStyle({ paddingTop: '18px', paddingBottom: '20px' });
  });

  it('화면에 남는 예시(data-mock)가 하나도 없고 «예시» 표시도 없다', async () => {
    stubFetch([statsRoute(), { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) }, bucketRoute()]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByText('42')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-mock-note="true"]')).toHaveLength(0);
  });

  it('뺀 가짜 글 — «스토어: …» 부제·«전체 성공 · 0건 경고» 각주가 없다', async () => {
    stubFetch([statsRoute(), { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) }, bucketRoute()]);
    render(<CodeBucketPage />);
    await waitFor(() => expect(screen.getByText('자동 인제스트 · 코드 데이터 외부 전송 없음')).toBeInTheDocument());
    expect(screen.queryByText(/스토어:/)).toBeNull();
    expect(screen.queryByText('전체 성공 · 0건 경고')).toBeNull();
    // 통계 카드 아래 «심볼 · 계약 · 리포지토리…» 설명 글은 그대로 있다 (지시 413 (D)).
  });
});
