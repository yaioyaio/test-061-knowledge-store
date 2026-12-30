/**
 * 화면 04 목 자료 — 목업 SCREEN-04-NOTE-EDITOR.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 317).
 *
 * 쓰임: 실제 노트 목록이 화면에 없을 때(빈 상태 — 노트 0개)만 목업의 예시 행
 * 4개를 그린다 (지시 317 규칙 6 — 실제 자료가 있는 목록 옆에 목업의 예시 행을
 * 섞지 않는다, 지시 294 의 화면 27 과 같은 꼴). 목 자료로 그린 요소에는
 * data-mock="true" 를 붙이고, 행 조작부는 눌러도 아무 일도 하지 않는다
 * (새 API 호출·화면 이동을 만들지 않는다).
 * 화면의 기존 것(«노트 검색…» 입력, 실제 노트 행, «+ 새 노트», 에디터 제목·
 * «저장»·«재색인» 단추, 본문 편집 영역, «마크다운이 원본 · 그래프는 파생물
 * (P1)» 각주)은 실제 자료라 목 자료가 아니다.
 */

/** 목 자료 노트 행 한 줄 — 목업 노트 목록 행 (제목 + 아래 줄). */
export interface MockNoteRowSpec {
  /** 행 제목 (목업 font-size 13). */
  title: string;
  /** 제목 아래 줄 (목업 font-size 11). */
  meta: string;
  /** 목업에서 선택된 행인지 — 첫 행만 (#eff6ff 배경, 제목 600). */
  selected: boolean;
  /** 행 높이 (목업: 선택 행 64, 그 밖 56). */
  height: number;
}

/** 목업 노트 목록 예시 행 4개 (목업 :52-63) — 빈 상태에서만 그린다. */
export const SCREEN04_MOCK_NOTE_ROWS: MockNoteRowSpec[] = [
  { title: '아키텍처 결정록', meta: '2026-12-25 · 12개 노트', selected: true, height: 64 },
  { title: '릴리즈 체크리스트', meta: '2026-12-20', selected: false, height: 56 },
  { title: '용어 정의 (지식 스튜디오)', meta: '2026-12-18', selected: false, height: 56 },
  { title: '통합 모드 비교 메모', meta: '2026-12-15', selected: false, height: 56 },
];

/** 목업 본문 줄 한 줄 (목업 :74-79). */
interface MockBodyLine {
  text: string;
  /** 글자 크기 (목업: 제목 15, 줄 13). */
  size: number;
  /** 글자 굵기 (목업: 제목·소제목 700, 줄 400). */
  weight: number;
  color: string;
  /** 다음 줄까지의 줄 간격 (px) — 마지막 줄은 «관련» 줄·상자까지. */
  lineHeight: number;
}

/** 목업 «관련» 줄 한 줄 (목업 :80-81). */
interface MockRelatedLine {
  /** «관련 노트: » «관련 결정: » 라벨 (#374151). */
  label: string;
  /** 링크 부분 (#2563eb). */
  link: string;
  /** 다음 줄·상자까지의 줄 간격 (px). */
  lineHeight: number;
}

/**
 * 지시 334 1: 노트 0건(목 행을 그리는 바로 그 조건)일 때 오른쪽 편집 영역에
 * 그리는 목업 화면 (목업 :66-83) — 머리 띠 파일 이름, 본문 줄, «관련» 줄,
 * 아래 상자. «저장»·«재색인» 단추는 목업 모양(72×26 파랑 · 84×26 흰)의
 * 무동작 단추로 그린다. 목업에는 저장 시각·«저장»·«재색인» 문구가 없다.
 */
export const SCREEN04_MOCK_EDITOR = {
  /** 머리 띠 파일 이름 (목업 :69 — 14px 600 #111827). */
  fileName: '아키텍처 결정록.md',
  /** 본문 줄 (목업 :74-79 — 글자·색·굵기·크기 그대로, lineHeight 는 다음 줄
   *  기준선까지의 목업 간격: 128→164→192→216→240→276→304). */
  bodyLines: [
    { text: '# 아키텍처 결정록', size: 15, weight: 700, color: '#111827', lineHeight: 36 },
    { text: '## 2026-12-25 통합 모드 결정', size: 13, weight: 400, color: '#374151', lineHeight: 28 },
    { text: '- 프로젝트(버킷)당 Relate 스토어는 1개로 고정한다', size: 13, weight: 400, color: '#374151', lineHeight: 24 },
    { text: '- 통합 모드는 사용자 선택, 기본값은 논리적 통합', size: 13, weight: 400, color: '#374151', lineHeight: 24 },
    { text: '- 모든 노드/엣지에 전역 gid를 부여해 링크 생존성을 보장한다', size: 13, weight: 400, color: '#374151', lineHeight: 36 },
    { text: '## 참고', size: 13, weight: 400, color: '#6b7280', lineHeight: 28 },
  ] as MockBodyLine[],
  /** «관련 노트: …» «관련 결정: …» 줄 (목업 :80-81 — 라벨 #374151, 링크 부분
   *  #2563eb, lineHeight 는 다음 줄·상자까지의 목업 간격: 304→328→356). */
  relatedLines: [
    { label: '관련 노트: ', link: '[[용어 정의 (지식 스튜디오)]]', lineHeight: 24 },
    { label: '관련 결정: ', link: '멀티유저 보류 (§6)', lineHeight: 28 },
  ] as MockRelatedLine[],
  /** 아래 상자 (목업 :82-83 — 420×28 · #f9fafb 바탕 · #e5e7eb 테두리 · 11px #6b7280). */
  noteBox: '마크다운이 원본 · 그래프는 파생물 (P1)',
};
