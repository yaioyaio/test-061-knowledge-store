/**
 * 화면 01 목 자료 — 목업 SCREEN-01-WORKSPACE-OVERVIEW.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 315).
 *
 * 쓰임: 실제 버킷 목록이 화면에 없을 때(빈 상태 — 버킷 0개)만 목업의 예시 버킷
 * 카드 3장을 그린다 (지시 315 규칙 6 — 실제 자료가 있는 목록 옆에 목업의 예시
 * 행을 섞지 않는다, 지시 294 의 화면 27 과 같은 꼴). 목 자료로 그린 요소에는
 * data-mock="true" 를 붙이고, 조작부(«저장소 관리 →» 등 링크)는 눌러도 아무 일도
 * 하지 않는다 (새 API 호출·화면 이동을 만들지 않는다).
 * 실제 버킷 카드의 자료(버킷명·인제스트 알약·«노드 N · 엣지 N» 카운트·
 * «버킷 대시보드 →» 링크)와 «+ 버킷 추가» 카드는 실제 자료라 목 자료가 아니다.
 */

/** 목 자료 인제스트 알약 — 목업의 알약 모양 (폭은 라벨 길이에 따라 다름, 높이 22·rx 11). */
export interface MockIngestPillSpec {
  label: string;
  /** 알약 배경 (SVG fill). */
  fill: string;
  /** 알약 글자 색 (SVG fill). */
  color: string;
}

/** 목 자료 버킷 카드 한 장 — 목업의 흰색 카드 (316×200, rx 10). */
export interface MockBucketCardSpec {
  /** 카드 제목 (목업 font-size 16 · #111827 · weight 700). */
  name: string;
  pill: MockIngestPillSpec;
  /** «노드 N · 엣지 N» 줄 (목업 font-size 12 · #6b7280). */
  counts: string;
  /** «스토어: …» 줄 (목업 font-size 12 · #6b7280). */
  store: string;
  /** «백엔드: …» 줄 (목업 font-size 12 · #6b7280). */
  backend: string;
  /** 카드 아래 링크 (목업 font-size 12 · #2563eb) — 무동작 조작부. */
  link: string;
}

/** 목업 알약 — 자동 인제스트 (fill #ecfdf5 · 글자 #047857, 목업 :53-54). */
const MOCK_PILL_AUTO: MockIngestPillSpec = { label: '자동 인제스트', fill: '#ecfdf5', color: '#047857' };

/** 목업 알약 — 반자동 시맨틱 추출 (fill #fffbeb · 글자 #b45309, 목업 :62-63). */
const MOCK_PILL_SEMI: MockIngestPillSpec = { label: '반자동 시맨틱 추출', fill: '#fffbeb', color: '#b45309' };

/** 목업 알약 — 마크다운 원본 (fill #f3f4f6 · 글자 #4b5563, 목업 :71-72). */
const MOCK_PILL_MARKDOWN: MockIngestPillSpec = { label: '마크다운 원본', fill: '#f3f4f6', color: '#4b5563' };

/** 목업 예시 버킷 카드 3장 (목업 :51-76) — 빈 상태에서만 그린다. */
export const SCREEN01_MOCK_BUCKET_CARDS: MockBucketCardSpec[] = [
  {
    name: '코드 / 프로젝트',
    pill: MOCK_PILL_AUTO,
    counts: '노드 1,204 · 엣지 3,871',
    store: '스토어: ws-local/code.rl',
    backend: '백엔드: Gortex (실시간)',
    link: '저장소 관리 →',
  },
  {
    name: '지식 / 문서',
    pill: MOCK_PILL_SEMI,
    counts: '노드 356 · 엣지 912',
    store: '스토어: ws-local/knowledge.rl',
    backend: '백엔드: Graphify 시맨틱 패스',
    link: '문서 업로드 →',
  },
  {
    name: '개인 노트',
    pill: MOCK_PILL_MARKDOWN,
    counts: '노드 89 · 엣지 140',
    store: '스토어: ws-local/personal.rl',
    backend: '백엔드: Relate 마크다운 모드',
    link: '노트 열기 →',
  },
];

/** 실제 버킷에 스토어 경로·백엔드 값이 없어 목 자료로 그리는 줄 (지시 333). */
export const MOCK_SCREEN_01_STORE = '스토어: ws-local/bucket.rl';
export const MOCK_SCREEN_01_BACKEND = '백엔드: —';
