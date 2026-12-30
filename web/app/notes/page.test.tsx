/**
 * 노트 화면 컴포넌트 테스트 (지시 61 B2).
 * 목록·본문·저장·생성과 재색인 폴링 안내(지시 61 D-47)를 검증한다.
 * fetch는 전부 가짜 — 실제 서버·네트워크 호출 금지. 기존 화면 테스트의 방식
 * (스토어·인제스트 테스트)을 그대로 따른다.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatDateTime } from '@/src/lib/datetime';

import NotesPage from './page';
import { fatalErrors, watchUnhandledErrors } from '@/src/test-utils/unhandled';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

/** 재색인 응답 — POST /notes/{id}/reindex는 202와 jobId를 준다. */
const REINDEX_BODY = { jobId: 'job-1', status: 'queued' };

/**
 * fetch 스텁 — 경로별 응답을 정하고 호출(method+url)을 기록한다.
 * 구체적 경로를 먼저 맞춘다: 재색인 > 잡 단건 > 노트 단건 > 노트 목록 > 버킷 목록.
 * override가 있으면 호출 전에 먼저 시도한다 (테스트별 특수 응답 — 지시 61 B2).
 */
function stubFetch(
  job: { state: string; errorDetail?: string },
  override?: (url: string, init?: RequestInit) => Response | null,
) {
  const calls: Array<{ url: string; method: string }> = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET' });
    const overridden = override?.(url, init);
    if (overridden) return overridden;
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    if (url.includes('/reindex')) return json(REINDEX_BODY, 202);
    if (url.includes('/ingest/jobs/')) {
      return json({
        id: 'job-1',
        state: job.state,
        ...(job.errorDetail ? { errorDetail: job.errorDetail } : {}),
        kind: 'note',
        createdAt: '2026-12-28T00:00:00Z',
      });
    }
    if (url.split('?')[0].endsWith('/api/v1/notes') && init?.method === 'POST') {
      return json(
        { id: 'note-2', bucketId: 'bkt-1', title: '새 노트', path: 'notes/note-2.md', sizeBytes: 0, updatedAt: '2026-12-28T00:00:00Z' },
        201,
      );
    }
    if (url.includes('/notes/') && init?.method === 'PUT') {
      return json({ id: 'note-1', saved: true });
    }
    if (url.includes('/notes/note-1')) {
      return json({
        id: 'note-1',
        bucketId: 'bkt-1',
        title: '테스트 노트',
        path: 'notes/note-1.md',
        sizeBytes: 123,
        body: '# 테스트\n본문입니다.',
        updatedAt: '2026-12-28T00:00:00Z',
      });
    }
    if (url.includes('/notes')) {
      return json({
        items: [
          { id: 'note-1', bucketId: 'bkt-1', title: '테스트 노트', path: 'notes/note-1.md', sizeBytes: 123, updatedAt: '2026-12-28T00:00:00Z' },
        ],
        count: 1,
      });
    }
    if (url.split('?')[0].endsWith('/api/v1/buckets')) {
      return json({
        items: [
          { id: 'bkt-1', name: '지식', ingestMode: 'semi_auto', sortOrder: 1, integrationException: false, state: 'active', createdAt: '2026-01-01T00:00:00Z' },
        ],
        count: 1,
      });
    }
    return json({ type: 'about:blank', title: 'NotFound', status: 404 }, 404);
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
}

