import { describe, expect, it } from 'vitest';
import { buildReportMarkdown } from './report-md';
describe('buildReportMarkdown', () => {
  const data = { keyConcepts: ['a'], subsystems: ['b'], surprisingLinks: ['c'], questions: ['d'] };
  it('네 절 제목이 순서대로 있다', () => {
    const out = buildReportMarkdown(data);
    expect(out.indexOf('## 핵심 개념')).toBeLessThan(out.indexOf('## 서브시스템 (커뮤니티)'));
    expect(out.indexOf('## 서브시스템 (커뮤니티)')).toBeLessThan(out.indexOf('## 놀라운 연결'));
    expect(out.indexOf('## 놀라운 연결')).toBeLessThan(out.indexOf('## 추천 질문'));
  });
  it('항목은 - 로 시작한다', () => { expect(buildReportMarkdown(data)).toContain('- a'); });
  it('빈 목록은 - (없음)', () => { expect(buildReportMarkdown({ keyConcepts: [], subsystems: [], surprisingLinks: [], questions: [] })).toContain('- (없음)'); });
  it('줄바꿈 든 항목이 한 줄이 된다', () => { expect(buildReportMarkdown({ keyConcepts: ['a\nb'], subsystems: [], surprisingLinks: [], questions: [] })).toContain('- a b'); });
  it('같은 입력 두 번이 같은 글이다', () => { expect(buildReportMarkdown(data)).toBe(buildReportMarkdown(data)); });
});

describe('meta 요약 줄', () => {
  it('meta가 있으면 요약 줄이 들어간다', () => {
    const out = buildReportMarkdown({ keyConcepts: ['a'], subsystems: [], surprisingLinks: [], questions: [], meta: { nodeTotal: 1649, edgeTotal: 4923, communityCount: 4, orphanCount: 12 } });
    expect(out).toContain('노드 1649 · 엣지 4923 · 커뮤니티 4 · 고아 노드 12');
  });
  it('meta가 없으면 기존 글과 같다', () => {
    const data = { keyConcepts: ['a'], subsystems: ['b'], surprisingLinks: ['c'], questions: ['d'] };
    expect(buildReportMarkdown(data)).toBe(buildReportMarkdown({ ...data }));
  });
});
