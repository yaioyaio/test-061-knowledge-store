/** 화면 08 목 자료 — 목업 SCREEN-08-GRAPH-EXPLORER.svg 의 예시 값. 서버 값이 생기면 실제 값으로 바꾼다 (지시 300) */
export const MOCK_SCREEN_08_BUCKETS = [
  { label: '코드 / 프로젝트', checked: true },
  { label: '지식 / 문서', checked: true },
  { label: '개인 노트', checked: true },
] as const;
export const MOCK_SCREEN_08_NODE_TYPES = ['Decision · Concept · Symbol', 'Document · Note'] as const;
export const MOCK_SCREEN_08_COMMUNITIES = [
  { label: '아키텍처 규칙', color: '#2563eb' },
  { label: '검색 파사드', color: '#10b981' },
  { label: '링크 / 식별자', color: '#f59e0b' },
  { label: '노트 원본', color: '#8b5cf6' },
  { label: '검수 대기', color: '#9ca3af' },
] as const;
export const MOCK_SCREEN_08_EDGE_TAG_LABEL = '엣지 신뢰도 태그 표시';

/**
 * 지시 349 화면 08 항목 2: 선택 카드 목업 예시 — 아무 노드도 고르지 않은 처음
 * 상태에서 목업 «선택: Decision — 스토어 분할 규칙» 카드(300×160)를 목 자료로
 * 그린다. 노드를 고르면 실제 내용을 그린다 (기존 동작). 조작부 단추 2개는
 * 눌러도 아무 일 하지 않는다 (목업 «상세 보기 (화면 17)» «맥락 보기 (화면 22)»의
 * «(화면 NN)»는 설계 주석 — 붙이지 않는다).
 */
export const MOCK_SCREEN_08_SELECTED = {
  title: '선택: Decision — 스토어 분할 규칙',
  gid: 'ws-local:personal:node-0042',
  tag: 'EXTRACTED',
  tagBg: '#ecfdf5',
  tagColor: '#047857',
  meta: '연결 6 · 커뮤니티: 아키텍처 규칙',
  pathNote: '경로 모드: 이 노드에서 2홉 경로 표시 중',
  detailLabel: '상세 보기',
  contextLabel: '맥락 보기',
} as const;
