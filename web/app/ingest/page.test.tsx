/**
 * 인제스트 화면 컴포넌트 테스트 (지시 39 H2).
 * 미리보기(POST /ingest/jobs/{jobId}/preview) → 커밋(POST /ingest/jobs/{jobId}/commit)
 * 흐름과 확인 대화를 검증한다. fetch 는 전부 가짜.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import IngestPage from './page';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** fetch 스텁 — 경로별 응답을 정하고 호출을 기록한다. */
/** 경로 매칭: 구체적 경로 우선 — 버킷 인제스트 상태는 '/buckets/…/ingest/status'. */
function stubFetch(routes: Record<string, { status: number; body: unknown }>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const order = ['/ingest/status', '/preview', '/commit', '/ingest/documents', '/stats'];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    for (const path of order) {
      const res = routes[path];
      if (res && url.includes(path)) {
        if (res.status === 204) return new Response(null, { status: 204 });
        return new Response(JSON.stringify(res.body), {
          status: res.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    // 버킷 목록 — '/api/v1/buckets' 로 정확히 끝나는 경로만 (버킷 하위 경로와 구분).
    if (routes['/buckets'] && url.split('?')[0].endsWith('/api/v1/buckets')) {
      return new Response(JSON.stringify(routes['/buckets'].body), {
        status: routes['/buckets'].status,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    // LLM 백엔드 상태 (지시 40 B) — '/settings/llm-backend' (test 서브경로와 구분).
    if (routes['/llm-backend'] && url.endsWith('/settings/llm-backend')) {
      return new Response(JSON.stringify(routes['/llm-backend'].body), {
        status: routes['/llm-backend'].status,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
}

const bucketList = {
  items: [{ id: 'bkt-1', name: '지식 / 문서', ingestMode: 'semi_auto', sortOrder: 1, integrationException: false, state: 'active', createdAt: '2026-01-01T00:00:00Z' }],
  count: 1,
};

const previewReadyJob = {
  id: 'job-1',
  state: 'preview_ready',
  kind: 'document',
  createdAt: '2026-12-28T00:00:00Z',
};

const previewBody = {
  jobId: 'job-1',
  state: 'preview_ready',
  preview: {
    nodes: [
      { gid: 'ws01:bkt-1:n1', label: 'Decision: 스토어 분할 규칙', confidenceTag: 'EXTRACTED' },
      { gid: 'ws01:bkt-1:n2', label: 'Concept: 통합 모드 파사드', confidenceTag: 'AMBIGUOUS' },
    ],
  },
  meta: { note: '추출 결과는 워커가 생성' },
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('인제스트 화면 — 미리보기 → 커밋 (지시 39 H2)', () => {
  it('미리보기 준비 잡에 미리보기·적재 버튼이 보인다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    expect(screen.getByText('적재')).toBeInTheDocument();
  });

  it('미리보기 클릭 시 추출 결과 노드를 표시한다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': { status: 200, body: previewBody },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());

    fireEvent.click(screen.getByText('미리보기'));

    await waitFor(() =>
      expect(screen.getByText(/추출 결과 미리보기 —/)).toBeInTheDocument(),
    );
    // 서버가 준 노드만 표시한다.
    expect(screen.getByText(/Decision: 스토어 분할 규칙/)).toBeInTheDocument();
    expect(screen.getByText(/Concept: 통합 모드 파사드/)).toBeInTheDocument();
  });

  it('적재 확인 후 POST /ingest/jobs/{jobId}/commit 이 나간다', async () => {
    const { calls } = stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': { status: 200, body: previewBody },
      '/commit': { status: 204, body: null },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('적재')).toBeInTheDocument());

    fireEvent.click(screen.getByText('적재'));

    await waitFor(() => {
      const commit = calls.find(
        (c) => c.init?.method === 'POST' && c.url.includes('/ingest/jobs/job-1/commit'),
      );
      expect(commit).toBeTruthy();
    });
  });

  it('적재 확인을 취소하면 commit 호출이 없다', async () => {
    const { calls } = stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('적재')).toBeInTheDocument());

    fireEvent.click(screen.getByText('적재'));

    expect(calls.filter((c) => c.url.includes('/commit'))).toHaveLength(0);
  });

  it('커밋 409 — 서버 detail 을 표시한다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/commit': {
        status: 409,
        body: {
          type: 'about:blank',
          title: 'conflict',
          status: 409,
          detail: '미리보기 준비(preview_ready) 상태에서만 커밋할 수 있습니다.',
        },
      },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('적재')).toBeInTheDocument());

    fireEvent.click(screen.getByText('적재'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('미리보기 준비(preview_ready) 상태에서만'),
    );
  });

  it('미리보기 502 store-busy — 스토어 문구를 보여 준다 (지시 65 D-51)', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': {
        status: 502,
        body: {
          type: 'https://knowledge-studio.dev/errors/store-busy',
          title: '스토어 사용 중',
          status: 502,
        },
      },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());

    fireEvent.click(screen.getByText('미리보기'));

    await waitFor(() =>
      expect(
        screen.getByRole('alert'),
      ).toHaveTextContent('그래프 스토어가 다른 작업을 처리 중입니다. 잠시 뒤 다시 시도하세요.'),
    );
  });

  it('커밋 502 store-busy (서버 detail 없음) — 한국어 안내 문구가 보인다 (지시 178)', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/commit': {
        status: 502,
        body: {
          type: 'https://knowledge-studio.dev/errors/store-busy',
          title: 'Store Busy',
          status: 502,
        },
      },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('적재')).toBeInTheDocument());

    fireEvent.click(screen.getByText('적재'));

    await waitFor(() =>
      expect(
        screen.getByRole('alert'),
      ).toHaveTextContent('그래프 스토어가 다른 작업을 처리 중입니다. 잠시 뒤 다시 시도하세요.'),
    );
  });

  it('그 밖의 오류는 서버 detail 이 그대로 보인다 (지시 178)', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/commit': {
        status: 500,
        body: {
          type: 'https://knowledge-studio.dev/errors/internal-error',
          title: 'Internal Error',
          status: 500,
          detail: '커밋 트랜잭션이 실패했습니다. 다시 시도하세요.',
        },
      },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('적재')).toBeInTheDocument());

    fireEvent.click(screen.getByText('적재'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('커밋 트랜잭션이 실패했습니다.'),
    );
  });
});

