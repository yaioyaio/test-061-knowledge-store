import { describe, expect, it } from 'vitest';

import { lastPathSegment } from './path-leaf';

describe('lastPathSegment', () => {
  it('끝의 /를 떼고 마지막 조각을 돌려준다', () => {
    expect(lastPathSegment('/Users/yaio/proj/')).toBe('proj');
    expect(lastPathSegment('/Users/yaio/proj')).toBe('proj');
  });
  it('조각이 하나면 그 값을 돌려준다', () => {
    expect(lastPathSegment('proj')).toBe('proj');
  });
  it('빈 값은 빈 문자열이다', () => {
    expect(lastPathSegment('')).toBe('');
    expect(lastPathSegment(null)).toBe('');
    expect(lastPathSegment(undefined)).toBe('');
    expect(lastPathSegment('/')).toBe('');
  });
});