/** 노트를 열어 편집기까지 연다. */
async function openEditor() {
  await waitFor(() => expect(screen.getByText('테스트 노트')).toBeInTheDocument());
  fireEvent.click(screen.getByText('테스트 노트'));
  await waitFor(() => expect(screen.getByLabelText('본문 (마크다운)')).toBeInTheDocument());
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('노트 화면 기본 기능', () => {
  it('버킷·노트 목록을 표시한다', async () => {
    stubFetch({ state: 'queued' });
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('지식')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('테스트 노트')).toBeInTheDocument());
  });

  it('노트를 선택하면 본문을 표시한다', async () => {
    stubFetch({ state: 'queued' });
    render(<NotesPage />);
    await openEditor();
    // 지시 61: 마크다운 본문은 줄바꿈을 유지한다 (TextArea).
    expect(screen.getByLabelText('본문 (마크다운)')).toHaveValue('# 테스트\n본문입니다.');
  });

  it('본문을 바꾸고 저장하면 PUT /notes/{id}가 나간다', async () => {
    const { calls } = stubFetch({ state: 'queued' });
    render(<NotesPage />);
    await openEditor();
    fireEvent.change(screen.getByLabelText('본문 (마크다운)'), { target: { value: '# 수정' } });
    const saveButton = () => screen.getByText('저장').closest('button');
    await waitFor(() => expect(saveButton()?.getAttribute('aria-disabled')).not.toBe('true'));
    fireEvent.click(screen.getByText('저장'));
    await waitFor(() => expect(screen.getByText('저장했습니다.')).toBeInTheDocument());
    const put = calls.find((c) => c.method === 'PUT' && c.url.includes('/notes/note-1'));
    expect(put).toBeTruthy();
  });

  it('새 노트를 생성하면 POST /notes가 나간다', async () => {
    const { calls } = stubFetch({ state: 'queued' });
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: '+ 새 노트' })).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: '+ 새 노트' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '+ 새 노트' }));
    await waitFor(() => expect(screen.getByLabelText('노트 제목')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('노트 제목'), { target: { value: '새 노트' } });
    const createButton = () => screen.getByText('생성').closest('button');
    await waitFor(() => expect(createButton()?.getAttribute('aria-disabled')).not.toBe('true'));
    fireEvent.click(screen.getByText('생성'));
    await waitFor(() => expect(screen.getByText('노트를 생성했습니다.')).toBeInTheDocument());
    const post = calls.find((c) => c.method === 'POST' && c.url.split('?')[0].endsWith('/api/v1/notes'));
    expect(post).toBeTruthy();
  });

  it('빈 목록(버킷·노트 없음)에서도 죽지 않고 목업 예시 행과 목 편집 영역을 보인다', async () => {
    stubFetch({ state: 'queued' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ items: [], count: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    const watch = watchUnhandledErrors();
    render(<NotesPage />);
    // 지시 334 3: «이 버킷에 노트가 없습니다.» 글은 목업에 없어 그리지 않는다 —
    // 대신 목업 예시 행(지시 317)이 보인다.
    await waitFor(() => expect(screen.getByText('릴리즈 체크리스트')).toBeInTheDocument());
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('서버 오류(500)에서 죽지 않고 오류 문구를 보인다', async () => {
    stubFetch({ state: 'queued' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ type: 'about:blank', title: 'Error', status: 500 }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    const watch = watchUnhandledErrors();
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('버킷 목록을 불러오지 못했습니다.')).toBeInTheDocument());
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('호스트 거부(403 host-not-allowed)면 조치 안내 문구를 보여 준다 (지시 65 D-51)', async () => {
    stubFetch({ state: 'queued' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            type: 'https://knowledge-studio.dev/errors/host-not-allowed',
            title: '허용되지 않는 호스트',
            status: 403,
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    const watch = watchUnhandledErrors();
    render(<NotesPage />);
    await waitFor(() =>
      expect(
        screen.getByText('이 주소로는 서버에 요청할 수 없습니다. 서버 환경변수 ALLOWED_HOSTS에 지금 접속한 주소의 호스트 이름을 추가한 뒤 서버를 다시 시작하세요.'),
      ).toBeInTheDocument(),
    );
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });
});

describe('노트 화면 재색인 폴링 안내 (지시 61 D-47)', () => {
  it('재색인 → 진행 중 → 미리보기 준비 문구와 인제스트 화면 링크가 보인다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubFetch({ state: 'preview_ready' });
    const watch = watchUnhandledErrors();
    render(<NotesPage />);
    await openEditor();

    fireEvent.click(screen.getByText('재색인'));
    // 진행 중 문구
    await waitFor(() => expect(screen.getByText('재색인 중…')).toBeInTheDocument());
    // 첫 폴링 틱(2초) 후 미리보기 준비됨
    await vi.advanceTimersByTimeAsync(2_100);
    await waitFor(() =>
      expect(screen.getByText(/추출 결과가 준비됐습니다/)).toBeInTheDocument(),
    );
    expect(screen.getByText('인제스트 화면으로').closest('a')?.getAttribute('href')).toBe('/ingest');
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
    vi.useRealTimers();
  });

  it('재색인 실패 시 실패 문구와 서버 사유를 표시한다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubFetch({ state: 'failed', errorDetail: 'LLM 백엔드 오류' });
    const watch = watchUnhandledErrors();
    render(<NotesPage />);
    await openEditor();

    fireEvent.click(screen.getByText('재색인'));
    await vi.advanceTimersByTimeAsync(2_100);
    await waitFor(() => expect(screen.getByText(/재색인에 실패했습니다/)).toBeInTheDocument());
    expect(screen.getByText(/LLM 백엔드 오류/)).toBeInTheDocument();
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
    vi.useRealTimers();
  });

  it('60초 넘게 진행 중이면 시간 초과 문구와 링크가 보인다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubFetch({ state: 'running' });
    const watch = watchUnhandledErrors();
    render(<NotesPage />);
    await openEditor();

    fireEvent.click(screen.getByText('재색인'));
    // 진행 중에는 계속 폴링한다 (2초 간격).
    await vi.advanceTimersByTimeAsync(10_000);
    expect(screen.getByText('재색인 중…')).toBeInTheDocument();
    // 60초 초과 — 시간 초과 안내.
    await vi.advanceTimersByTimeAsync(55_000);
    await waitFor(() => expect(screen.getByText(/아직 처리 중입니다/)).toBeInTheDocument());
    expect(screen.getByText('인제스트 화면으로').closest('a')?.getAttribute('href')).toBe('/ingest');
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
    vi.useRealTimers();
  });

  it('재색인 요청이 실패하면 실패 문구를 표시한다', async () => {
    const watch = watchUnhandledErrors();
    // 재색인 POST만 500 — 나머지는 기본 스텁.
    stubFetch(
      { state: 'queued' },
      (url) =>
        url.includes('/reindex')
          ? new Response(JSON.stringify({ type: 'about:blank', title: 'Error', status: 500 }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            })
          : null,
    );
    render(<NotesPage />);
    await openEditor();
    fireEvent.click(screen.getByText('재색인'));
    await waitFor(() => expect(screen.getByText('재색인에 실패했습니다.')).toBeInTheDocument());
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
  });

  it('다른 노트를 고르면 폴링이 중단된다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { calls } = stubFetch(
      { state: 'running' },
      (url) => {
        // 노트 목록에 두 번째 노트를 넣어 실제로 다른 노트를 연다.
        if (url.includes('/notes') && !url.includes('/notes/')) {
          return new Response(
            JSON.stringify({
              items: [
                { id: 'note-1', bucketId: 'bkt-1', title: '테스트 노트', path: 'notes/note-1.md', sizeBytes: 123, updatedAt: '2026-12-28T00:00:00Z' },
                { id: 'note-2', bucketId: 'bkt-1', title: '두 번째 노트', path: 'notes/note-2.md', sizeBytes: 45, updatedAt: '2026-12-28T00:00:00Z' },
              ],
              count: 2,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/notes/note-2')) {
          return new Response(
            JSON.stringify({ id: 'note-2', bucketId: 'bkt-1', title: '두 번째 노트', path: 'notes/note-2.md', sizeBytes: 45, body: '두 번째 본문', updatedAt: '2026-12-28T00:00:00Z' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return null;
      },
    );
    const watch = watchUnhandledErrors();
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('두 번째 노트')).toBeInTheDocument());
    fireEvent.click(screen.getByText('테스트 노트'));
    await waitFor(() => expect(screen.getByText('재색인')).toBeInTheDocument());

    fireEvent.click(screen.getByText('재색인'));
    await vi.advanceTimersByTimeAsync(2_100);
    const before = calls.filter((c) => c.url.includes('/ingest/jobs/')).length;
    expect(before).toBeGreaterThan(0);

    // 다른 노트를 고른다 — 폴링은 중단된다 (지시 61 D-47 (2)).
    fireEvent.click(screen.getByText('두 번째 노트'));
    await waitFor(() => expect(screen.queryByText('재색인 중…')).not.toBeInTheDocument());
    const afterImmediate = calls.filter((c) => c.url.includes('/ingest/jobs/')).length;
    await vi.advanceTimersByTimeAsync(10_000);
    const afterWait = calls.filter((c) => c.url.includes('/ingest/jobs/')).length;
    expect(afterWait).toBe(afterImmediate);
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
    vi.useRealTimers();
  });

  it('화면을 떠나면 폴링 타이머가 정리된다 (미처리 오류 0)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { calls } = stubFetch({ state: 'running' });
    const watch = watchUnhandledErrors();
    const { unmount } = render(<NotesPage />);
    await openEditor();

    fireEvent.click(screen.getByText('재색인'));
    await vi.advanceTimersByTimeAsync(2_100);
    expect(calls.filter((c) => c.url.includes('/ingest/jobs/')).length).toBeGreaterThan(0);

    unmount();
    const before = calls.filter((c) => c.url.includes('/ingest/jobs/')).length;
    await vi.advanceTimersByTimeAsync(20_000);
    // 언마운트 뒤에는 잡 조회가 더 나가지 않는다.
    expect(calls.filter((c) => c.url.includes('/ingest/jobs/')).length).toBe(before);
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
    vi.useRealTimers();
  });

  it('빈 잡 응답(정규화)에서 죽지 않는다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 잡 조회가 완전히 빈 응답을 준다 — 정규화가 칸을 빈 값으로 채운다.
    stubFetch(
      { state: 'queued' },
      (url) =>
        url.includes('/ingest/jobs/')
          ? new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
          : null,
    );
    const watch = watchUnhandledErrors();
    render(<NotesPage />);
    await openEditor();
    fireEvent.click(screen.getByText('재색인'));
    await vi.advanceTimersByTimeAsync(10_000);
    // 죽지 않고 진행 중 문구가 유지된다.
    expect(screen.getByText('재색인 중…')).toBeInTheDocument();
    expect(fatalErrors(watch.errors())).toHaveLength(0);
    watch.restore();
    vi.useRealTimers();
  });
});

// ── 지시 154 나: 목록 행의 수정 시각과 검색 입력 ────────────────────────────

describe('노트 목록 행의 수정 시각과 검색', () => {
  it('행에 수정 시각이 보인다', async () => {
    stubFetch({ state: 'queued' });
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('테스트 노트')).toBeInTheDocument());
    // 표기는 공용 표시 함수 하나 (지시 104 D-90). 스텁의 updatedAt 과 같다.
    expect(screen.getByText(formatDateTime('2026-12-28T00:00:00Z'))).toBeInTheDocument();
  });

  it('updatedAt 이 없으면 그 줄을 그리지 않는다', async () => {
    stubFetch({ state: 'queued' }, (url, init) => {
      if (url.includes('/notes') && init?.method !== 'POST' && !url.includes('/notes/')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: 'note-1', bucketId: 'bkt-1', title: '테스트 노트', path: 'n.md', sizeBytes: 1 },
            ],
            count: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return null;
    });
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('테스트 노트')).toBeInTheDocument());
    expect(screen.queryByText('—')).not.toBeInTheDocument();
  });

  it('검색어를 입력하면 그 값이 목록 요청에 실린다', async () => {
    const { calls } = stubFetch({ state: 'queued' });
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('테스트 노트')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('노트 검색'), { target: { value: '결정' } });

    await waitFor(() => {
      const withQ = calls.filter((c) => c.method === 'GET' && c.url.includes('/notes?'));
      expect(withQ.some((c) => c.url.includes('q=' + encodeURIComponent('결정')))).toBe(true);
    });
  });

  it('검색어를 지우면 버킷만 실은 예전 요청으로 돌아간다', async () => {
    const { calls } = stubFetch({ state: 'queued' });
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('테스트 노트')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('노트 검색'), { target: { value: '결정' } });
    await waitFor(() => {
      expect(
        calls.some((c) => c.url.includes('q=' + encodeURIComponent('결정'))),
      ).toBe(true);
    });

    fireEvent.change(screen.getByLabelText('노트 검색'), { target: { value: '' } });

    await waitFor(() => {
      const noteCalls = calls.filter((c) => c.method === 'GET' && c.url.includes('/notes?'));
      const last = noteCalls[noteCalls.length - 1];
      expect(last?.url).not.toContain('q=');
      expect(last?.url).toContain('bucketId=bkt-1');
    });
  });
});

