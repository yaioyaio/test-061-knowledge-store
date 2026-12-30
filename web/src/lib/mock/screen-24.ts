/** 화면 24 목 자료 — 목업 SCREEN-24-DATA-BROWSER.svg 의 예시 값. 서버 값이 생기면 실제 값으로 바꾼다 (지시 297) */
export const MOCK_SCREEN_24_PANEL_LINES = [
  { label: '▾ 내 워크스페이스', color: '#374151', size: 12 },
  { label: '▾ 코드 / 프로젝트', color: '#1d4ed8', size: 12, weight: 600 },
  { label: 'code.rl (1,204)', color: '#6b7280', size: 11 },
  { label: '▸ 지식 / 문서', color: '#374151', size: 12 },
  { label: 'knowledge.rl (356)', color: '#9ca3af', size: 11 },
  { label: '▸ 개인 노트', color: '#374151', size: 12 },
  { label: 'personal.rl (89)', color: '#9ca3af', size: 11 },
  { label: '아카이브', color: '#6b7280', size: 11, weight: 700 },
  { label: 'code.rl (아카이브)', color: '#9ca3af', size: 11 },
  { label: '링크 스토어', color: '#6b7280', size: 11, weight: 700 },
  { label: 'links.rl (gid 참조 214)', color: '#9ca3af', size: 11 },
] as const;
export const MOCK_SCREEN_24_NODE_ROWS = [
  { gid: 'ws-local:personal:node-0042', label: '스토어 분할 규칙', type: 'Decision', bucket: '개인 노트', tag: 'EXTRACTED', tagBg: '#ecfdf5', tagColor: '#047857', source: '결정록.md L12' },
  { gid: 'ws-local:knowledge:node-0117', label: '버킷 = 스토어 = 프로세스', type: 'Concept', bucket: '지식 / 문서', tag: 'EXTRACTED', tagBg: '#ecfdf5', tagColor: '#047857', source: 'REQUIREMENTS §3.2' },
  { gid: 'ws-local:code:sym-0088', label: 'RelateStoreRule', type: 'Symbol', bucket: '코드 / 프로젝트', tag: 'INFERRED', tagBg: '#fffbeb', tagColor: '#b45309', source: 'store.ts L44' },
  { gid: 'ws-local:knowledge:node-0203', label: '통합 모드 파사드', type: 'Concept', bucket: '지식 / 문서', tag: 'AMBIGUOUS', tagBg: '#fef2f2', tagColor: '#b91c1c', source: '결정서 p.3' },
] as const;
export const MOCK_SCREEN_24_MORE_ROW = '… 외 1,645행 (페이지 1/411)';
export const MOCK_SCREEN_24_CONSOLE_QUERY = [
  'MATCH (d:Decision)-[:DECIDES]->(c:Concept)',
  'RETURN d.name AS 결정, c.name AS 개념, d.confidence AS 신뢰도',
  'LIMIT 20',
] as const;
export const MOCK_SCREEN_24_CONSOLE_ROWS = [
  { decision: '스토어 분할 규칙', concept: '버킷 = 스토어 = 프로세스', confidence: '1.0', color: '#6ee7b7' },
  { decision: '멀티유저 보류', concept: '스토어 프로세스 모델 한계', confidence: '0.85', color: '#fcd34d' },
  { decision: '통합 모드 사용자 선택', concept: '검색 파사드', confidence: '1.0', color: '#6ee7b7' },
] as const;
export const MOCK_SCREEN_24_CONSOLE_STATUS = '3 rows · 12ms · planCache: miss';
export const MOCK_SCREEN_24_CONSOLE_NOTES = [
  '주의: 안전 모드(--safe) 권장 — 라벨 없는 CREATE / LIMIT 없는 MATCH 차단',
  '콘솔 쿼리는 대상 버킷 스토어 1개에만 실행됨 — 워크스페이스 전체는 통합 검색(화면 07) 사용',
] as const;