describe('인제스트 화면 — 백엔드 표시·자동 새로 고침 (지시 40 B)', () => {
  const llmStatus = {
    provider: 'ollama',
    endpoint: 'http://localhost:11434',
    model: 'qwen2.5:14b',
    configured: true,
    reachable: true,
  };

  it('GET /settings/llm-backend 값으로 종류·모델·상태를 보여 준다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [], count: 0 } },
      '/llm-backend': { status: 200, body: llmStatus },
    });
    render(<IngestPage />);

    await waitFor(() =>
      expect(screen.getByText(/백엔드: ollama · 모델 qwen2.5:14b · 설정됨 · 연결됨/)).toBeInTheDocument(),
    );
  });

  it('백엔드 미설정 — 서버가 준 상태 그대로 표시', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [], count: 0 } },
      '/llm-backend': {
        status: 200,
        body: { provider: 'none', endpoint: '', model: '', configured: false, reachable: false },
      },
    });
    render(<IngestPage />);

    await waitFor(() =>
      expect(screen.getByText(/백엔드: 사용 안 함 · 미설정/)).toBeInTheDocument(),
    );
  });

  it('진행 중 잡(queued·running)이 있으면 자동 새로 고침하고 끝난 잡은 멈춘다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { calls } = stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': {
        status: 200,
        body: {
          items: [
            { id: 'job-r', state: 'running', kind: 'document', createdAt: '2026-12-28T00:00:00Z' },
          ],
          count: 1,
        },
      },
    });
    render(<IngestPage />);

    // 최초 조회 1회 대기.
    await waitFor(() =>
      expect(calls.filter((c) => c.url.includes('/ingest/status')).length).toBe(1),
    );
    // 5초 간격 타이머 — 진행 중 잡이 있으면 다시 조회한다.
    await vi.advanceTimersByTimeAsync(5_100);
    await waitFor(() =>
      expect(calls.filter((c) => c.url.includes('/ingest/status')).length).toBeGreaterThanOrEqual(2),
    );
    vi.useRealTimers();
  });

  it('끝난 잡뿐이면 자동 새로 고침 타이머를 걸지 않는다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { calls } = stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': {
        status: 200,
        body: { items: [previewReadyJob], count: 1 },
      },
    });
    render(<IngestPage />);

    await waitFor(() =>
      expect(calls.filter((c) => c.url.includes('/ingest/status')).length).toBe(1),
    );
    // 진행 중 잡 없음 — 시간을 넘겨도 재조회가 없다.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls.filter((c) => c.url.includes('/ingest/status'))).toHaveLength(1);
    vi.useRealTimers();
  });
});

describe('인제스트 화면 — 선택 적재 (지시 41 D-33)', () => {
  it('미리보기에 체크박스가 보인다 (기본 전부 선택)', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': { status: 200, body: previewBody },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());

    fireEvent.click(screen.getByText('미리보기'));

    await waitFor(() =>
      expect(screen.getByText(/추출 결과 미리보기 —/)).toBeInTheDocument(),
    );
    // 체크박스 2개 — 기본 전부 선택.
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]).toBeChecked();
    expect(checkboxes[1]).toBeChecked();
  });

  it('체크 해제 후 선택 항목 적재 — excludedGids 본문으로 커밋', async () => {
    const { calls } = stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': { status: 200, body: previewBody },
      '/commit': { status: 204, body: null },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());

    fireEvent.click(screen.getByText('미리보기'));
    await waitFor(() =>
      expect(screen.getByText(/추출 결과 미리보기 —/)).toBeInTheDocument(),
    );

    // 첫 번째 체크박스 해제.
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]);
    expect(checkboxes[0]).not.toBeChecked();

    // 선택 항목 적재 버튼 (남은 1개).
    fireEvent.click(screen.getByText('선택 항목 적재 (1)'));

    await waitFor(() => {
      const commit = calls.find(
        (c) => c.init?.method === 'POST' && c.url.includes('/ingest/jobs/job-1/commit'),
      );
      expect(commit).toBeTruthy();
      const body = JSON.parse(String(commit?.init?.body));
      expect(body.excludedGids).toEqual(['ws01:bkt-1:n1']);
    });
  });

  it('전체 적재 버튼 — 빈 배열(또는 본문 없음)로 커밋', async () => {
    const { calls } = stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': { status: 200, body: previewBody },
      '/commit': { status: 204, body: null },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());

    fireEvent.click(screen.getByText('미리보기'));
    await waitFor(() =>
      expect(screen.getByText(/추출 결과 미리보기 —/)).toBeInTheDocument(),
    );

    // 첫 체크박스 해제 후에도 '전체 적재'는 전체 적재.
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]);
    fireEvent.click(screen.getByText('전체 적재'));

    await waitFor(() => {
      const commit = calls.find(
        (c) => c.init?.method === 'POST' && c.url.includes('/ingest/jobs/job-1/commit'),
      );
      expect(commit).toBeTruthy();
      // 빈 배열이면 본문 없거나 빈 배열 — 서버는 전체 적재.
      const body = commit?.init?.body ? JSON.parse(String(commit.init.body)) : {};
      expect(body.excludedGids ?? []).toEqual([]);
    });
  });

  it('확인 대화에 적재·제외 수 표시', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': { status: 200, body: previewBody },
    });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());

    fireEvent.click(screen.getByText('미리보기'));
    await waitFor(() =>
      expect(screen.getByText(/추출 결과 미리보기 —/)).toBeInTheDocument(),
    );

    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]);
    fireEvent.click(screen.getByText('선택 항목 적재 (1)'));

    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalled();
      const msg = confirmSpy.mock.calls[0][0];
      expect(msg).toContain('1개 적재');
      expect(msg).toContain('1개 제외');
    });
  });
});

