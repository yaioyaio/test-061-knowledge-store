/**
 * API 클라이언트 단위 테스트 (지시 29) — fetch 는 전부 가짜로 대체한다.
 * 실제 서버·네트워크 호출 금지. 규격: API 명세 §2.4 (Problem JSON).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ApiError,
  auth,
  ingest,
  graph,
  notes,
  notifications,
  parseRetryAfter,
  review,
  search,
  settings,
  stores,
  tags,
  wiki,
  workspace,
} from './api';

/** 호출 기록 — (URL, init) 쌍을 담는다. */
type FetchCall = { url: string; init?: RequestInit };

/** fetch 스텁 — 응답을 조립해 돌려주고 호출을 기록한다. */
function stubFetch(response: Response) {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return response;
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('요청 공통', () => {
  it('성공 JSON 응답을 파싱해 반환한다', async () => {
    stubFetch(jsonResponse(200, { authenticated: true, sessionId: 's1', expiresAt: 'x' }));
    const s = await auth.session();
    expect(s).toEqual({ authenticated: true, sessionId: 's1', expiresAt: 'x' });
  });

  it('204 응답은 undefined 를 반환한다', async () => {
    stubFetch(new Response(null, { status: 204 }));
    const r = await auth.logout();
    expect(r).toBeUndefined();
  });

  it('problem+json 오류는 ApiError 로 변환되고 status 가 담긴다', async () => {
    stubFetch(
      jsonResponse(409, {
        type: 'about:blank',
        title: '충돌',
        status: 409,
        detail: '이미 존재합니다',
      }),
    );
    const err = await auth.setup('pw', '이름').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).problem.status).toBe(409);
    expect((err as ApiError).problem.title).toBe('충돌');
    expect((err as ApiError).message).toBe('이미 존재합니다');
  });

  it('501 의 status 가 501 로 보존된다', async () => {
    stubFetch(
      jsonResponse(501, { type: 'about:blank', title: '미구현', status: 501 }),
    );
    // 백업 재구축과 같은 미구현 경로 — status 만 검증한다.
    const err = await notes.reindex('n1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).problem.status).toBe(501);
  });

  /** 지시 100 D-86: 429 잠금 응답의 Retry-After 헤더를 problem 에 싣는다. */
  it('429 의 Retry-After 헤더가 problem.retryAfterSeconds 로 실린다', async () => {
    stubFetch(
      new Response(
        JSON.stringify({
          type: 'https://knowledge-studio.dev/errors/rate-limited',
          title: 'Rate Limited',
          status: 429,
        }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/problem+json',
            'Retry-After': '7',
          },
        },
      ),
    );
    const err = await auth.login('pw').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).problem.status).toBe(429);
    expect((err as ApiError).problem.retryAfterSeconds).toBe(7);
  });

  it('Retry-After 헤더가 없으면 retryAfterSeconds 가 없다', async () => {
    stubFetch(
      new Response(
        JSON.stringify({
          type: 'https://knowledge-studio.dev/errors/rate-limited',
          title: 'Rate Limited',
          status: 429,
        }),
        { status: 429, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    );
    const err = await auth.login('pw').catch((e: unknown) => e);
    expect((err as ApiError).problem.retryAfterSeconds).toBeUndefined();
  });

  it('parseRetryAfter 는 숫자가 아니거나 1 미만이면 undefined', () => {
    expect(parseRetryAfter('7')).toBe(7);
    expect(parseRetryAfter(' 12 ')).toBe(12);
    expect(parseRetryAfter('7.9')).toBe(7); // 초 단위 내림
    expect(parseRetryAfter('0')).toBeUndefined();
    expect(parseRetryAfter('-3')).toBeUndefined();
    expect(parseRetryAfter('later')).toBeUndefined();
    expect(parseRetryAfter('')).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
  });

  it('네트워크 오류(fetch 거부)는 ApiError 가 아니라 원래 오류로 전파된다', async () => {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        calls.push({ url: String(input), init });
        throw new TypeError('fetch failed');
      }),
    );
    await expect(auth.session()).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(1);
  });

  it('요청에 credentials: include (쿠키 전송) 가 붙는다', async () => {
    const { fn, calls } = stubFetch(jsonResponse(200, { authenticated: false }));
    await auth.session();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(calls[0]?.init?.credentials).toBe('include');
  });

  it('본문이 있는 요청은 Content-Type: application/json 을 보낸다', async () => {
    const { calls } = stubFetch(jsonResponse(200, { sessionId: 's', expiresAt: 'e' }));
    await auth.login('비밀번호1!');
    const init = calls[0]?.init;
    const headers = init?.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({ password: '비밀번호1!' });
  });

  it('본문 없는 요청에도 기본 Content-Type 이 붙되 본문은 없다', async () => {
    const { calls } = stubFetch(new Response(null, { status: 204 }));
    await auth.logout();
    expect(calls[0]?.init?.body).toBeUndefined();
  });
});

