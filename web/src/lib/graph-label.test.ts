import { describe, expect, it } from 'vitest';
import { splitNodeLabel } from './graph-label';
describe('splitNodeLabel', () => {
  it('짧은 이름은 한 줄', () => { expect(splitNodeLabel('스토어', 30)).toEqual({ lines: ['스토어'], fontSize: 10 }); });
  it('긴 이름은 두 줄이고 둘째 줄이 말줄임', () => { expect(splitNodeLabel('abcde fghi', 30)).toEqual({ lines: ['abcde', 'fghi'], fontSize: 10 }); expect(splitNodeLabel('abcdefghijklmno', 30)).toEqual({ lines: ['abcde', 'fghi…'], fontSize: 10 }); });
  it('공백에서 끊는다', () => { expect(splitNodeLabel('abcd efg', 22)).toEqual({ lines: ['abcd', 'efg'], fontSize: 9 }); });
  it('반지름 14는 한 줄만', () => { expect(splitNodeLabel('긴 이름입니다', 14)).toEqual({ lines: ['긴…'], fontSize: 8 }); });
  it('반지름별 fontSize 10·9·8', () => { expect(splitNodeLabel('a', 26).fontSize).toBe(10); expect(splitNodeLabel('a', 17).fontSize).toBe(9); expect(splitNodeLabel('a', 16).fontSize).toBe(8); });
});