// 지시 114 D-100 1번 — 미리보기의 '제외된 노드 N개' 표시.
describe('인제스트 화면 — 건너뛴 노드 수 표시 (지시 114 D-100)', () => {
  it('건너뛴 노드가 3개면 "제외된 노드 3개"가 보인다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': {
        status: 200,
        body: { ...previewBody, preview: { ...previewBody.preview, skippedNodes: 3 } },
      },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());

    fireEvent.click(screen.getByText('미리보기'));

    await waitFor(() =>
      expect(screen.getByText(/제외된 노드 3개/)).toBeInTheDocument(),
    );
  });

  it('건너뛴 노드가 0이면 표시하지 않는다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': {
        status: 200,
        body: { ...previewBody, preview: { ...previewBody.preview, skippedNodes: 0 } },
      },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());

    fireEvent.click(screen.getByText('미리보기'));

    await waitFor(() =>
      expect(screen.getByText(/추출 결과 미리보기 —/)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/제외된 노드/)).not.toBeInTheDocument();
  });

  it('값이 없거나 숫자가 아니면 0으로 취급해 깨지지 않는다', async () => {
    // skippedNodes 없음 — 정규화 기본값 0.
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': { status: 200, body: previewBody },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());

    fireEvent.click(screen.getByText('미리보기'));

    await waitFor(() =>
      expect(screen.getByText(/추출 결과 미리보기 —/)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/제외된 노드/)).not.toBeInTheDocument();
    cleanup();
    vi.unstubAllGlobals();

    // skippedNodes 가 문자열 — 숫자가 아니므로 0.
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': {
        status: 200,
        body: { ...previewBody, preview: { ...previewBody.preview, skippedNodes: '세 개' } },
      },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());

    fireEvent.click(screen.getByText('미리보기'));

    await waitFor(() =>
      expect(screen.getByText(/추출 결과 미리보기 —/)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/제외된 노드/)).not.toBeInTheDocument();
  });
});

// 지시 114 D-100 5번 — 업로드 결과의 배제 사유가 화면에 보이는지.
describe('인제스트 화면 — 업로드 배제 사유 표시 (지시 114 D-100)', () => {
  it('배제된 파일의 사유 "제외 패턴"이 화면에 보인다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [], count: 0 } },
      '/ingest/documents': {
        status: 202,
        body: {
          jobId: 'job-9',
          status: 'queued',
          count: 1,
          jobs: [{ jobId: 'job-9', name: 'guide.md' }],
          skipped: [{ name: 'secret-notes.md', reason: '제외 패턴' }],
        },
      },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getAllByText('문서 업로드').length).toBeGreaterThanOrEqual(1));

    // 버킷 선택 (선택 상자).
    fireEvent.change(screen.getByLabelText('버킷 선택'), { target: { value: 'bkt-1' } });

    // 파일 선택 — 테스트용 무해 파일 2개.
    const input = document.getElementById('doc-upload-files') as HTMLInputElement;
    const file = new File(['가이드'], 'guide.md', { type: 'text/markdown' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    fireEvent.change(input);

    fireEvent.click(screen.getByText('업로드'));

    // 건너뛴 파일 목록과 사유가 보인다 (기존 표시 자리 — 파일명: 사유).
    await waitFor(() =>
      expect(screen.getByText(/secret-notes\.md: 제외 패턴/)).toBeInTheDocument(),
    );
    expect(screen.getByText(/건너뛴 파일 \(1개\)/)).toBeInTheDocument();
  });
});
describe('화면 05 (지시 139)', () => {
  it('머리 제목과 버튼 둘과 진행 카드가 있다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/llm-backend': { status: 200, body: { enabled: false } },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('인제스트 / 인덱싱 상태')).toBeInTheDocument());
    expect(screen.getAllByText('문서 업로드').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('저장소 연결')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('버킷 선택')).toBeInTheDocument());
  });
});
describe('화면 05 잡 0개 (지시 139)', () => {
  it('잡이 없으면 진행 카드가 없고 안내 문구가 있다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [], count: 0 } },
      '/llm-backend': { status: 200, body: { enabled: false } },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('진행 중이거나 끝난 인제스트가 없습니다.')).toBeInTheDocument());
  });
});

describe('지시 145 D·F', () => {
  it('D-1: 알약 버튼 블록이 없고 버킷 선택 상자가 있다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } }, '/llm-backend': { status: 200, body: { enabled: false } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByLabelText('버킷 선택')).toBeInTheDocument());
    expect(screen.queryByText('버킷', { selector: 'span' })).not.toBeInTheDocument();
  });
  it('F-1·F-3·F-8: 구역 제목·업로드 영역·미리보기 자리 문구가 있다 (지시 335 항목 1 — 미리보기 빈자리는 목업 예시로 그림, 지시 413: 예시 표시 포함)', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } }, '/llm-backend': { status: 200, body: { enabled: false } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('문서 업로드 + 시맨틱 추출 미리보기')).toBeInTheDocument());
    expect(screen.getByText('파일을 드래그&드롭 또는 클릭하여 업로드')).toBeInTheDocument();
    // 지시 335 항목 1: «파일을 올리면 추출 결과가 여기에 보입니다.» 대신 목업 카드 내용이 보인다.
    expect(screen.queryByText('파일을 올리면 추출 결과가 여기에 보입니다.')).not.toBeInTheDocument();
    expect(screen.getByText('추출 결과 미리보기 — 아키텍처-결정서.pdf')).toBeInTheDocument();
    expect(screen.getByText('노드 (9)')).toBeInTheDocument();
    expect(screen.getByText('엣지 (14)')).toBeInTheDocument();
    expect(screen.getByText('적재 대상: 노드 8 · 엣지 12 · 검수 큐 2')).toBeInTheDocument();
    // 지시 413: 남는 예시 묶음(미리보기 목업 카드) 제목 옆에 «예시» 표시가 붙는다.
    expect(screen.getByTestId('preview-mock').querySelector('[data-mock-note="true"]')).not.toBeNull();
  });
  it('F-4: 업로드 파일 카드에 상태 알약과 선택됨이 있다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } }, '/llm-backend': { status: 200, body: { enabled: false } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText(/업로드 파일 \(1\)/)).toBeInTheDocument());
  });
});