describe('쿼리 문자열 조립', () => {
  it('검색어는 encodeURIComponent 로 인코딩된다', async () => {
    const { calls } = stubFetch(
      jsonResponse(200, {
        items: [],
        nextCursor: null,
        hasMore: false,
        meta: { storesQueried: 0, tookMs: 1, excludedAmbiguous: 0 },
      }),
    );
    await search.query('지식 a&b=c/d 공백');
    const url = calls[0]?.url ?? '';
    expect(url).toContain('q=' + encodeURIComponent('지식 a&b=c/d 공백'));
    expect(url).toContain('/api/v1/search?');
  });

  it('노트 목록 쿼리는 URLSearchParams 로 조립된다', async () => {
    const { calls } = stubFetch(jsonResponse(200, { items: [], count: 0 }));
    await notes.list('a b', 'bkt-1');
    const url = calls[0]?.url ?? '';
    expect(url).toContain('q=a+b');
    expect(url).toContain('bucketId=bkt-1');
  });

  it('검색 필터를 주지 않으면 예전 주소와 글자까지 같다 (지시 146)', async () => {
    const { calls } = stubFetch(jsonResponse(200, {}));
    await search.query('지식');
    expect(calls[0]?.url).toBe('/api/v1/search?q=' + encodeURIComponent('지식') + '&limit=50');
  });

  it('검색 필터를 주면 그 파라미터가 요청 주소에 실린다 (명세 §4.3)', async () => {
    const { calls } = stubFetch(jsonResponse(200, {}));
    await search.query('지식', 50, { buckets: ['bkt-1', 'bkt-2'], confidence: 'all', types: ['Decision'] });
    const url = calls[0]?.url ?? '';
    expect(url).toContain('buckets=bkt-1,bkt-2');
    expect(url).toContain('confidence=all');
    expect(url).toContain('types=Decision');
  });

  it('검색 필터 — 버킷·유형이 비면 그 파라미터를 싣지 않는다', async () => {
    const { calls } = stubFetch(jsonResponse(200, {}));
    await search.query('지식', 50, { buckets: [], types: [] });
    const url = calls[0]?.url ?? '';
    expect(url).not.toContain('buckets');
    expect(url).not.toContain('types');
  });

  it('검색 필터 — 쉼표 구분 꼴은 그래프 탐색과 도우미를 공유한다 (지시 146)', async () => {
    const { calls } = stubFetch(jsonResponse(200, {}));
    await search.query('지식', 50, { buckets: ['bkt-1'] });
    const searchUrl = calls[0]?.url ?? '';
    expect(searchUrl).toContain('buckets=bkt-1');

    const { calls: graphCalls } = stubFetch(jsonResponse(200, {}));
    await graph.explore(['bkt-1']);
    const graphUrl = graphCalls[0]?.url ?? '';
    expect(graphUrl).toContain('buckets=bkt-1');
    // 두 곳의 버킷 조각이 글자까지 같아야 한다.
    const slice = (u: string) => u.slice(u.indexOf('&buckets'));
    expect(slice(searchUrl)).toBe(slice(graphUrl));
  });
});

