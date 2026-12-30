export function buildReportMarkdown(data: { keyConcepts: string[]; subsystems: string[]; surprisingLinks: string[]; questions: string[] }): string {
  const sec = (title: string, items: string[]) => {
    const body = items.length ? items.map((x) => `- ${x.replace(/\s*\n\s*/g, ' ')}`) : ['- (없음)'];
    return [`## ${title}`, '', ...body, ''];
  };
  return ['# 그래프 리포트', '', ...sec('핵심 개념', data.keyConcepts), ...sec('서브시스템 (커뮤니티)', data.subsystems), ...sec('놀라운 연결', data.surprisingLinks), ...sec('추천 질문', data.questions)].join('\n');
}
