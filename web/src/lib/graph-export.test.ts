import { describe, expect, it } from 'vitest';
import { buildGraphHtml } from './graph-export';
describe('buildGraphHtml', () => {
  it('<!doctype html>로 시작하고 svg 글자를 담는다', () => {
    const out = buildGraphHtml('<svg></svg>', '제목');
    expect(out.startsWith('<!doctype html>')).toBe(true);
    expect(out).toContain('<svg></svg>');
  });
  it('title의 <가 &lt;로 바뀐다', () => {
    expect(buildGraphHtml('<svg></svg>', 'a<b>c&d')).toContain('<title>a&lt;b&gt;c&amp;d</title>');
  });
  it('<script가 없다', () => { expect(buildGraphHtml('<svg></svg>', 'x')).not.toContain('<script'); });
});
