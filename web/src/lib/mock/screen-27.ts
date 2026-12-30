/**
 * 화면 27 목 자료 — 목업 SCREEN-27-BACKLINKS.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 294).
 *
 * 쓰임: 실제 역링크 목록이 화면에 없을 때(빈 상태)만 목업의 예시 행을 그린다
 * (지시 294 규칙 6 — 실제 자료가 있는 목록 옆에 목업의 예시 행을 섞지 않는다).
 * 목 자료로 그린 요소에는 data-mock="true" 를 붙이고, 조작부(이동 → 단추)는
 * 눌러도 아무 일도 하지 않는다 (새 API 호출·화면 이동을 만들지 않는다).
 */

/** 목 자료 알약(배지) — 목업의 EXTRACTED·INFERRED 알약 모양 (86×20, rx 10). */
export interface MockBadgeSpec {
  label: string;
  /** 알약 배경 (SVG fill). */
  fill: string;
  /** 알약 글자 색 (SVG fill). */
  color: string;
}

/** 목 자료 링크 행 — 목업의 흰색 카드 한 장. */
export interface MockLinkCardSpec {
  /** 카드 제목 (목업 font-size 14 · #111827 · weight 600). */
  title: string;
  badge: MockBadgeSpec;
  /** 알약 오른쪽 주석 (목업 font-size 11 · #6b7280). */
  note: string;
}

/** 목 자료 그룹 — 그룹 제목 + 카드들. */
export interface MockGroupSpec {
  /** 그룹 제목 (목업 font-size 12 · #6b7280 · weight 700). */
  heading: string;
  cards: MockLinkCardSpec[];
}

/** 목업 알약 — EXTRACTED (fill #ecfdf5 · 글자 #047857). */
const MOCK_EXTRACTED: MockBadgeSpec = { label: 'EXTRACTED', fill: '#ecfdf5', color: '#047857' };

/** 목업 알약 — INFERRED (fill #fffbeb · 글자 #b45309). */
const MOCK_INFERRED: MockBadgeSpec = { label: 'INFERRED', fill: '#fffbeb', color: '#b45309' };

/** 목 자료 그룹 — 목업의 두 그룹 (개인 노트 버킷 · 지식/문서 버킷). */
export const SCREEN27_MOCK_GROUPS: MockGroupSpec[] = [
  {
    heading: '개인 노트 버킷 (2)',
    cards: [
      {
        title: '아키텍처 결정록.md — 본 노드의 원본 위치',
        badge: MOCK_EXTRACTED,
        note: '원본 문서 · 클릭 시 해당 줄(L12)로 이동',
      },
      {
        title: '통합 모드 비교 메모 — REFERENCES',
        badge: MOCK_INFERRED,
        note: 'confidence 0.85 · "보류 결정의 근거 문서"',
      },
    ],
  },
  {
    heading: '지식 / 문서 버킷 — 크로스 버킷 (3)',
    cards: [
      {
        title: 'REQUIREMENTS.md §3.2 — DOCUMENTS',
        badge: MOCK_EXTRACTED,
        note: '요구사항 문서가 이 결정을 인용 · gid 참조로 해석 (R-ID-1)',
      },
      {
        title: '버킷 개요 노트 — DECIDES',
        badge: MOCK_EXTRACTED,
        note: '개요 노트가 이 결정으로 귀속',
      },
    ],
  },
];

/** 목 자료 점선 카드 — 목업의 코드/프로젝트 버킷 행 (점선 테두리 흰색 카드). */
export const SCREEN27_MOCK_DASHED = {
  /** 첫째 줄 (목업 font-size 13 · #9ca3af). */
  line1: '코드 / 프로젝트 버킷 (1) — Symbol: RelateStoreRule · IMPLEMENTS (역방향)',
  /** 둘째 줄 (목업 font-size 11 · #9ca3af). */
  line2: '크로스 버킷 링크는 gid 참조로 해석 — 버킷 재배치·모드 전환에도 생존 (R-ID-1)',
};

/** 목 자료 «이동 →» 단추 글자 — 목업과 같은 글자 (76×28, rx 6). */
export const SCREEN27_MOCK_MOVE_LABEL = '이동 →';
