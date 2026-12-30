import { describe, expect, it } from 'vitest';
import { splitNodeLabel } from './graph-label';
describe('splitNodeLabel', () => {
  it('짧은 이름은 한 줄', () => { expect(splitNodeLabel('스토어', 30)).toEqual({ lines: ['스토어'], fontSize: 10 }); });
  it('긴 이름은 두 줄이고 둘째 줄이 말줄임', () => { expect(splitNodeLabel('abcde fghi', 30)).toEqual({ lines: ['abcde', 'fghi'], fontSize: 10 }); expect(splitNodeLabel('abcdefghijklmno', 30)).toEqual({ lines: ['abcde', 'fghi…'], fontSize: 10 }); });
  it('공백에서 끊는다', () => { expect(splitNodeLabel('abcd efg', 22)).toEqual({ lines: ['abcd', 'efg'], fontSize: 9 }); });
  // 지시 356 화면 08 항목 1: 반지름 14 도 두 줄 나누기를 탄다 (예전 «긴…» 한 줄
  // 조기 반환 제거). 새 규칙: fontSize 7, 한 줄 3자 — «긴 이름입니다» 는 공백 뒤로
  // 끊겨 첫 줄 «긴», 둘째 줄 «이름입니다» → 3자 초과라 «이름…».
  it('반지름 14도 두 줄로 나눈다', () => { expect(splitNodeLabel('긴 이름입니다', 14)).toEqual({ lines: ['긴', '이름…'], fontSize: 7 }); });
  // 지시 356 화면 08 항목 1: 글자 크기 4단계 — 26↑ 10, 20↑ 9, 17↑ 8, 그 아래 7.
  it('반지름별 fontSize 10·9·8·7', () => { expect(splitNodeLabel('a', 26).fontSize).toBe(10); expect(splitNodeLabel('a', 17).fontSize).toBe(8); expect(splitNodeLabel('a', 16).fontSize).toBe(7); });
});
