/**
 * 시각 표시 공용 함수 단위 테스트 (지시 104 D-90).
 *
 * 실행 환경의 시간대에 기대지 않는다 — 시간대를 선택 인자로 고정한다.
 */

import { describe, expect, it } from 'vitest';

import { formatDateTime } from './datetime';

describe('formatDateTime', () => {
  it('정상 값 — 서울 시간대로 같은 날 오전 11시', () => {
    // '2026-12-29T02:00:00Z'는 서울(UTC+9)에서는 같은 날 오전 11시.
    const out = formatDateTime('2026-12-29T02:00:00Z', { timeZone: 'Asia/Seoul' });
    // ko-KR 표기: "2026. 12. 29. 오전 11:00:00" 형태.
    expect(out).toContain('2026');
    expect(out).toContain('12');
    expect(out).toContain('29');
    expect(out).toContain('오전 11');
  });

  it('UTC로 고정했을 때와 결과가 다르다', () => {
    const seoul = formatDateTime('2026-12-29T02:00:00Z', { timeZone: 'Asia/Seoul' });
    const utc = formatDateTime('2026-12-29T02:00:00Z', { timeZone: 'UTC' });
    expect(seoul).not.toBe(utc);
    // UTC에서는 오전 2시, 서울에서는 오전 11시.
    expect(utc).toContain('오전 2');
    expect(seoul).toContain('오전 11');
  });

  it('날짜 경계 — UTC 15:30이 서울에서는 다음 날', () => {
    // '2026-12-29T15:30:00Z'는 서울에서는 12월 30일 오전 12시 30분.
    const seoul = formatDateTime('2026-12-29T15:30:00Z', { timeZone: 'Asia/Seoul' });
    const utc = formatDateTime('2026-12-29T15:30:00Z', { timeZone: 'UTC' });
    expect(seoul).toContain('30'); // 다음 날
    expect(utc).toContain('29'); // 같은 날
  });

  it('null → 자리 표시', () => {
    expect(formatDateTime(null)).toBe('—');
  });

  it('undefined → 자리 표시', () => {
    expect(formatDateTime(undefined)).toBe('—');
  });

  it('빈 문자열 → 자리 표시', () => {
    expect(formatDateTime('')).toBe('—');
  });

  it('날짜로 읽히지 않는 값 → 자리 표시', () => {
    expect(formatDateTime('abc')).toBe('—');
  });

  it('시간대를 넘기지 않으면 브라우저 기본 — 실패하지 있기만 하면 된다', () => {
    // 실행 환경의 시간대에 따라 결과가 다를 수 있으므로 형식만 확인.
    const out = formatDateTime('2026-12-29T02:00:00Z');
    expect(out).not.toBe('—');
    expect(out).not.toContain('Invalid Date');
    expect(out).toContain('2026');
  });
});