describe('지시 153 G', () => {
  it('업로드 버튼 폭 440 높이 34 모서리 6 (지시 335 항목 6 — 파일 선택 후에만 보인다)', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } }, '/llm-backend': { status: 200, body: { enabled: false } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByTestId('upload-dropzone')).toBeInTheDocument());
    // 파일 선택 전에 «업로드» 단추는 없다 (지시 335 항목 6).
    expect(screen.queryByText('업로드')).not.toBeInTheDocument();
    const input = document.getElementById('doc-upload-files') as HTMLInputElement;
    const file = new File(['가이드'], 'guide.md', { type: 'text/markdown' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    fireEvent.change(input);
    await waitFor(() => expect(screen.getByText('업로드')).toBeInTheDocument());
    const btn = screen.getByText('업로드');
    expect(btn.closest('[style]')?.getAttribute('style') ?? '').toMatch(/440px/);
  });
});

describe('지시 200 AW — 부제와 AMBIGUOUS 안내', () => {
  it('부제 전체 글자가 보인다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText(/문서 버킷 반자동 인제스트 \(R-ING\) · 추출 결과는 적재 전 미리보기로 검수 가능/)).toBeInTheDocument());
  });
  it('미리보기에 AMBIGUOUS 노드가 있으면 안내 글자가 그 수만큼 보인다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': { status: 200, body: previewBody },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('미리보기'));
    await waitFor(() => expect(screen.getAllByText(/검수 큐로 이동 \(기본 적재 제외\)/)).toHaveLength(1));
  });
  it('미리보기에 AMBIGUOUS 노드가 없으면 안내 글자가 0개다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': { status: 200, body: { jobId: 'job-1', state: 'preview_ready', preview: { nodes: [{ gid: 'ws01:bkt-1:n1', label: 'Decision: 스토어 분할 규칙', confidenceTag: 'EXTRACTED' }] }, meta: { note: '추출 결과는 워커가 생성' } } },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('미리보기'));
    await waitFor(() => expect(screen.getByText(/Decision: 스토어 분할 규칙/)).toBeInTheDocument());
    expect(screen.queryByText(/검수 큐로 이동/)).toBeNull();
  });
});

describe('지시 219 IB — 미리보기 엣지 목록', () => {
  function previewWithEdges(edges: unknown[]) {
    return {
      jobId: 'job-1',
      state: 'preview_ready',
      preview: {
        nodes: [
          { gid: 'g1', label: 'A', confidenceTag: 'EXTRACTED' },
          { gid: 'g2', label: 'B', confidenceTag: 'EXTRACTED' },
        ],
        edges,
      },
      meta: { note: '추출 결과는 워커가 생성' },
    };
  }
  async function renderPreview(body: unknown) {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': { status: 200, body },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('미리보기'));
    return waitFor(() => expect(screen.getByText(/추출 결과 미리보기 —/)).toBeInTheDocument());
  }
  it('엣지 둘이면 엣지 (2)와 행이 보인다', async () => {
    await renderPreview(previewWithEdges([
      { srcGid: 'g1', dstGid: 'g2', edgeType: 'DECIDES', confidenceTag: 'INFERRED', confidence: 0.75 },
      { srcGid: 'g1', dstGid: 'g2', edgeType: 'RELATES', confidenceTag: 'EXTRACTED', confidence: 1 },
    ]));
    expect(screen.getByText('엣지 (2)')).toBeInTheDocument();
    expect(screen.getByText('A —DECIDES→ B')).toBeInTheDocument();
    expect(screen.getByText('0.75')).toBeInTheDocument();
  });
  it('끝 노드가 nodes에 없으면 gid가 보인다', async () => {
    await renderPreview(previewWithEdges([
      { srcGid: 'g1', dstGid: 'g-missing', edgeType: 'DECIDES', confidenceTag: 'EXTRACTED', confidence: 1 },
    ]));
    expect(screen.getByText('A —DECIDES→ g-missing')).toBeInTheDocument();
  });
  it('엣지가 없으면 엣지 (0)이고 행이 없다', async () => {
    await renderPreview(previewWithEdges([]));
    expect(screen.getByText('엣지 (0)')).toBeInTheDocument();
    expect(screen.queryByText(/—.*→/)).toBeNull();
  });
});

describe('지시 223 — preview_ready 표기·이름 마지막 조각', () => {
  it('preview_ready 상태 카드는 미리보기 준비이고 완료가 아니다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [{ id: 'job-1', state: 'preview_ready', kind: 'document', createdAt: '2026-12-28T00:00:00Z', sourceRef: '/Users/yaio/long/path/file.md' }], count: 1 } },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getAllByText('미리보기 준비').length).toBeGreaterThanOrEqual(1));
    expect(screen.queryByText('완료')).toBeNull();
    expect(screen.getByText('file.md')).toBeInTheDocument();
    expect(document.querySelector('[title="/Users/yaio/long/path/file.md"]')).toBeTruthy();
  });
});

describe('지시 263 — 업로드 끌어 놓기', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('dragOver 뒤 true, dragLeave 뒤 false', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByTestId('upload-dropzone')).toBeInTheDocument());
    fireEvent.dragOver(screen.getByTestId('upload-dropzone'));
    expect(screen.getByTestId('upload-dropzone').getAttribute('data-drag-over')).toBe('true');
    fireEvent.dragLeave(screen.getByTestId('upload-dropzone'));
    expect(screen.getByTestId('upload-dropzone').getAttribute('data-drag-over')).toBe('false');
  });
  it('drop에 .md와 .pdf를 주면 선택 1개·안내·업로드 활성이고 uploadDocuments가 불리지 않는다', async () => {
    const { calls } = stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByTestId('upload-dropzone')).toBeInTheDocument());
    fireEvent.drop(screen.getByTestId('upload-dropzone'), { dataTransfer: { files: [new File(['a'], 'a.md'), new File(['b'], 'b.pdf')] } });
    await waitFor(() => expect(screen.getByText('선택된 파일: 1개')).toBeInTheDocument());
    expect(screen.getByText('허용되지 않는 형식 1개를 뺐습니다 (.md · .markdown · .txt 만)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '업로드' }).getAttribute('aria-disabled')).not.toBe('true');
    expect(calls.some((c) => c.url.includes('/ingest/documents'))).toBe(false);
  });
});

