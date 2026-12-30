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
