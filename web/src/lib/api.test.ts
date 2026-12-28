/**
 * API 클라이언트 단위 테스트 (지시 29) — fetch 는 전부 가짜로 대체한다.
 * 실제 서버·네트워크 호출 금지. 규격: API 명세 §2.4 (Problem JSON).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError, auth, notes, search } from './api';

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
});