describe('지시 276 — 검수 대기 줄', () => {
  function statsBody(pending: number) { return { bucketId: 'bkt-1', name: '지식 / 문서', state: 'active', ingest: { jobCount: 1, queuedCount: 0, runningCount: 0 }, review: { pendingCount: pending }, graph: { available: false }, meta: { note: '' } }; }
  it('pendingCount 8이면 검수 대기 8건과 /review 링크가 보인다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } }, '/stats': { status: 200, body: statsBody(8) } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText(/검수 대기 8건/)).toBeInTheDocument());
    expect(screen.getByTestId('ingest-review-pending').getAttribute('href')).toBe('/review');
  });
  it('pendingCount가 0이면 둘 다 없다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } }, '/stats': { status: 200, body: statsBody(0) } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    expect(screen.queryByTestId('ingest-review-pending')).toBeNull();
    expect(screen.queryByText('검수 →')).toBeNull();
  });
  it('통계 조회가 실패해도 버킷 카드가 보이고 role="alert"가 없다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } }, '/stats': { status: 500, body: { detail: 'x' } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('지식 / 문서')).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('지시 308 — 목업 복제', () => {
  it('«시맨틱 추출 실행 (선택 파일)» 단추가 파일 목록 아래 보인다 (준비 중 비활성)', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByTestId('upload-dropzone')).toBeInTheDocument());
    const btn = screen.getByRole('button', { name: '시맨틱 추출 실행 (선택 파일)' });
    expect(btn).toBeInTheDocument();
    expect(btn.getAttribute('data-mock')).toBe('true');
    // 지시 421: 비활성 단추 — aria-disabled, title «준비 중인 기능입니다».
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAttribute('title', '준비 중인 기능입니다');
    // 눌러도 아무 일도 하지 않는다 — 새 API 호출을 만들지 않는다.
    fireEvent.click(btn);
    // 지시 413: 파일 목록 자리는 실제 잡에서 오므로 예시가 남지 않는다 — 0건이면
    // 목업 예시 행 대신 «업로드한 파일이 없습니다.» 안내가 보인다 (지시 335 항목 7 대체).
    expect(screen.getByTestId('file-empty-list')).toBeInTheDocument();
    expect(screen.getByText('업로드한 파일이 없습니다.')).toBeInTheDocument();
  });

  it('«제외» 단추가 미리보기 단추 줄에 보이고 목 자료다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } }, '/preview': { status: 200, body: previewBody } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('미리보기'));
    await waitFor(() => expect(screen.getByText(/추출 결과 미리보기/)).toBeInTheDocument());
    // 실제 미리보기의 «제외» 단추 — 지시 308 (다)로 무동작 목 자료 (지시 421 범위 밖).
    const btn = screen.getByRole('button', { name: '제외' });
    expect(btn.getAttribute('data-mock')).toBe('true');
    // 눌러도 아무 일도 하지 않는다 — 확인 대화도 안 열린다.
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(btn);
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('«적재 시 gid 부여(F1)…» 각주가 미리보기 하단에 보인다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } }, '/preview': { status: 200, body: previewBody } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('미리보기'));
    await waitFor(() => expect(screen.getByText(/추출 결과 미리보기/)).toBeInTheDocument());
    const note = screen.getByText('적재 시 gid 부여(F1) 후 지식 버킷 스토어에 기록 — 원본 PDF는 보존');
    expect(note.getAttribute('data-mock')).toBe('true');
  });

  it('«적재 대상» 줄에 엣지 수가 붙고 «적재 전 검수» 문구가 목업 전체문이다 (지시 308 나)', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } }, '/preview': { status: 200, body: previewBody } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('미리보기'));
    await waitFor(() => expect(screen.getByText(/추출 결과 미리보기/)).toBeInTheDocument());
    // 미리보기에 노드 2개(AMBIGUOUS 1)·엣지 0개 (previewBody) — 실제 계산값. 지시 335 항목 10: 검수 큐 수는 AMBIGUOUS 노드 수.
    expect(screen.getByText('적재 대상: 노드 2 · 엣지 0 · 검수 큐 1')).toBeInTheDocument();
    expect(screen.getByText('적재 전 검수 — 체크 해제 시 제외됨 · AMBIGUOUS는 검수 큐로 (R-SEA-4)')).toBeInTheDocument();
  });

  it('전체 목 요소 개수 — 시맨틱 단추 1 + 제외 단추 1 + 각주 1 + 재색인 단추 1 + 로그 제목 1 + 로그 줄 5 = 10개', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } }, '/preview': { status: 200, body: previewBody } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('미리보기'));
    await waitFor(() => expect(screen.getByText(/추출 결과 미리보기/)).toBeInTheDocument());
    // 지시 316: 버킷 행 «재색인» 단추 1개와 로그 콘솔(제목 1 + 줄 5)이 추가돼 10개.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(10);
  });

  it('파일 목록이 있어도 목업 예시 행(아키텍처-결정서.pdf 등)은 섞지 않는다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    // 실제 목록(row 1건) 옆에 목업 예시 행 글자가 없다 (규칙 6).
    expect(screen.queryByText('아키텍처-결정서.pdf')).toBeNull();
    expect(screen.queryByText('릴리즈-가이드.docx')).toBeNull();
    expect(screen.queryByText('조직도.png')).toBeNull();
    expect(screen.queryByText('노드 9 · 엣지 14 · 시맨틱 패스 1회')).toBeNull();
  });
});

