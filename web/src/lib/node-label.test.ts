/**
 * 노드 이름 표시 공용 함수 단위 테스트 (지시 105 D-91).
 * 빈 라벨·공백뿐인 라벨·정상 값 세 가지를 단언한다.
 */

import { describe, expect, it } from 'vitest';

import { NO_LABEL, formatNodeLabel } from './node-label';

describe('formatNodeLabel', () => {
  it('정상 값은 그대로 돌려준다 — 표기를 바꾸지 않는다', () => {
    expect(formatNodeLabel('스토어 분할 규칙')).toBe('스토어 분할 규칙');
    expect(formatNodeLabel('parse')).toBe('parse');
  });

  it('빈 문자열은 자리 표시로 바꾼다 (외부 참조 노드)', () => {
    expect(formatNodeLabel('')).toBe('(이름 없음)');
    expect(formatNodeLabel('')).toBe(NO_LABEL);
  });

  it('공백뿐인 값도 자리 표시로 바꾼다', () => {
    expect(formatNodeLabel('   ')).toBe(NO_LABEL);
    expect(formatNodeLabel('\t\n')).toBe(NO_LABEL);
  });

  it('값이 없으면 자리 표시로 바꾼다 (필드 누락 응답)', () => {
    expect(formatNodeLabel(null)).toBe(NO_LABEL);
    expect(formatNodeLabel(undefined)).toBe(NO_LABEL);
  });

  it('공백은 잘라내지 않는다 — 앞뒤 공백 있는 이름은 그대로다', () => {
    expect(formatNodeLabel(' 개념 ')).toBe(' 개념 ');
  });
});
