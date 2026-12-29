/**
 * userMessage 단위 테스트 (지시 65 D-51).
 */

import { describe, expect, it } from 'vitest';

import {
  rateLimitedMessage,
  userMessage,
  STORE_BUSY_MESSAGE,
} from './user-message';
import { ApiError, HOST_NOT_ALLOWED_MESSAGE, Problem } from './api';

function problem(type: string, status = 403): Problem {
  return { type, title: 'x', status };
}

describe('userMessage', () => {
  it('host-not-allowed — 지시 63 안내 문구를 돌려준다', () => {
    const err = new ApiError(problem('https://knowledge-studio.dev/errors/host-not-allowed'));
    expect(userMessage(err, '고정 문구')).toBe(HOST_NOT_ALLOWED_MESSAGE);
  });

  it('store-busy — 스토어 잠김 안내 문구를 돌려준다', () => {
    const err = new ApiError(problem('https://knowledge-studio.dev/errors/store-busy', 502));
    expect(userMessage(err, '고정 문구')).toBe(STORE_BUSY_MESSAGE);
  });

  it('다른 ApiError — fallback', () => {
    const err = new ApiError(problem('https://knowledge-studio.dev/errors/validation-failed', 400));
    expect(userMessage(err, '고정 문구')).toBe('고정 문구');
  });

  it('일반 Error — fallback', () => {
    expect(userMessage(new Error('boom'), '고정 문구')).toBe('고정 문구');
  });

  it('문자열 — fallback', () => {
    expect(userMessage('boom', '고정 문구')).toBe('고정 문구');
  });

  it('null — fallback', () => {
    expect(userMessage(null, '고정 문구')).toBe('고정 문구');
  });

  it('undefined — fallback', () => {
    expect(userMessage(undefined, '고정 문구')).toBe('고정 문구');
  });

  it('type 이 빈 problem — fallback', () => {
    const err = new ApiError({ type: '', title: 'x', status: 500 });
    expect(userMessage(err, '고정 문구')).toBe('고정 문구');
  });

  it('type 형식이 다른 problem — fallback', () => {
    const err = new ApiError({ type: 'not-a-url', title: 'x', status: 500 });
    expect(userMessage(err, '고정 문구')).toBe('고정 문구');
  });

  it('코드가 마지막 마디로 추출된다 (슬래시 여러 개) — host-not-allowed', () => {
    const err = new ApiError(problem('https://a/b/errors/host-not-allowed'));
    expect(userMessage(err, '고정 문구')).toBe(HOST_NOT_ALLOWED_MESSAGE);
  });
});

/** 지시 100 D-86: 로그인 잠금(429 rate-limited) 안내 문구. */
describe('로그인 잠금 안내 문구 (지시 100 D-86)', () => {
  const RATE = 'https://knowledge-studio.dev/errors/rate-limited';

  it('초가 있으면 그 시간을 문구에 싣는다', () => {
    expect(rateLimitedMessage(7)).toBe('로그인 시도가 많습니다. 7초 후 다시 시도해 주세요.');
  });

  it('초가 없으면 문구만 — "0초" 같은 말이 나오지 않는다', () => {
    expect(rateLimitedMessage(undefined)).toBe(
      '로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.'
    );
  });

  it('ApiError 의 retryAfterSeconds 를 그대로 쓴다', () => {
    const err = new ApiError({ ...problem(RATE, 429), retryAfterSeconds: 12 });
    expect(userMessage(err, '고정 문구')).toBe(
      '로그인 시도가 많습니다. 12초 후 다시 시도해 주세요.'
    );
  });

  it('헤더가 없었던 429 — 초 없이 문구로 fallback 을 덮는다', () => {
    const err = new ApiError(problem(RATE, 429));
    expect(userMessage(err, '고정 문구')).toBe(
      '로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.'
    );
  });

  it('다른 코드는 건드리지 않는다 — rate-limited 만 반응', () => {
    const err = new ApiError({
      ...problem('https://knowledge-studio.dev/errors/validation-failed', 400),
      retryAfterSeconds: 5,
    });
    expect(userMessage(err, '고정 문구')).toBe('고정 문구');
  });
});