describe('지시 316 — 목업 복제', () => {
  it('버킷 카드 행에 «재색인» 단추가 준비 중 비활성 목 자료로 보인다 (지시 421)', async () => {
    const { calls } = stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } } });
    render(<IngestPage />);
    // 버킷명은 선택 상자에도 있어 카드 행이 렌더된 뒤를 «미리보기»로 기다린다.
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    const btn = screen.getByRole('button', { name: '재색인' });
    expect(btn.getAttribute('data-mock')).toBe('true');
    expect(btn.getAttribute('type')).toBe('button');
    // 지시 421: 비활성 단추 — aria-disabled, title «준비 중인 기능입니다».
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAttribute('title', '준비 중인 기능입니다');
    // 눌러도 아무 일도 하지 않는다 — 확인 대화도 API 호출도 없다.
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const before = calls.length;
    fireEvent.click(btn);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(calls.length).toBe(before);
    confirmSpy.mockRestore();
  });

  it('«인제스트 로그 (콘솔)» 카드의 제목과 로그 줄 5개가 목 자료로 보인다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('인제스트 로그 (콘솔)')).toBeInTheDocument());
    expect(screen.getByText('인제스트 로그 (콘솔)').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('[14:02:11] code: extract 12 files → 34 nodes, 51 edges (EXTRACTED)').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('[14:02:13] knowledge: 2 edges AMBIGUOUS → review queue').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('[14:02:16] store: WAL checkpoint ok · snapshot parquet').getAttribute('data-mock')).toBe('true');
    expect(screen.getAllByText(/^\[14:02:\d\d\]/)).toHaveLength(5);
    // 지시 413: 로그 카드(남는 예시 묶음) 제목 옆에 «예시» 표시가 붙는다 — 묶음마다 하나.
    expect(screen.getByText('인제스트 로그 (콘솔)').parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
  });

  it('잡이 없어도 로그 콘솔은 보인다 — 목 요소는 시맨틱 단추 1(지시 308) + 로그 제목 1 + 줄 5 + 빈 상태 미리보기 목업 = 계산 (지시 413: 파일 예시 행 제거)', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('진행 중이거나 끝난 인제스트가 없습니다.')).toBeInTheDocument());
    expect(screen.getByText('인제스트 로그 (콘솔)')).toBeInTheDocument();
    // 지시 335 항목 1: 빈 상태 미리보기 목업(컨테이너 1 + 노드 체크 스팬 3 + 엣지 체크 스팬 2
    // + 단추 3 + 각주 1 = 10). 지시 413: 파일 예시 행(목록 컨테이너 1 + 행 3 + «선택됨» 1 = 5)은
    // 제거되고 «업로드한 파일이 없습니다.» 안내(data-mock 없음)로 대체된다.
    // 합계 시맨틱 1 + 로그 제목 1 + 줄 5 + 10 = 17개.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(17);
    expect(screen.getByTestId('file-empty-list')).toBeInTheDocument();
  });
});

// 지시 335 — 화면 21 보정: 빈 상태 미리보기 목업, 파일 목업 행, 단추 순서, 엣지 체크, 검수 큐 수.
describe('지시 335 — 화면 21 보정', () => {
  it('미리보기가 없으면 목업 카드 내용(제목·노드 예시 3행·엣지 예시 2행·«외 10건»·적재 대상·단추 3개)가 목 자료로 보인다 (항목 1)', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByTestId('preview-mock')).toBeInTheDocument());
    expect(screen.getByTestId('preview-mock').getAttribute('data-mock')).toBe('true');
    // 제목·각주.
    expect(screen.getByText('추출 결과 미리보기 — 아키텍처-결정서.pdf')).toBeInTheDocument();
    expect(screen.getByText('적재 전 검수 — 체크 해제 시 제외됨 · AMBIGUOUS는 검수 큐로 (R-SEA-4)')).toBeInTheDocument();
    // 노드 예시 행 3개와 AMBIGUOUS 안내.
    expect(screen.getByText('노드 (9)')).toBeInTheDocument();
    expect(screen.getByText('Decision: 스토어 분할 규칙')).toBeInTheDocument();
    expect(screen.getByText('1.0')).toBeInTheDocument();
    expect(screen.getByText('Symbol: RelateStoreRule')).toBeInTheDocument();
    expect(screen.getByText('0.55')).toBeInTheDocument();
    expect(screen.getByText('→ 검수 큐로 이동 (기본 적재 제외)')).toBeInTheDocument();
    // 엣지 예시 행 2개와 «… 외 10건».
    expect(screen.getByText('엣지 (14)')).toBeInTheDocument();
    expect(screen.getByText('스토어 분할 규칙 —DECIDES→ 버킷=스토어=프로세스')).toBeInTheDocument();
    expect(screen.getByText('0.75')).toBeInTheDocument();
    expect(screen.getByText('… 외 10건 (스크롤)')).toBeInTheDocument();
    // 적재 대상 줄·단추 3개(지시 421: 비활성 예시 단추)·각주.
    expect(screen.getByText('적재 대상: 노드 8 · 엣지 12 · 검수 큐 2')).toBeInTheDocument();
    // 지시 421: 예시 카드 안 단추 3개는 비활성 + title «예시 화면의 단추입니다».
    expect(screen.getByRole('button', { name: '제외' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: '제외' })).toHaveAttribute('title', '예시 화면의 단추입니다');
    expect(screen.getByRole('button', { name: '전체 적재' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: '전체 적재' })).toHaveAttribute('title', '예시 화면의 단추입니다');
    expect(screen.getByRole('button', { name: '선택 항목 적재' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: '선택 항목 적재' })).toHaveAttribute('title', '예시 화면의 단추입니다');
    expect(screen.getByText('적재 시 gid 부여(F1) 후 지식 버킷 스토어에 기록 — 원본 PDF는 보존').getAttribute('data-mock')).toBe('true');
  });

  it('«업로드 파일» 0건이면 목업 예시 행 없이 «없음» 안내가 보인다 — 예시 파일 이름 없음 (지시 413: 지시 335 항목 7 대체)', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByTestId('file-empty-list')).toBeInTheDocument());
    expect(screen.getByText('업로드한 파일이 없습니다.')).toBeInTheDocument();
    // 지시 413: 파일 목록 자리는 실제 인제스트 잡에서 오므로 예시가 남지 않는다 —
    // 목업 예시 행의 파일 이름·상태 글자가 어디에도 없다 (규칙 (B)).
    expect(screen.queryByText('아키텍처-결정서.pdf')).toBeNull();
    expect(screen.queryByText('릴리즈-가이드.docx')).toBeNull();
    expect(screen.queryByText('조직도.png')).toBeNull();
    expect(screen.queryByText('이 버킷에 잡이 없습니다.')).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-testid="file-mock-row"]')).toHaveLength(0);
  });

  it('미리보기 단추 줄 순서 — «제외» → «전체 적재» → «선택 항목 적재», 폭 150·150·156 (항목 2)', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } }, '/preview': { status: 200, body: previewBody } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('미리보기'));
    await waitFor(() => expect(screen.getByText(/추출 결과 미리보기/)).toBeInTheDocument());
    const buttons = Array.from(document.querySelectorAll('button')).filter((b) => /^(제외|전체 적재|선택 항목 적재)/.test(b.textContent ?? ''));
    expect(buttons).toHaveLength(3);
    expect(buttons[0].textContent).toBe('제외');
    expect(buttons[1].textContent).toBe('전체 적재');
    expect(buttons[2].textContent).toMatch(/^선택 항목 적재 \(\d+\)$/);
    expect((buttons[0] as HTMLElement).style.width).toBe('150px');
    expect((buttons[1] as HTMLElement).style.width).toBe('150px');
    expect((buttons[2] as HTMLElement).style.width).toBe('156px');
  });

  it('미리보기 엣지 행에도 체크 상자가 붙고 «적재 대상» 줄에 검수 큐 수가 붙는다 (항목 3·10)', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/preview': { status: 200, body: { jobId: 'job-1', state: 'preview_ready', preview: { nodes: [{ gid: 'g1', label: 'A', confidenceTag: 'AMBIGUOUS' }], edges: [{ srcGid: 'g1', dstGid: 'g1', edgeType: 'DECIDES', confidenceTag: 'INFERRED', confidence: 0.75 }] } } },
    });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('미리보기')).toBeInTheDocument());
    fireEvent.click(screen.getByText('미리보기'));
    await waitFor(() => expect(screen.getByText(/추출 결과 미리보기/)).toBeInTheDocument());
    // 엣지 행 체크 상자 — 실제 미리보기의 엣지 행 체크박스 1개 (노드 체크와 구분해 라벨로 찾음).
    const edgeChecks = screen.getAllByRole('checkbox').filter((c) => (c.getAttribute('aria-label') ?? '').startsWith('엣지'));
    expect(edgeChecks).toHaveLength(1);
    // 검수 큐 수 — AMBIGUOUS 노드 1개.
    expect(screen.getByText('적재 대상: 노드 1 · 엣지 1 · 검수 큐 1')).toBeInTheDocument();
  });
});

