/**
 * userMessage 단위 테스트 (지시 65 D-51).
 */

import { describe, expect, it } from 'vitest';

import { userMessage, STORE_BUSY_MESSAGE } from './user-message';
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