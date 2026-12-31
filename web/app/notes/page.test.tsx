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

  it('저장 뒤 목록을 다시 불러 새 크기·시각이 목록에 보인다 (지시 460)', async () => {
    let putCount = 0;
    const { calls } = stubFetch({ state: 'queued' }, (url, init) => {
      if (url.includes('/notes/') && init?.method === 'PUT') { putCount += 1; return null; }
      if (url.includes('/notes') && (init?.method ?? 'GET') === 'GET' && putCount > 0) {
        return new Response(JSON.stringify({ items: [{ id: 'note-1', bucketId: 'bkt-1', title: '테스트 노트', path: 'notes/note-1.md', sizeBytes: 456, updatedAt: '2026-12-29T00:00:00Z' }], count: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return null;
    });
    render(<NotesPage />);
    await openEditor();
    fireEvent.change(screen.getByLabelText('본문 (마크다운)'), { target: { value: '# 수정' } });
    fireEvent.click(screen.getByText('저장'));
    await waitFor(() => expect(screen.getByText('저장했습니다.')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('· 456B')).toBeInTheDocument());
    const listCalls = calls.filter((c) => c.method === 'GET' && c.url.includes('/notes'));
    expect(listCalls.length).toBeGreaterThanOrEqual(2);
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

  it('빈 목록(버킷·노트 없음)에서도 죽지 않고 «없음» 안내를 보인다 (지시 409)', async () => {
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
    // 지시 409: 예시 행 대신 «없음» 안내 한 줄 + 다음 할 일 한 줄이 보인다.
    await waitFor(() => expect(screen.getByText('이 버킷에 노트가 없습니다.')).toBeInTheDocument());
    expect(screen.getByText('«+ 새 노트» 단추로 첫 노트를 만드세요.')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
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

describe('지시 317 — 목업 복제 (지시 409에서 반전)', () => {
  it('노트 목록이 비어 있으면 예시 행 없이 «없음» 안내가 보인다', async () => {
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
    // 지시 409: 예시 행 4개(아키텍처 결정록 등)와 목 편집 영역은 그리지 않는다.
    await waitFor(() => expect(screen.getByText('이 버킷에 노트가 없습니다.')).toBeInTheDocument());
    expect(screen.queryByText('아키텍처 결정록')).toBeNull();
    expect(screen.queryByText('릴리즈 체크리스트')).toBeNull();
    expect(screen.queryByText('2026-12-25 · 12개 노트')).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('빈 상태 목 요소 개수 — 예시 행·목 편집 영역 없이 0개 (지시 409)', async () => {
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
    await waitFor(() => expect(screen.getByText('«+ 새 노트» 단추로 첫 노트를 만드세요.')).toBeInTheDocument());
    // 지시 409: 0건에 그리는 목 자료는 없다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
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

  it('목록 조회가 실패하면 예시 행·«없음» 안내 없이 오류 문구만 보인다 (지시 409)', async () => {
    const json = (body: unknown, status: number) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/buckets')) return json({ items: [{ id: 'bkt-1', name: '지식', ingestMode: 'semi_auto', sortOrder: 1, integrationException: false, state: 'active', createdAt: '2026-01-01T00:00:00Z' }], count: 1 }, 200);
        if (url.includes('/notes')) return json({ type: 'about:blank', title: 'Error', status: 500 }, 500);
        return json({}, 404);
      }),
    );
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('노트 목록을 불러오지 못했습니다.')).toBeInTheDocument());
    expect(screen.queryByText('이 버킷에 노트가 없습니다.')).not.toBeInTheDocument();
    expect(screen.queryByText('릴리즈 체크리스트')).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });
});

describe('지시 334 — 화면 04 보정 (지시 409에서 반전)', () => {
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

  it('1: 노트 0건일 때 오른쪽 편집 영역도 목 자료 없이 «없음» 안내만 보인다', async () => {
    stubEmpty();
    render(<NotesPage />);
    // 지시 409: 목업 편집 영역(파일 이름 «아키텍처 결정록.md» 등)을 그리지 않는다.
    await waitFor(() => expect(screen.getByText('이 버킷에 노트가 없습니다.')).toBeInTheDocument());
    expect(screen.queryByText('아키텍처 결정록.md')).toBeNull();
    expect(screen.queryByText('# 아키텍처 결정록')).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('3: «이 버킷에 노트가 없습니다.» 글이 이제 그려진다 (지시 409)', async () => {
    stubEmpty();
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByText('이 버킷에 노트가 없습니다.')).toBeInTheDocument());
    expect(screen.getByText('«+ 새 노트» 단추로 첫 노트를 만드세요.')).toBeInTheDocument();
  });
});

describe('지시 347 — 화면 04 보정 (지시 409에서 반전)', () => {
  it('본문 목 줄은 노트 0건일 때도 그리지 않는다', async () => {
    // 지시 347: 노트 0건일 때만 목업 편집기 본문 줄이 그려졌다. 지시 409로
    // 0건에 목 자료를 그리지 않게 되어 그 줄은 이제 어떤 상태에도 없다.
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
    await waitFor(() => expect(screen.getByText('«+ 새 노트» 단추로 첫 노트를 만드세요.')).toBeInTheDocument());
    expect(screen.queryByText('# 아키텍처 결정록')).toBeNull();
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

// 지시 438 — 화면 04: 새 노트 생성 중 비활성·글 변화.
describe('지시 438 — 화면 04 생성 중 비활성', () => {
  it('생성 응답 전 «생성 중…»으로 비활성이다', async () => {
    let resolveCreate: () => void;
    const gate = new Promise<void>((res) => { resolveCreate = res; });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.split('?')[0].endsWith('/api/v1/notes') && init?.method === 'POST') {
        await gate;
        return new Response(JSON.stringify({ id: 'note-2', bucketId: 'bkt-1', title: '새 노트', path: 'notes/note-2.md', sizeBytes: 0, updatedAt: '2026-12-28T00:00:00Z' }), { status: 201 });
      }
      if (url.includes('/buckets')) {
        return new Response(JSON.stringify({ items: [{ id: 'bkt-1', name: '지식', ingestMode: 'manual', sortOrder: 1, integrationException: false, state: 'active', createdAt: '2026-12-01T00:00:00Z' }], count: 1 }), { status: 200 });
      }
      if (url.includes('/notes')) {
        return new Response(JSON.stringify({ items: [], count: 0 }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }));
    render(<NotesPage />);
    await waitFor(() => expect(screen.getByTestId('notes-new-link')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('notes-new-link'));
    await waitFor(() => expect(screen.getByLabelText('노트 제목')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('노트 제목'), { target: { value: '새 노트' } });

    const createBtn = screen.getByText('생성').closest('button') as HTMLElement;
    fireEvent.click(createBtn);

    await waitFor(() => {
      expect(createBtn).toHaveAttribute('aria-disabled', 'true');
    });
    resolveCreate!();
  });
});