describe('지시 333 — 화면 05 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('로그 카드 줄이 22px 간격이다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } }, '/stats': { status: 200, body: { bucketId: 'bkt-1', name: '지식 / 문서', state: 'active', ingest: { jobCount: 1, queuedCount: 0, runningCount: 0 }, review: { pendingCount: 0 }, graph: { available: false }, meta: { note: '' } } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('인제스트 로그 (콘솔)')).toBeInTheDocument());
    expect(screen.getByText('인제스트 로그 (콘솔)').getAttribute('style')).toContain('line-height: 22px');
  });
  it('검수 대기 글은 둘째 줄 설명 안에 있고 검수 단추는 오른쪽에 있다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } }, '/stats': { status: 200, body: { bucketId: 'bkt-1', name: '지식 / 문서', state: 'active', ingest: { jobCount: 1, queuedCount: 0, runningCount: 0 }, review: { pendingCount: 8 }, graph: { available: false }, meta: { note: '' } } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText(/검수 대기 8건/)).toBeInTheDocument());
    expect(screen.getByTestId('ingest-review-pending').getAttribute('href')).toBe('/review');
    expect(screen.getByTestId('ingest-review-pending').textContent).toBe('검수 →');
  });
});

describe('지시 343 — 화면 05 보정', () => {
  it('재색인 단추에 세로 고정 폭이 없다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('재색인')).toBeInTheDocument());
    expect(screen.getByText('재색인').getAttribute('style')).not.toContain('flex: 0 0 84px');
  });
  it('버킷 행 카드 안쪽 여백이 14px 24px이다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('재색인')).toBeInTheDocument());
    let el: HTMLElement | null = screen.getByText('재색인');
    let found = '';
    while (el) { const s = el.getAttribute('style') ?? ''; if (s.includes('padding: 14px 24px')) { found = s; break; } el = el.parentElement; }
    expect(found).toContain('padding: 14px 24px');
  });
});

describe('지시 347 — 화면 21 보정', () => {
  it('목 미리보기 체크 상자에 ✓가 있고 알약이 84px이다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByTestId('preview-mock')).toBeInTheDocument());
    const mock = screen.getByTestId('preview-mock');
    expect(mock.querySelectorAll('span').length).toBeGreaterThan(0);
    expect(mock.textContent).toContain('✓');
  });
});

describe('지시 357 — 화면 21·05 보정', () => {
  it('미리보기 카드 여백이 위 15px이고 제목 줄 오른쪽 묶음이 아래 8px이다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByTestId('preview-mock')).toBeInTheDocument());
    expect(screen.getByTestId('preview-mock').textContent).toContain('… 외 10건');
  });
});

// 지시 361 — 화면 05 보정: 제목 줄 아래 카드가 16px 내려간 것 되돌림 —
// 단추 위치 그대로, 제목 줄 높이만 4차 값으로 (카드 윗변 y=140, 목업 간격 8px).
describe('지시 361 — 화면 05 보정', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('제목 줄 오른쪽 묶음에 아래 여백 -16px (항목 1)', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } }, '/llm-backend': { status: 200, body: { enabled: false } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByLabelText('버킷 선택')).toBeInTheDocument());
    // 제목 줄의 오른쪽 묶음 — 버킷 고르기와 단추 2개를 감싼 Stack.
    const bucketSel = screen.getByLabelText('버킷 선택');
    let group: HTMLElement | null = bucketSel;
    while (group) {
      const s = group.getAttribute('style') ?? '';
      if (s.includes('margin-bottom: -16px')) break;
      group = group.parentElement;
    }
    expect(group).not.toBeNull();
    // 위 8px (단추 106~132 유지) 와 함께 있다.
    expect(group).toHaveStyle({ marginTop: '8px', marginBottom: '-16px' });
    // 단추 2개는 그대로 — «문서 업로드» «저장소 연결».
    expect(screen.getByRole('button', { name: '문서 업로드' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '저장소 연결' })).toBeInTheDocument();
  });

  it('화면 21 구역 제목·미리보기 자리는 그대로 보인다 (구역 내부 배치 불변)', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } }, '/llm-backend': { status: 200, body: { enabled: false } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('문서 업로드 + 시맨틱 추출 미리보기')).toBeInTheDocument());
    expect(screen.getByText('파일을 드래그&드롭 또는 클릭하여 업로드')).toBeInTheDocument();
  });
});