describe('지시 169 S', () => {
  it('버킷 고르기는 선택기 하나, 새 노트 폼은 누른 뒤에만, aria-current와 버튼 한 번씩', async () => {
    stubFetch({ state: 'queued' });
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('테스트 노트')).toBeInTheDocument());
    expect(screen.queryByLabelText('노트 제목')).not.toBeInTheDocument();
    expect(screen.getAllByText('테스트 노트').length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByText('테스트 노트'));
    await waitFor(() => expect(screen.getByLabelText('본문 (마크다운)')).toBeInTheDocument());
    expect(screen.getAllByText('저장').length).toBe(1);
    expect(screen.getAllByText('재색인').length).toBe(1);
    const row = screen.getAllByText('테스트 노트')[0];
    expect(row.closest('button')).toHaveAttribute('aria-current', 'true');
    await waitFor(() => expect(screen.getByRole('button', { name: '+ 새 노트' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '+ 새 노트' }));
    await waitFor(() => expect(screen.getByLabelText('노트 제목')).toBeInTheDocument());
  });
});

describe('지시 317 — 목업 복제', () => {
  it('노트 목록이 비어 있으면 목업 예시 행 4개가 목 자료로 보인다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ items: [], count: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('아키텍처 결정록')).toBeInTheDocument());
    expect(screen.getByText('아키텍처 결정록').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('2026-12-25 · 12개 노트').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('릴리즈 체크리스트').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('2026-12-20').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('용어 정의 (지식 스튜디오)').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('통합 모드 비교 메모').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('2026-12-15').getAttribute('data-mock')).toBe('true');
    // 행은 무동작 조작부 — 눌러도 아무 API 호출도 나가지 않는다.
    const row = screen.getByText('릴리즈 체크리스트').closest('button');
    expect(row?.getAttribute('type')).toBe('button');
  });

  it('빈 상태 목 요소 개수 — 예시 행 4개 × (버튼 1 + 제목 1 + 날짜 1) + 목 편집 영역 12개 = 24개', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ items: [], count: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('아키텍처 결정록')).toBeInTheDocument());
    // 지시 334 1: 편집 영역 목 자료(파일 이름 1 + 단추 2 + 본문 줄 6 + 관련 줄 2 + 상자 1)가
    // 합쳐져 행 12개에 12개가 더해진다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(24);
  });

  it('노트가 1개 이상이면 예시 행을 섞지 않는다 (규칙 6)', async () => {
    stubFetch({ state: 'queued' });
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('테스트 노트')).toBeInTheDocument());
    expect(screen.queryByText('아키텍처 결정록')).toBeNull();
    expect(screen.queryByText('릴리즈 체크리스트')).toBeNull();
    expect(screen.queryByText('2026-12-25 · 12개 노트')).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });
});

