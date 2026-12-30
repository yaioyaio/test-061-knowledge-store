/**
 * 화면 07 목 자료 — 목업 SCREEN-07-UNIFIED-SEARCH.svg 의 예시 값 (지시 334).
 * 서버 값이 생기면 실제 값으로 바꾼다.
 *
 * 쓰임: 검색 전 상태(!hasSearched)에 목업의 예시 결과 카드 4장과 칩 줄 오른쪽
 * «스토어 3개 쿼리 · 42ms» 를 목 자료로 그린다 (지시 334 1·2). 실제 검색 결과가
 * 있으면 실제 값만 그린다 (규칙 6 — 실제 목록 옆 예시 행 미혼합). 목 자료로
 * 그린 요소에는 data-mock="true" 를 붙이고, 카드는 조작부가 없다.
 */

/** 목업 결과 카드 한 장 (목업 :64-102). */
export interface MockSearchCardSpec {
  /** 카드 제목 (목업 15px 600 — 네 번째 카드만 #9ca3af). */
  title: string;
  /** 유형 알약 글자 (목업 64×20 · #f3f4f6 바탕 · #4b5563 글자). */
  type: string;
  /** 신뢰도 알약 글자 (EXTRACTED·INFERRED 86×20, AMBIGUOUS 96×20). */
  confidenceTag: 'EXTRACTED' | 'INFERRED' | 'AMBIGUOUS';
  /** «버킷 · 스토어 경로» 줄 (목업 11px #6b7280 — 네 번째 카드만 #9ca3af). */
  meta: string;
  /** 발췌 (목업 12px #6b7280 — 네 번째 카드만 #9ca3af). */
  excerpt: string;
  /** 오른쪽 점수 (목업 14px 700 — 파랑 #2563eb, 네 번째 카드만 #9ca3af). */
  score: string;
  /** 네 번째 카드 — 검수 큐로 가는 AMBIGUOUS (점선 테두리 + 회색 글자). */
  ambiguous: boolean;
}

/** 목업 결과 카드 예시 4장 (목업 :64-102) — 검색 전 상태에서만 그린다. */
export const SCREEN07_MOCK_CARDS: MockSearchCardSpec[] = [
  {
    title: '아키텍처 결정록 — 스토어 분할 결정 (2026-12-25)',
    type: 'Note',
    confidenceTag: 'EXTRACTED',
    meta: '개인 노트 · ws-local/personal.rl',
    excerpt: '"프로젝트(버킷)당 Relate 스토어는 1개로 고정… 버킷 = 스토어 = 프로세스 매핑"',
    score: '0.94',
    ambiguous: false,
  },
  {
    title: 'REQUIREMENTS — §3.2 저장·프로세스 매핑',
    type: 'Document',
    confidenceTag: 'EXTRACTED',
    meta: '지식 / 문서 · ws-local/knowledge.rl',
    excerpt: '"버킷 = 스토어 = 프로세스 (1:1:1) — Relate의 스토어당 1그래프 제약을 제품 구조에 내장"',
    score: '0.91',
    ambiguous: false,
  },
  {
    title: 'Symbol: RelateStoreRule (code.rl)',
    type: 'Symbol',
    confidenceTag: 'INFERRED',
    meta: '코드 / 프로젝트 · ws-local/code.rl · confidence 0.85',
    excerpt: '"스토어 규칙 검증 로직 — 버킷당 스토어 1개 강제, 크로스 스토어 쿼리 차단"',
    score: '0.78',
    ambiguous: false,
  },
  {
    title: 'Concept: 통합 모드 파사드 (검수 큐 이동)',
    type: 'Concept',
    confidenceTag: 'AMBIGUOUS',
    meta: '지식 / 문서 · 기본 검색 제외 · R-SEA-4',
    excerpt: '"통합 모드 전환 시 파사드 동작 방식에 대한 추론 관계 — 검수 필요"',
    score: '0.61',
    ambiguous: true,
  },
];

/** 신뢰도 알약 색 (목업 — 실제 행의 confidencePillStyle과 같은 값). */
export const SCREEN07_MOCK_CONFIDENCE_PILL: Record<MockSearchCardSpec['confidenceTag'], { background: string; color: string; width: number }> = {
  EXTRACTED: { background: '#ecfdf5', color: '#047857', width: 86 },
  INFERRED: { background: '#fffbeb', color: '#b45309', width: 86 },
  AMBIGUOUS: { background: '#fef2f2', color: '#b91c1c', width: 96 },
};

/**
 * 칩 줄 오른쪽 문구 (목업 :62 «스토어 3개 쿼리 · 42ms») — 검색 전 상태에서만
 * 목 자료로 그린다. 검색 후에는 실제 스토어 수·시간으로 바뀐다.
 */
export const SCREEN07_MOCK_META = '스토어 3개 쿼리 · 42ms';