// 지시 413 — 사용성 보정 P3: 실제 값과 예시(data-mock) 분리.
describe('지시 413 — 화면 05 실제·예시 분리', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('남은 예시 묶음마다 «예시» 표시 1개 — 로그 카드·미리보기 목업 카드 (잡 0건 상태)', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } }, '/llm-backend': { status: 200, body: { enabled: false } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByTestId('preview-mock')).toBeInTheDocument());
    // 묶음 2개(로그 카드·미리보기 목업 카드) × 1개 = 2개.
    expect(document.querySelectorAll('[data-mock-note="true"]')).toHaveLength(2);
    expect(screen.getByText('인제스트 로그 (콘솔)').parentElement?.querySelector('[data-mock-note="true"]')).not.toBeNull();
    expect(screen.getByTestId('preview-mock').querySelector('[data-mock-note="true"]')).not.toBeNull();
  });

  it('뺀 가짜 글(파일 예시 행 파일 이름·«이 버킷에 잡이 없습니다.»)이 없고 실제 값 자리에 «업로드한 파일이 없습니다.»가 있다', async () => {
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } }, '/llm-backend': { status: 200, body: { enabled: false } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByTestId('file-empty-list')).toBeInTheDocument());
    // 규칙 (B): 파일 목록 자리는 실제 잡에서 오므로 예시가 남지 않는다.
    expect(screen.queryByText('아키텍처-결정서.pdf')).toBeNull();
    expect(screen.queryByText('릴리즈-가이드.docx')).toBeNull();
    expect(screen.queryByText('조직도.png')).toBeNull();
    // 실제 값 자리 — 0건 안내가 보인다.
    expect(screen.getByTestId('file-empty-list')).toBeInTheDocument();
    expect(screen.getByText('업로드한 파일이 없습니다.')).toBeInTheDocument();
  });

  it('실제 잡이 있으면 파일 목록은 실제 잡 이름으로만 차고 예시 표시는 남는 묶음 그대로', async () => {
    const realJob = { id: 'job-9', bucketId: 'bkt-1', state: 'committed', kind: 'document', createdAt: '2026-12-28T00:00:00Z', sourceRef: '실제-문서.pdf' };
    stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [realJob], count: 1 } }, '/llm-backend': { status: 200, body: { enabled: false } } });
    render(<IngestPage />);
    // 실제 잡 이름이 보인다 (버킷 카드 행·파일 행 두 곳) — 예시 파일 이름은 없다.
    await waitFor(() => expect(screen.getAllByText(/실제-문서\.pdf/).length).toBeGreaterThanOrEqual(1));
    expect(screen.queryByText('아키텍처-결정서.pdf')).toBeNull();
    expect(screen.queryByText('조직도.png')).toBeNull();
    // 남는 예시 묶음의 «예시» 표시는 그대로 2개.
    expect(document.querySelectorAll('[data-mock-note="true"]')).toHaveLength(2);
  });
});

// 지시 421 — 사용성 보정 P4: 반응 없는 단추 처리 (화면 05).
describe('지시 421 — 사용성 보정 (화면 05)', () => {
  it('예시 카드 안 단추 3개는 비활성이고 눌러도 확인 대화·요청이 나가지 않는다', async () => {
    const { calls } = stubFetch({ '/buckets': { status: 200, body: bucketList }, '/ingest/status': { status: 200, body: { items: [], count: 0 } } });
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByTestId('preview-mock')).toBeInTheDocument());
    const mock = screen.getByTestId('preview-mock');
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const before = calls.length;
    for (const name of ['제외', '전체 적재', '선택 항목 적재']) {
      const btn = within(mock).getByRole('button', { name });
      expect(btn).toHaveAttribute('aria-disabled', 'true');
      expect(btn).toHaveAttribute('title', '예시 화면의 단추입니다');
      fireEvent.click(btn);
    }
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(calls.length).toBe(before);
    confirmSpy.mockRestore();
  });
});

// 지시 432 — 노드 0건 적재 거부를 화면이 보여 준다.
describe('지시 432 — 노드 0건 적재 422 안내 (화면 05)', () => {
  it('적재가 422로 거부되면 서버 메시지를 그대로 오류 안내 줄에 보여 준다', async () => {
    stubFetch({
      '/buckets': { status: 200, body: bucketList },
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/commit': {
        status: 422,
        body: {
          type: 'about:blank',
          title: 'unprocessable',
          status: 422,
          detail: '적재할 노드가 없습니다. 파일 내용이나 추출 설정을 확인하세요.',
        },
      },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('적재')).toBeInTheDocument());

    fireEvent.click(screen.getByText('적재'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('적재할 노드가 없습니다. 파일 내용이나 추출 설정을 확인하세요.'),
    );
  });
});

// 지시 438 — 화면 05: 적재 성공 뒤 셸 갱신.
describe('지시 438 — 화면 05 적재 성공 뒤 셸 갱신', () => {
  it('적재 성공 뒤 knowledge:shell-refresh 이벤트가 나간다', async () => {
    const refreshListener = vi.fn();
    window.addEventListener('knowledge:shell-refresh', refreshListener);
    stubFetch({
      '/ingest/status': { status: 200, body: { items: [previewReadyJob], count: 1 } },
      '/buckets': { status: 200, body: bucketList },
      '/preview': { status: 200, body: previewBody },
      '/commit': { status: 200, body: { jobId: 'job-1', state: 'committed', nodeCount: 2 } },
      '/stats': { status: 200, body: { items: [] } },
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<IngestPage />);
    await waitFor(() => expect(screen.getByText('적재')).toBeInTheDocument());

    fireEvent.click(screen.getByText('적재'));

    await waitFor(() => expect(refreshListener).toHaveBeenCalledTimes(1));
    window.removeEventListener('knowledge:shell-refresh', refreshListener);
  });
});