describe('지시 334 — 화면 04 보정', () => {
  /** 노트 목록이 비어 있게 하는 fetch 스텁 — 빈 상태 시험용. */
  function stubEmpty() {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ items: [], count: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
  }

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('1: 노트 0건일 때 오른쪽 편집 영역도 목업대로 목 자료로 그린다', async () => {
    stubEmpty();
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('아키텍처 결정록.md')).toBeInTheDocument());
    // 머리 띠 파일 이름 + 본문 줄 + «관련» 줄 + 아래 상자.
    expect(screen.getByText('# 아키텍처 결정록').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('## 2026-12-25 통합 모드 결정').getAttribute('data-mock')).toBe('true');
    expect(screen.getByText('## 참고').getAttribute('data-mock')).toBe('true');
    // «관련» 줄은 라벨+링크 한 줄 — 링크 부분은 색만 다른 같은 줄의 자식이다.
    const relatedLink = screen.getByText('[[용어 정의 (지식 스튜디오)]]');
    expect(relatedLink.closest('[data-mock="true"]')).toBeTruthy();
    expect(screen.getByText('마크다운이 원본 · 그래프는 파생물 (P1)').getAttribute('data-mock')).toBe('true');
    // «저장»·«재색인» 단추는 목업 모양의 무동작 단추.
    const save = screen.getByText('저장');
    const reindex = screen.getByText('재색인');
    expect(save.closest('button')?.getAttribute('type')).toBe('button');
    expect(save.getAttribute('data-mock')).toBe('true');
    expect(reindex.closest('button')?.getAttribute('type')).toBe('button');
    expect(reindex.getAttribute('data-mock')).toBe('true');
    // 눌러도 아무 일도 하지 않는다 — 단추를 눌러도 죽지 않는다.
    fireEvent.click(save);
    fireEvent.click(reindex);
    expect(screen.getByText('아키텍처 결정록.md')).toBeInTheDocument();
  });

  it('3: «이 버킷에 노트가 없습니다.» 글은 그리지 않는다', async () => {
    stubEmpty();
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('릴리즈 체크리스트')).toBeInTheDocument());
    expect(screen.queryByText('이 버킷에 노트가 없습니다.')).not.toBeInTheDocument();
  });

  it('4·5: 목 행은 패널 폭에 맞게 넓고, 첫 행 아래만 4px 간격이다', async () => {
    stubEmpty();
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('릴리즈 체크리스트')).toBeInTheDocument());
    const first = screen.getByText('아키텍처 결정록').closest('button');
    const second = screen.getByText('릴리즈 체크리스트').closest('button');
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    // 목업 행 폭 264 (패널 안쪽 8px) — 음수 좌우 마진 + 넓힌 폭.
    expect(first).toHaveStyle({ width: 'calc(100% + 16px)', marginLeft: '-8px', marginRight: '-8px' });
    // 목업 행 간격 — 첫 행(64px) 아래 4px, 그 뒤는 간격 0.
    expect(first).toHaveStyle({ marginBottom: '4px' });
    expect(second).toHaveStyle({ marginBottom: '0px' });
  });
});

