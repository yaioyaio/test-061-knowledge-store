import { describe, expect, it } from 'vitest';
import { toCsv } from './csv';
describe('toCsv', () => {
  it('쉼표·큰따옴표·줄바꿈을 감싸고 안의 큰따옴표는 겹친다', () => {
    expect(toCsv(['a'], [['x,y'], ['a"b'], ['a\nb']])).toContain('"x,y"\r\n"a""b"\r\n"a\nb"');
  });
  it('BOM과 \\r\\n을 쓴다', () => {
    const out = toCsv(['a'], [['1']]);
    expect(out.charCodeAt(0)).toBe(0xFEFF);
    expect(out).toContain('\r\n');
  });
  it('= 로 시작하는 칸 앞에 작은따옴표를 붙인다', () => {
    expect(toCsv(['a'], [['=1+1']])).toContain("'=1+1");
  });
});
