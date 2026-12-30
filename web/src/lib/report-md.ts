export function buildReportMarkdown(data: { keyConcepts: string[]; subsystems: string[]; surprisingLinks: string[]; questions: string[]; meta?: { nodeTotal?: number | null; edgeTotal?: number | null; communityCount?: number | null; orphanCount?: number | null } }): string {
  const sec = (title: string, items: string[]) => {
    const body = items.length ? items.map((x) => `- ${x.replace(/\s*\n\s*/g, ' ')}`) : ['- (없음)'];
    return [`## ${title}`, '', ...body, ''];
  };
  const m = data.meta;
  const hasMeta = m && [m.nodeTotal, m.edgeTotal, m.communityCount, m.orphanCount].some((v) => typeof v === 'number');
  const summary = hasMeta ? [`노드 ${typeof m.nodeTotal === 'number' ? m.nodeTotal : '—'} · 엣지 ${typeof m.edgeTotal === 'number' ? m.edgeTotal : '—'} · 커뮤니티 ${typeof m.communityCount === 'number' ? m.communityCount : '—'} · 고아 노드 ${typeof m.orphanCount === 'number' ? m.orphanCount : '—'}`, ''] : [];
  return ['# 그래프 리포트', '', ...summary, ...sec('핵심 개념', data.keyConcepts), ...sec('서브시스템 (커뮤니티)', data.subsystems), ...sec('놀라운 연결', data.surprisingLinks), ...sec('추천 질문', data.questions)].join('\n');
}