describe('지시 347 — 화면 04 보정', () => {
  it('본문 줄이 20px 고정 높이로 다음 줄까지 간격을 준다', async () => {
    // 지시 367: 목업 편집기 본문 줄(«# 아키텍처 결정록»)은 노트 0건일 때만 그려진다
    // (page.tsx — items.length === 0 분기). 이전에는 노트 1건 스텁을 써서
    // «버킷 로드 완료·노트 목록 응답 전»의 잠깐사이에만 이 글자가 보였고, 그 간격이
    // 시험의 확인 시점과 겹치지 않으면 1초 안에 못 찾아 실패했다(흔들림 원인).
    // 올바른 조건(노트 0건 → 목업 편집기가 안정적으로 그려짐)을 기다리게 고친다.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ items: [], count: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('# 아키텍처 결정록')).toBeInTheDocument());
    const firstLine = screen.getByText('# 아키텍처 결정록') as HTMLElement;
    expect(firstLine.style.height).toBe('20px');
    expect(firstLine.style.marginBottom).toBe('16px');
  });
});

describe('지시 353 — 화면 04 보정', () => {
  it('노트 검색 입력에 ks-search-control 클래스가 있다', async () => {
    stubFetch({ state: 'done' });
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByLabelText('노트 검색')).toBeInTheDocument());
    expect(document.querySelector('.ks-search-control')).not.toBeNull();
  });
});

describe('지시 357 — 화면 04 보정', () => {
  it('버킷 고르기 상자가 + 새 노트 아래에 있다', async () => {
    stubFetch({ state: 'done' });
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('테스트 노트')).toBeInTheDocument());
    const btn = screen.getByTestId('notes-new-link');
    const parent = btn.parentElement as HTMLElement;
    const children = Array.from(parent.children);
    const btnIdx = children.indexOf(btn as unknown as Element);
    const selIdx = children.findIndex((el) => el.textContent?.includes('지식'));
    expect(selIdx).toBeGreaterThan(btnIdx);
  });
});
