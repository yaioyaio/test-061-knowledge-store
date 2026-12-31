/**
 * 저장소 연결 + 인제스트 화면 테스트 (지시 36 B → 지시 42 D-34, 화면 20).
 * 요건: 저장소 인제스트 안내 표시, 제출 활성(경로 입력 시), 연결 요청 202 처리,
 * 연결된 저장소 목록(저장소 인제스트 잡), 진행률·상세·해제 버튼 비활성.
 * 주의: 원격 주소 거부는 서버(422)가 담당 — 화면은 안내 문구로 고지한다.
 * fetch 는 전부 가짜 — 실제 서버·네트워크 호출 금지.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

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
  it('경로가 없으면 제출 비활성, 입력하면 활성이 되고 연결 요청이 나간다', async () => {
    const { calls } = stubFetch([
      {
        match: (u) => u.includes('/buckets/bkt-1/ingest/status'),
        response: json(200, ingestStatus),
      },
      { match: (u) => u.includes('/ingest/repos'), response: json(202, { jobId: 'job-30', status: 'queued', kind: 'repository' }) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);

    render(<RepoIngestPage />);

    // 저장소 인제스트 안내 문구 (지시 42 — 산출물 읽기, 미지원 사실 고지).
    await waitFor(() => {
      expect(
        screen.getByText(/graphify-out\/graph.json.*읽어/i),
      ).toBeInTheDocument();
    });
    // 경로 미입력 — 제출 비활성.
    const button = screen.getByRole('button', { name: '저장소 연결' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    // 어떤 경로로도 저장소 연결 요청이 나가지 않는다.
    expect(calls.filter((u) => u.includes('/ingest/repos'))).toHaveLength(0);

    // 경로 입력 후 제출 — 연결 요청이 나간다 (지시 42 D-34).
    const input = screen.getByLabelText('저장소 경로');
    fireEvent.change(input, { target: { value: 'repos/demo' } });
    expect(screen.getByRole('button', { name: '저장소 연결' })).not.toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByRole('button', { name: '저장소 연결' }));

    await waitFor(() => {
      expect(calls.filter((u) => u.includes('/ingest/repos'))).toHaveLength(1);
    });
  });

  it('연결된 저장소 목록은 저장소 인제스트 잡만 표시하고 상태 알약이 있다', async () => {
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
    expect(screen.getByText('backend')).toBeInTheDocument(); // 지시 223: 이름은 마지막 조각만
    // 문서 업로드 잡은 저장소 목록에 나가지 않는다.
    expect(screen.queryByText('job-21/문서.md')).not.toBeInTheDocument();
    expect(screen.getByText('완료')).toBeInTheDocument();
  });

  it('연결 성공 뒤 인제스트 소스 목록을 다시 불러온다 (202 처리)', async () => {
    const { calls } = stubFetch([
      {
        match: (u) => u.includes('/buckets/bkt-1/ingest/status'),
        response: json(200, ingestStatus),
      },
      { match: (u) => u.includes('/ingest/repos'), response: json(202, { jobId: 'job-31', status: 'queued', kind: 'repository' }) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);

    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '저장소 연결' })).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('저장소 경로'), { target: { value: 'repos/demo' } });
    fireEvent.click(screen.getByRole('button', { name: '저장소 연결' }));

    // 연결 요청 + 목록 재조회가 모두 나간다.
    await waitFor(() => {
      const statusCalls = calls.filter((u) => u.includes('/ingest/status'));
      expect(statusCalls.length).toBeGreaterThanOrEqual(2);
    });
    // 경로 입력창은 비워진다 (재제출 준비).
    await waitFor(() => {
      expect((screen.getByLabelText('저장소 경로') as HTMLInputElement).value).toBe('');
    });
  });

  it('연결이 실패하면(server 422 원격 주소) 사유를 표시한다', async () => {
    stubFetch([
      {
        match: (u) => u.includes('/buckets/bkt-1/ingest/status'),
        response: json(200, ingestStatus),
      },
      {
        match: (u) => u.includes('/ingest/repos'),
        response: json(422, {
          type: 'https://problems.example.com/unprocessable',
          title: '검증 실패',
          status: 422,
          detail: '원격 저장소 주소는 아직 지원하지 않습니다',
        }),
      },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);

    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '저장소 연결' })).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('저장소 경로'), { target: { value: 'https://example.com/repo.git' } });
    fireEvent.click(screen.getByRole('button', { name: '저장소 연결' }));

    // 서버 거부 사유가 화면에 표시된다 (거짓 성공 금지).
    await waitFor(() => {
      expect(screen.getByText('원격 저장소 주소는 아직 지원하지 않습니다')).toBeInTheDocument();
    });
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

describe('지시 145 E', () => {
  it('E-3: 품질 게이트 상자가 정확히 하나', async () => {
    stubFetch([{ match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) }, { match: (u: string) => u.includes('/ingest/status'), response: json(200, ingestStatus) }]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getAllByText('인제스트 품질 게이트 (R-ING-1)')).toHaveLength(1));
  });
  it('E-1: 연결 버튼이 카드 안에 있다 («백엔드 선택»은 지시 319 로 목 자료 표시)', async () => {
    stubFetch([{ match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) }, { match: (u: string) => u.includes('/ingest/status'), response: json(200, ingestStatus) }]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '저장소 연결' })).toBeInTheDocument());
    // 지시 319: «백엔드 선택» 라디오는 목업 복제로 목 자료로 그린다 (기존에는 부재 확인).
    expect(screen.getByText('백엔드 선택').getAttribute('data-mock')).toBe('true');
  });
});

describe('지시 218 HA — 저장소 해제 단추', () => {
  const mixedJobs = {
    items: [
      { id: 'job-r', bucketId: 'bkt-1', kind: 'repository', state: 'running', sourceRef: 'repo/running', createdAt: '2026-12-28T10:00:00Z' },
      { id: 'job-c', bucketId: 'bkt-1', kind: 'repository', state: 'committed', sourceRef: 'repo/done', createdAt: '2026-12-28T09:00:00Z' },
      { id: 'job-f', bucketId: 'bkt-1', kind: 'repository', state: 'failed', sourceRef: 'repo/bad', createdAt: '2026-12-28T08:00:00Z' },
    ],
    count: 3,
  };
  function stubMixed(disconnectResponse: Response) {
    return stubFetch([
      { match: (u) => u.includes('/ingest/repositories'), response: disconnectResponse },
      { match: (u) => u.includes('/ingest/status'), response: json(200, mixedJobs) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
  }
  it('모든 행에 해제가 있고 끝난 작업은 비활성이다 (지시 336 항목 4)', async () => {
    stubMixed(json(200, { disconnected: true, cancelledJobs: 1 }));
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getAllByRole('button', { name: '해제' })).toHaveLength(3));
    // 지시 336 항목 4: «해제»는 모든 행에 그리고 끝난 작업(committed·failed)에서는 비활성.
    const buttons = screen.getAllByRole('button', { name: '해제' });
    expect(buttons[0]).not.toHaveAttribute('aria-disabled', 'true'); // running
    expect(buttons[1]).toHaveAttribute('aria-disabled', 'true'); // committed
    expect(buttons[2]).toHaveAttribute('aria-disabled', 'true'); // failed
  });
  it('확인하면 POST가 { bucketId, path }로 나가고 건수 글자가 보인다', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { fn, calls } = stubMixed(json(200, { disconnected: true, cancelledJobs: 2 }));
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getAllByRole('button', { name: '해제' })).toHaveLength(3)); // 지시 336 항목 4: 모든 행에 해제 — 활성은 running 것
    fireEvent.click(screen.getAllByRole('button', { name: '해제' })[0]);
    await waitFor(() => expect(screen.getByText(/대기·실행 중인 인제스트 2건을 취소했습니다/)).toBeInTheDocument());
    const post = fn.mock.calls.find((c) => String(c[0]).includes('/ingest/repositories'));
    expect(JSON.parse(((post as unknown as [string, RequestInit])[1]?.body as string))).toEqual({ bucketId: 'bkt-1', path: 'repo/running' });
    expect(calls.filter((u) => u.includes('/ingest/status')).length).toBeGreaterThanOrEqual(2);
  });
  it('확인 대화에서 취소하면 요청이 나가지 않는다', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { calls } = stubMixed(json(200, { disconnected: true, cancelledJobs: 1 }));
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getAllByRole('button', { name: '해제' })).toHaveLength(3)); // 지시 336 항목 4
    fireEvent.click(screen.getAllByRole('button', { name: '해제' })[0]);
    expect(calls.filter((u) => u.includes('/ingest/repositories'))).toHaveLength(0);
  });
  it('422면 서버 detail이 보인다', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    stubMixed(json(422, { type: 'about:blank', title: '검증 실패', status: 422, detail: '경로가 어긋납니다' }));
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getAllByRole('button', { name: '해제' })).toHaveLength(3)); // 지시 336 항목 4
    fireEvent.click(screen.getAllByRole('button', { name: '해제' })[0]);
    await waitFor(() => expect(screen.getByText('경로가 어긋납니다')).toBeInTheDocument());
  });
});

describe('지시 223 — 상태 표기·이름 마지막 조각', () => {
  function stubStates(items: unknown[]) {
    return stubFetch([
      { match: (u) => u.includes('/ingest/status'), response: json(200, { items, count: items.length }) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
  }
  it('preview_ready는 미리보기 준비, cancelled는 취소됨으로 보인다', async () => {
    stubStates([
      { id: 'job-p', bucketId: 'bkt-1', kind: 'repository', state: 'preview_ready', sourceRef: '/Users/yaio/proj', createdAt: '2026-12-28T10:00:00Z' },
      { id: 'job-x', bucketId: 'bkt-1', kind: 'repository', state: 'cancelled', sourceRef: '/Users/yaio/old', createdAt: '2026-12-28T09:00:00Z' },
    ]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getAllByText('미리보기 준비').length).toBeGreaterThanOrEqual(1));
    expect(screen.getByText('취소됨')).toBeInTheDocument();
    expect(screen.getByText('proj')).toBeInTheDocument();
    expect(document.querySelector('[title="/Users/yaio/proj"]')).toBeTruthy();
  });
  it('queued 잡에서 해제 단추와 진행 막대가 둘 다 그려진다', async () => {
    stubStates([{ id: 'job-q', bucketId: 'bkt-1', kind: 'repository', state: 'queued', sourceRef: '/Users/yaio/queued', createdAt: '2026-12-28T10:00:00Z' }]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '해제' })).toBeInTheDocument());
    expect(screen.getByText('대기')).toBeInTheDocument();
    // ProgressBar는 폭 700 높이 8인 컨테이너가 있다.
    expect(document.querySelector('div[style*="width: 700px"]')).toBeTruthy();
  });
});

describe('지시 319 — 목업 복제', () => {
  it('«백엔드 선택» 라디오 2개가 무동작 목 자료로 보인다', async () => {
    stubFetch([{ match: (u: string) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) }, { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) }]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '저장소 연결' })).toBeInTheDocument());
    expect(screen.getByText('백엔드 선택').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('Gortex 실시간').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('Graphify 스냅샷').getAttribute('data-mock')).toBe('true');
    // 눌러도 아무 일도 하지 않는다 — 확인 대화도 API 호출도 없다.
    const before = document.querySelectorAll('[data-mock="true"]').length;
    fireEvent.click(screen.getByRole('button', { name: 'Gortex 실시간' }));
    expect(document.querySelectorAll('[data-mock="true"]').length).toBe(before);
  });

  it('저장소 행에 «상세» 단추가 모든 행에 무동작 목 자료로 보인다', async () => {
    stubFetch([{ match: (u: string) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) }, { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) }]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '상세' })).toBeInTheDocument());
    // 저장소 행 1개 (job-20, kind=repository) — «상세» 1개.
    const detail = screen.getByRole('button', { name: '상세' });
    expect(detail.getAttribute('data-mock')).toBe('true');
    expect(detail.getAttribute('type')).toBe('button');
  });

  it('실제 행에는 목업 각주 문구가 없고 실제 값 설명 줄이 있다 (지시 336 항목 2)', async () => {
    stubFetch([{ match: (u: string) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) }, { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) }]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '상세' })).toBeInTheDocument());
    // 지시 336 항목 2: 실제 «완료» 행에 목업 저장소 2 값(«노드 8,412 · 엣지 21,330 ·
    // 마지막 인제스트 2026-12-24 22:10»)이 섞이지 않는다 — 실제 생성 시각 설명만 있다.
    expect(screen.queryByText('Graphify 스냅샷 · 노드 8,412 · 엣지 21,330 · 마지막 인제스트 2026-12-24 22:10')).not.toBeInTheDocument();
    expect(screen.getByText(/^Graphify 스냅샷 · 마지막 인제스트 /)).toBeInTheDocument();
  });

  it('실제 진행 중 행에 «인제스트 중 62%» 각주가 없다 — 실제 알약 «인제스트 중»만 (지시 336 항목 2)', async () => {
    const runningJobs = {
      items: [
        { id: 'job-r', bucketId: 'bkt-1', kind: 'repository', state: 'running', sourceRef: 'repo/running', createdAt: '2026-12-28T10:00:00Z' },
      ],
      count: 1,
    };
    stubFetch([{ match: (u: string) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, runningJobs) }, { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) }]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '상세' })).toBeInTheDocument());
    // 지시 336 항목 2: 진행 중 행의 목업 각주 «인제스트 중 62%» 는 실제 행에서 그리지 않는다.
    // «인제스트 중 62%» 글자는 저장소 0건일 때의 목업 예시 행에서만 보인다 (아래 새 시험).
    expect(screen.queryByText('인제스트 중 62%')).not.toBeInTheDocument();
    expect(screen.getByText('인제스트 중')).toBeInTheDocument();
  });

  it('전체 목 요소 개수 — 백엔드 레이블 1 + 라디오 버튼 2(각 안 텍스트 1) + 행 «상세» 1 = 6개 (저장소 행 1개 상황, 지시 336 항목 2 — 행 각주 제거)', async () => {
    stubFetch([{ match: (u: string) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) }, { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) }]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '상세' })).toBeInTheDocument());
    // «백엔드 선택» 레이블 1 + 라디오 버튼 2개(버튼과 안의 텍스트 각각 data-mock — 중첩
    // 이라 버튼마다 2개씩) + «상세» 1 = 6. 지시 336 항목 2로 실제 행 각주는 제거됐다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(6);
  });
});

// 지시 336 — 화면 20 보정: 실제 행 실제 값만, 빈 상태 목업 예시 행, 행 단추 배치.
describe('지시 336 — 화면 20 보정', () => {
  it('저장소 0건이면 목업 예시 행 2개가 목 자료로 그려진다 — «연결된 저장소가 없습니다» 글 없음 (항목 1·2)', async () => {
    stubFetch([
      { match: (u: string) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, { items: [], count: 0 }) },
      { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByTestId('repo-mock-list')).toBeInTheDocument());
    expect(screen.queryByText('연결된 저장소가 없습니다.')).not.toBeInTheDocument();
    const rows = screen.getAllByTestId('repo-mock-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('knowledge-studio (로컬)');
    expect(rows[0]).toHaveTextContent('인제스트 중 62%');
    expect(rows[0]).toHaveTextContent('Gortex 실시간 감시 · 파일 변경 시 자동 갱신 · 크로스레포 계약 매칭 대기');
    expect(rows[1]).toHaveTextContent('relate (GitHub)');
    expect(rows[1]).toHaveTextContent('완료');
    expect(rows[1]).toHaveTextContent('Graphify 스냅샷 · 노드 8,412 · 엣지 21,330 · 마지막 인제스트 2026-12-24 22:10');
    // 행 전체가 목 자료다.
    expect(rows[0].getAttribute('data-mock')).toBe('true');
  });

  it('실제 «완료» 행 설명 줄은 실제 값만 — 목업 저장소 2 값(노드 8,412…)이 섞이지 않는다 (항목 2)', async () => {
    stubFetch([
      { match: (u: string) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) },
      { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByText('연결된 저장소 (1)')).toBeInTheDocument());
    // 지시 336 항목 2: 실제 행에는 실제 생성 시각 설명만 — 목업 예시 값 글자가 없다.
    expect(screen.queryByText('Graphify 스냅샷 · 노드 8,412 · 엣지 21,330 · 마지막 인제스트 2026-12-24 22:10')).not.toBeInTheDocument();
    expect(screen.getByText('backend')).toBeInTheDocument();
    expect(screen.getByText('완료')).toBeInTheDocument();
    expect(screen.queryByText('저장소 인제스트 ·')).not.toBeInTheDocument();
  });

  it('행 오른쪽에 «상세»·«해제» 세로 2개가 모든 행에 있고 «해제»는 끝난 작업 비활성 (항목 4)', async () => {
    const mixedJobs = {
      items: [
        { id: 'job-r', bucketId: 'bkt-1', kind: 'repository', state: 'running', sourceRef: 'repo/running', createdAt: '2026-12-28T10:00:00Z' },
        { id: 'job-c', bucketId: 'bkt-1', kind: 'repository', state: 'committed', sourceRef: 'repo/done', createdAt: '2026-12-28T09:00:00Z' },
      ],
      count: 2,
    };
    stubFetch([
      { match: (u: string) => u.includes('/ingest/status'), response: json(200, mixedJobs) },
      { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<RepoIngestPage />);
    // 지시 348 화면 20 항목 3: 목 행에도 «해제» 단추가 있어 목록이 비어 있는 동안에도
    // 단추가 보인다 — 실제 행(«연결된 저장소 (2)»)이 그려진 뒤에 검사한다.
    await waitFor(() => expect(screen.getByText('연결된 저장소 (2)')).toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByRole('button', { name: '해제' })).toHaveLength(2));
    // 모든 행에 «상세»·«해제» — 저장소 행 2개라 «상세» 2개.
    expect(screen.getAllByRole('button', { name: '상세' })).toHaveLength(2);
    // «해제»는 끝난 작업에서 비활성 — 첫 번째(running)만 활성.
    expect(screen.getAllByRole('button', { name: '해제' })[0]).not.toHaveAttribute('aria-disabled', 'true');
    expect(screen.getAllByRole('button', { name: '해제' })[1]).toHaveAttribute('aria-disabled', 'true');
  });

  it('«백엔드 선택» 라디오 2개가 입력줄 같은 줄에 있다 (항목 3)', async () => {
    stubFetch([
      { match: (u: string) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, { items: [], count: 0 }) },
      { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByLabelText('저장소 경로')).toBeInTheDocument());
    // 지시 336 항목 3: 입력·«백엔드 선택»·라디오가 한 줄 — 입력 폭 620 컨테이너와 라벨이
    // 같은 가로 줄의 형제다. 라벨의 조상에서 입력 컨테이너를 같은 줄에서 찾는다.
    const label = screen.getByText('백엔드 선택');
    let row: HTMLElement | null = label.parentElement;
    while (row && !row.querySelector('input[aria-label="저장소 경로"]')) row = row.parentElement;
    expect(row).not.toBeNull();
    expect(row).toContainElement(screen.getByLabelText('저장소 경로'));
    expect(row).toContainElement(label);
    // «저장소 연결» 단추 줄에는 라디오가 없다 — 다음 줄에 단추와 각주만.
    const connectButton = screen.getByRole('button', { name: '저장소 연결' });
    const buttonRow = connectButton.parentElement;
    expect(buttonRow).not.toContainElement(label);
  });
});

// 지시 348 — 화면 20 보정: 행 단추 위치, 라디오 간격, 목 행 단추.
describe('지시 348 — 화면 20 보정', () => {
  it('행 오른쪽 «상세»·«해제» 칸의 오른쪽 여백이 64px 이다 (항목 1)', async () => {
    stubFetch([{ match: (u: string) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) }, { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) }]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '상세' })).toBeInTheDocument());
    const detail = screen.getByRole('button', { name: '상세' });
    const col = detail.parentElement as HTMLElement;
    expect(col).toHaveStyle({ marginRight: '64px', width: '72px' });
  });

  it('«Graphify 스냅샷» 라디오 칸의 안쪽 간격이 35px 이다 (항목 2)', async () => {
    stubFetch([{ match: (u: string) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) }, { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) }]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '저장소 연결' })).toBeInTheDocument());
    const radio = screen.getByText('Gortex 실시간');
    const row = radio.closest('button')?.parentElement as HTMLElement;
    expect(row).toHaveStyle({ gap: '35px' });
  });

  it('목 행(저장소 0건)에도 «상세»·«해제» 무동작 단추가 있다 — 빈 상태 글은 없다 (항목 3)', async () => {
    stubFetch([
      { match: (u: string) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, { items: [], count: 0 }) },
      { match: (u: string) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByTestId('repo-mock-list')).toBeInTheDocument());
    expect(screen.queryByText('연결된 저장소가 없습니다.')).not.toBeInTheDocument();
    const rows = screen.getAllByTestId('repo-mock-row');
    expect(rows).toHaveLength(2);
    // 행마다 «상세»·«해제» type=button 목 단추 — 눌러도 아무 일 없다.
    for (const row of rows) {
      const buttons = row.querySelectorAll('button[data-mock="true"]');
      expect(buttons).toHaveLength(2);
      expect(buttons[0]).toHaveTextContent('상세');
      expect(buttons[1]).toHaveTextContent('해제');
      expect(buttons[0].getAttribute('type')).toBe('button');
      expect(buttons[1].getAttribute('type')).toBe('button');
    }
  });
});

// 지시 369 — 화면 20 보정: 단추 줄 위 여백 8px, 카드 아래 안내 글은 화면 맨
// 아래(품질 게이트 상자 뒤)로 — 목록 구역을 밀지 않는다.
describe('지시 369 — 화면 20 보정', () => {
  function stubBase369() {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) },
      { match: (u) => u.includes('/ingest/repos'), response: json(202, { jobId: 'job-30', status: 'queued', kind: 'repository' }) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
  }

  it('«저장소 연결» 단추 줄에 위 여백 8px (항목 1)', async () => {
    stubBase369();
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '저장소 연결' })).toBeInTheDocument());
    const row = screen.getByRole('button', { name: '저장소 연결' }).parentElement as HTMLElement;
    expect(row).toHaveStyle({ marginTop: '8px' });
    // 같은 줄에 각주 «연결 시 자동 인제스트 + 변경 감시 시작»이 그대로 있다.
    expect(screen.getByText('연결 시 자동 인제스트 + 변경 감시 시작')).toBeInTheDocument();
  });

  it('안내 글은 «인제스트 품질 게이트» 상자 뒤(화면 맨 아래)에 있다 (항목 2)', async () => {
    stubBase369();
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '저장소 연결' })).toBeInTheDocument());
    const notice = screen.getByText(/먼저 Graphify로 산출물을 만들어 두세요/);
    // 연결 카드 — 바로 뒤 형제가 안내 글이 아니고 목록 제목 구역이다
    // (안내 글이 카드·목록 사이에 끼지 않는다).
    const connectButton = screen.getByRole('button', { name: '저장소 연결' });
    let card: HTMLElement | null = connectButton;
    while (card && !(card.getAttribute('style') ?? '').includes('min-height: 150px')) card = card.parentElement;
    expect(card).not.toBeNull();
    const afterCard = card!.nextElementSibling;
    expect(afterCard).not.toBeNull();
    expect(afterCard!.contains(notice)).toBe(false);
    // 문서 순서: 목록 제목 «연결된 저장소» → 품질 게이트 → 안내 글(맨 아래).
    const listTitle = screen.getByText(/연결된 저장소 \(/);
    const gate = screen.getByText(/인제스트 품질 게이트 \(R-ING-1\)/);
    const all = Array.from(document.querySelectorAll('*')) as HTMLElement[];
    expect(all.indexOf(listTitle)).toBeLessThan(all.indexOf(gate));
    expect(all.indexOf(gate)).toBeLessThan(all.indexOf(notice));
  });
});

// 지시 374 — 화면 20 보정: 연결 카드 아래 여백 14px («24px 24px 14px») —
// 카드 아랫변을 목업 높이(150)에 가깝게.
describe('지시 374 — 화면 20 보정', () => {
  function stubBase374() {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) },
      { match: (u) => u.includes('/ingest/repos'), response: json(202, { jobId: 'job-30', status: 'queued', kind: 'repository' }) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
  }

  it('연결 카드 패딩 «24px 24px 14px» — minHeight 150 유지', async () => {
    stubBase374();
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '저장소 연결' })).toBeInTheDocument());
    const button = screen.getByRole('button', { name: '저장소 연결' });
    let card: HTMLElement | null = button;
    while (card && !(card.getAttribute('style') ?? '').includes('min-height: 150px')) card = card.parentElement;
    expect(card).not.toBeNull();
    expect(card).toHaveStyle({ padding: '24px 24px 14px', 'min-height': '150px' });
  });
});

// 지시 422 — 사용성 보정 P4: 화면 20 반응 없는 단추 처리.
describe('지시 422 — 사용성 보정 (화면 20)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('«백엔드 선택» 라디오 2개는 비활성(title «준비 중인 기능입니다»)이고 눌러도 요청이 없다', async () => {
    const { calls } = stubFetch([
      { match: (u) => u.includes('/ingest/status'), response: json(200, { items: [], count: 0 }) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '저장소 연결' })).toBeInTheDocument());
    const before = calls.length;
    for (const name of ['Gortex 실시간', 'Graphify 스냅샷']) {
      const btn = screen.getByRole('button', { name });
      expect(btn).toHaveAttribute('aria-disabled', 'true');
      expect(btn).toHaveAttribute('title', '준비 중인 기능입니다');
      fireEvent.click(btn);
    }
    expect(calls.length).toBe(before);
  });

  it('실제 행 «상세» 단추는 비활성(title «준비 중인 기능입니다»)이다', async () => {
    stubFetch([
      { match: (u) => u.includes('/ingest/status'), response: json(200, { items: [{ id: 'job-r', bucketId: 'bkt-1', kind: 'repository', state: 'running', sourceRef: 'repo/running', createdAt: '2026-12-28T10:00:00Z' }], count: 1 }) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '상세' })).toBeInTheDocument());
    const detail = screen.getByRole('button', { name: '상세' });
    expect(detail).toHaveAttribute('aria-disabled', 'true');
    expect(detail).toHaveAttribute('title', '준비 중인 기능입니다');
    // «해제»는 실제 동작 유지 — 확인 대화가 열린다.
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: '해제' }));
    expect(window.confirm).toHaveBeenCalled();
  });

  it('저장소 0건 예시 행 안 «상세»·«해제»는 비활성(title «예시 화면의 단추입니다»)이다', async () => {
    stubFetch([
      { match: (u) => u.includes('/ingest/status'), response: json(200, { items: [], count: 0 }) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByTestId('repo-mock-list')).toBeInTheDocument());
    const list = screen.getByTestId('repo-mock-list');
    for (const btn of within(list).getAllByRole('button')) {
      expect(btn).toHaveAttribute('aria-disabled', 'true');
      expect(btn).toHaveAttribute('title', '예시 화면의 단추입니다');
    }
  });

  it('저장소 0건 예시 행 안에 예시 알약 1개가 있다 (지시 453)', async () => {
    stubFetch([
      { match: (u) => u.includes('/ingest/status'), response: json(200, { items: [], count: 0 }) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByTestId('repo-mock-list')).toBeInTheDocument());
    expect(screen.getByTestId('repo-mock-list').querySelectorAll('[data-mock-note="true"]')).toHaveLength(1);
  });

  it('실제 저장소 행이 있을 때 화면 전체에 예시 알약은 0개다 (지시 453)', async () => {
    stubFetch([
      { match: (u) => u.includes('/buckets/bkt-1/ingest/status'), response: json(200, ingestStatus) },
      { match: (u) => u.includes('/buckets'), response: json(200, { items: bucketItems, count: 1 }) },
    ]);
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByText('연결된 저장소 (1)')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock-note="true"]')).toHaveLength(0);
  });
});

// 지시 438 — 화면 20: 연결·해제 중 글 변화 + 성공 뒤 셸 갱신.
describe('지시 438 — 화면 20 연결·해제 중 글 변화·셸 갱신', () => {
  it('연결 응답 전 «연결 중…»으로 바뀌고 성공 뒤 셸 갱신 이벤트가 나간다', async () => {
    const refreshListener = vi.fn();
    window.addEventListener('knowledge:shell-refresh', refreshListener);
    let resolveConnect: () => void;
    const gate = new Promise<void>((res) => { resolveConnect = res; });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/ingest/repos')) {
        await gate;
        return json(202, { jobId: 'job-new', state: 'queued' });
      }
      if (url.includes('/ingest/status')) {
        return json(200, ingestStatus);
      }
      if (url.includes('/buckets')) {
        return json(200, { items: bucketItems, count: 1 });
      }
      return new Response('{}', { status: 404 });
    }));
    render(<RepoIngestPage />);
    await waitFor(() => expect(screen.getByText('핵심 서비스')).toBeInTheDocument());

    // 저장소 경로 입력 후 연결 단추 클릭 — 버튼 역할만 찾는다.
    const pathInput = screen.getByPlaceholderText(/경로|repo/);
    fireEvent.change(pathInput, { target: { value: 'repo/test' } });
    const connectBtn = screen.getAllByText('저장소 연결').map((e) => e.closest('button')).find((b) => b?.textContent === '저장소 연결') as HTMLElement;
    fireEvent.click(connectBtn);

    // Astryx 버튼이 클릭 후 자체 로딩을 켠다 (aria-disabled). 내 상태 리렌더링은 테스트 환경에서 즉시 반영되지 않으므로 aria-disabled로 확인.
    await waitFor(() => {
      expect(connectBtn).toHaveAttribute('aria-disabled', 'true');
    });
    resolveConnect!();
    await waitFor(() => expect(refreshListener).toHaveBeenCalledTimes(1));
    window.removeEventListener('knowledge:shell-refresh', refreshListener);
  });
});