describe('미연결 엔드포인트 연결 (지시 39)', () => {
  /** 호출마다 새 Response 를 만든 스텁 — 본문 재사용 금지. */
  function stubFetchFn(body: unknown, status = 200) {
    const calls: FetchCall[] = [];
    const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return jsonResponse(status, body);
    });
    vi.stubGlobal('fetch', fn);
    return { fn, calls };
  }

  it('workspace.get/update — GET·PATCH /workspace 경로와 본문', async () => {
    const { calls } = stubFetchFn({ id: 'ws-1', name: '내 워크스페이스', integrationMode: 'logical' });
    const info = await workspace.get();
    expect(calls[0]?.url).toContain('/api/v1/workspace');
    expect(calls[0]?.init?.method).toBeUndefined(); // GET
    expect(info.name).toBe('내 워크스페이스');

    await workspace.update('새 이름');
    const patch = calls[1];
    expect(patch?.url).toContain('/api/v1/workspace');
    expect(patch?.init?.method).toBe('PATCH');
    expect(JSON.parse(String(patch?.init?.body))).toEqual({ name: '새 이름' });
  });

  it('notifications.rebuild — POST /notifications/rebuild', async () => {
    const { calls } = stubFetchFn({ scanned: 5, created: 2, skipped: 3 });
    const res = await notifications.rebuild();
    expect(calls[0]?.url).toContain('/api/v1/notifications/rebuild');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(res).toEqual({ scanned: 5, created: 2, skipped: 3 });
  });

  it('notifications.purge — DELETE /notifications/purge', async () => {
    const { calls } = stubFetchFn({ purged: 4 });
    const res = await notifications.purge();
    expect(calls[0]?.url).toContain('/api/v1/notifications/purge');
    expect(calls[0]?.init?.method).toBe('DELETE');
    expect(res).toEqual({ purged: 4 });
  });

  it('review.edit — POST /review/items/{gid}/edit 경로 인코딩과 본문', async () => {
    const { calls } = stubFetchFn({ gid: 'a:b:c', confidenceTag: 'EXTRACTED', confidence: 0.9 });
    await review.edit('a:b:c', { confidenceTag: 'EXTRACTED', confidence: 0.9, note: '확인' });
    expect(calls[0]?.url).toContain('/api/v1/review/items/');
    expect(calls[0]?.url).toContain('/edit');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      confidenceTag: 'EXTRACTED',
      confidence: 0.9,
      note: '확인',
    });
  });

  it('tags.bulk — POST /tags/bulk 와 ?dryRun=true 변형', async () => {
    const { calls } = stubFetchFn({ batchId: 'b1', action: 'assign', affected: 2 });
    const body = { action: 'assign' as const, tagId: 'tag-1', targetGids: ['g1', 'g2'] };
    await tags.bulk(body);
    expect(calls[0]?.url).toContain('/api/v1/tags/bulk');
    expect(calls[0]?.url).not.toContain('dryRun');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual(body);

    await tags.bulk(body, true);
    expect(calls[1]?.url).toContain('/tags/bulk?dryRun=true');
  });

  it('tags.recalculate — POST /tags/recalculate', async () => {
    const { calls } = stubFetchFn({ ruleCount: 1, recalculated: true, results: [] });
    await tags.recalculate();
    expect(calls[0]?.url).toContain('/api/v1/tags/recalculate');
    expect(calls[0]?.init?.method).toBe('POST');
  });

  it('stores.rebuild — POST /stores/rebuild 경로와 본문', async () => {
    const { calls } = stubFetchFn({
      bucketId: 'bkt-1', jobs: 1, nodes: 3, skippedJobs: 0, promoted: 0, links: 1, skippedLinks: 0,
    });
    const res = await stores.rebuild('bkt-1');
    expect(calls[0]?.url).toContain('/api/v1/stores/rebuild');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ bucketId: 'bkt-1' });
    expect(res.nodes).toBe(3);
  });

  it('wiki.generate — POST /wiki/generate, bucketId 유무에 따른 본문', async () => {
    const { calls } = stubFetchFn({ generated: 2, pages: [], meta: {} });
    await wiki.generate();
    expect(calls[0]?.url).toContain('/api/v1/wiki/generate');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({});

    await wiki.generate('bkt-1');
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ bucketId: 'bkt-1' });
  });

  it('settings.llmBackend/llmBackendTest — 경로·메서드', async () => {
    const { calls } = stubFetchFn({
      provider: 'ollama', endpoint: 'http://x', model: '', configured: true, reachable: true,
    });
    await settings.llmBackend();
    expect(calls[0]?.url).toContain('/api/v1/settings/llm-backend');
    expect(calls[0]?.init?.method).toBeUndefined(); // GET

    await settings.llmBackendTest();
    expect(calls[1]?.url).toContain('/api/v1/settings/llm-backend/test');
    expect(calls[1]?.init?.method).toBe('POST');
  });

  it('ingest.previewJob — POST /ingest/jobs/{jobId}/preview 경로 인코딩', async () => {
    const { calls } = stubFetchFn({ jobId: 'ij:1', state: 'preview_ready', preview: { nodes: [] } });
    await ingest.previewJob('job-1');
    expect(calls[0]?.url).toContain('/api/v1/ingest/jobs/job-1/preview');
    expect(calls[0]?.init?.method).toBe('POST');
  });

  it('ingest.commitJob — POST /ingest/jobs/{jobId}/commit 경로 인코딩', async () => {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        return new Response(null, { status: 204 });
      }),
    );
    await ingest.commitJob('job-1');
    expect(calls[0]?.url).toContain('/api/v1/ingest/jobs/job-1/commit');
    expect(calls[0]?.init?.method).toBe('POST');
  });
});
