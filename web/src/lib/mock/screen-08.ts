/** 화면 08 목 자료 — 목업 SCREEN-08-GRAPH-EXPLORER.svg 의 예시 값. 서버 값이 생기면 실제 값으로 바꾼다 (지시 300) */
export const MOCK_SCREEN_08_BUCKETS = [
  { label: '코드 / 프로젝트', checked: true },
  { label: '지식 / 문서', checked: true },
  { label: '개인 노트', checked: true },
] as const;
export const MOCK_SCREEN_08_CONFIDENCE = '전체 (AMBIGUOUS 제외) ▾';
export const MOCK_SCREEN_08_NODE_TYPES = ['Decision · Concept · Symbol', 'Document · Note'] as const;
export const MOCK_SCREEN_08_COMMUNITIES = [
  { label: '아키텍처 규칙', color: '#2563eb' },
  { label: '검색 파사드', color: '#10b981' },
  { label: '링크 / 식별자', color: '#f59e0b' },
  { label: '노트 원본', color: '#8b5cf6' },
  { label: '검수 대기', color: '#9ca3af' },
] as const;
export const MOCK_SCREEN_08_EDGE_TAG_LABEL = '엣지 신뢰도 태그 표시';
