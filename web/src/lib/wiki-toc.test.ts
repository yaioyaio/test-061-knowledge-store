import { describe, expect, it } from 'vitest';
import { extractToc, filterPages } from './wiki-toc';
describe('extractToc', () => {
  it('제목 3단계 뽑는다', () => { expect(extractToc('# A\n## B\n### C\n본문')).toEqual([{ level: 1, text: 'A' }, { level: 2, text: 'B' }, { level: 3, text: 'C' }]); });
  it('#### 는 안 뽑는다', () => { expect(extractToc('#### D')).toEqual([]); });
  it('펜스 안 # 줄은 안 뽑는다', () => { expect(extractToc('# A\n```\n# X\n```\n## B')).toEqual([{ level: 1, text: 'A' }, { level: 2, text: 'B' }]); });
  it('제목 없으면 []', () => { expect(extractToc('본문만')).toEqual([]); });
});
describe('filterPages', () => {
  const items = [{ title: '스토어 분할 규칙' }, { title: '통합 모드' }];
  it('빈 검색어면 그대로', () => { expect(filterPages(items, '  ')).toBe(items); });
  it('부분 일치·대소문자 무시', () => { expect(filterPages([{ title: 'Store Rule' }], 'store')).toHaveLength(1); });
  it('일치 없으면 []', () => { expect(filterPages(items, '없는것')).toEqual([]); });
});
