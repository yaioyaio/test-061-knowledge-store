/**
 * 화면 09 목 자료 — 목업 SCREEN-09-WIKI-VIEW.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 296).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자·조작부만 목업 글자 그대로
 * 그린다 (지시 296 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙이고,
 * 조작부(«원본 노트 열기»·«그래프에서 보기» 단추)는 눌러도 아무 일도 하지
 * 않는다 — 새 API 호출·화면 이동을 만들지 않는다.
 *
 * 규칙 6 (지시 294 화면 27과 같은 꼴): 왼쪽 트리의 예시 행(그룹 제목 + 페이지 행)은
 * 실제 페이지 목록이 화면에 없을 때(빈 상태)만 목 자료로 그린다 — 실제 목록 옆에는
 * 섞지 않는다. 본문 카드의 «관련 개념»·«이 페이지를 만든 결정»·«이 페이지의 그래프
 * 근거» 블록과 단추 2개는 본문 아래 추가 구조라 목업 순서대로 항상 그린다.
 */

/** 목 자료 트리 그룹 — 그룹 제목 + 페이지 행들. */
export interface MockTreeGroupSpec {
  /** 그룹 제목 (목업 font-size 11 · #6b7280 · weight 700). */
  heading: string;
  /** 그룹 안 페이지 행 (목업 font-size 11 · #374151). 첫 그룹 첫 행은 선택 모양. */
  pages: string[];
  /** 그룹 앞에 구분선이 있는가 (목업 «보조» 그룹 앞). */
  divider?: boolean;
}

/** 목 자료 왼쪽 트리 — 목업의 예시 그룹 4개 (지시 296 (다), 빈 상태 전용). */
export const SCREEN09_MOCK_TREE_GROUPS: MockTreeGroupSpec[] = [
  {
    heading: '아키텍처 규칙 (5)',
    pages: ['스토어 분할 규칙', '버킷 = 스토어 = 프로세스', '전역 gid 체계', '통합 모드 파사드', '신뢰도 태그 스키마'],
  },
  {
    heading: '검색 파사드 (3)',
    pages: ['하이브리드 검색', '재정렬 가중치', '버킷 필터'],
  },
  {
    heading: '결정 사항 (4)',
    pages: ['멀티유저 보류', '앱 범위 (웹 우선)', '버킷 삭제 = 아카이브', '수동 링크 허용'],
  },
  {
    heading: '보조',
    divider: true,
    pages: ['고아 노드 페이지', '검수 대기 페이지'],
  },
];

/** 왼쪽 카드 하단 «생성: 그래프 → 위키 변환» (목업 font-size 10 · #9ca3af). */
export const SCREEN09_MOCK_GENERATED_NOTE = '생성: 그래프 → 위키 변환';

/** 본문 브레드크럼 (목업 font-size 11 · #9ca3af). 실제 그룹 값이 없어 목업 그대로. */
export const SCREEN09_MOCK_BREADCRUMB = '아키텍처 규칙 › 스토어 분할 규칙';

/** 본문 머리 신뢰도 알약 — 위키 페이지에 신뢰도 태그 값이 없어 목업 그대로. */
export const SCREEN09_MOCK_CONFIDENCE = { label: 'EXTRACTED', fill: '#ecfdf5', color: '#047857' };

/** «관련 개념» 블록 (제목 font-size 15 · #111827 · weight 700, 링크 font-size 13 · #2563eb). */
export const SCREEN09_MOCK_RELATED = {
  title: '관련 개념',
  links: ['· 버킷 = 스토어 = 프로세스', '· 전역 gid 체계', '· 통합 모드 파사드'],
};

/** «이 페이지를 만든 결정» 블록 (제목·링크 스타일은 «관련 개념»과 같음). */
export const SCREEN09_MOCK_DECISIONS = {
  title: '이 페이지를 만든 결정',
  links: [
    '· 스토어 분할 규칙 결정 (2026-12-25) — 아키텍처 결정록.md L12',
    '· 멀티유저 보류 결정 — §6 리스크 참조',
  ],
};

/** «이 페이지의 그래프 근거 (출처)» 박스 (목업 444×120 rx8 · #f9fafb/#e5e7eb). */
export const SCREEN09_MOCK_SOURCE = {
  /** 박스 제목 (font-size 11 · #6b7280 · weight 700). */
  title: '이 페이지의 그래프 근거 (출처)',
  /**monospace 줄 3개 (font-size 11 · #374151). */
  lines: [
    '노드: ws-local:personal:node-0042 (Decision, EXTRACTED 1.0)',
    '엣지: DECIDES → 버킷=스토어=프로세스 · REFERENCES → 전역 gid',
    '원본: 아키텍처 결정록.md · REQUIREMENTS.md §3.2',
  ],
  /** 박스 아래 주석 (font-size 10 · #9ca3af). */
  note: '위키는 파생물(P1) — 그래프 재구축 시 자동 재생성, 원본 편집은 노트에서',
};

/** «원본 노트 열기» 단추 글자 (목업 130×30 rx6 · #2563eb 흰 글자 font-size 12). */
export const SCREEN09_MOCK_OPEN_NOTE = '원본 노트 열기';

/** «그래프에서 보기» 단추 글자 (목업 130×30 rx6 · 흰 배경 #d1d5db 테두리 · 글자 #374151). */
export const SCREEN09_MOCK_VIEW_GRAPH = '그래프에서 보기';
