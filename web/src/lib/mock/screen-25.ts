/**
 * 화면 25 목 자료 — 목업 SCREEN-25-TRANSITION-BANNER.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 327).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 327 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다.
 * 배너 조각의 기존 것(배너 상자 — 바탕 #fffbeb·테두리 2px #f59e0b·반지름 10,
 * 동그라미 «!», 제목 «통합 모드 전환 진행 중 — 검색 결과가 부분적일 수 있습니다
 * (R-INT-4)», 본문 «물리적 병합 완료 전까지 논리/물리 모드 결과를 병합하지
 * 않습니다. 전환 완료 배너가 뜰 때까지 결과를 그대로 신뢰하지 마십시오.»,
 * «진행 상황 보기 →» 링크(실제 migrationId 조건부))는 실제 자료라 목 자료가
 * 아니다. 목업의 검색창·결과 행·«전환 완료 시» 안내(:18-43)는 배너 조각이
 * 아니라 배너가 놓이는 화면(검색 등)의 요소라 지시 327 주의대로 손대지 않는다.
 */

/** 배너 오른쪽 진행 알약 (목업 :15-16 «진행 92% ·약 1분») — 전환 진행률·예상
 *  시간을 주는 값이 없어 목업 글자 그대로. 모양은 목업 그대로(높이 26·반지름
 *  13·바탕 #ffffff·테두리 #f59e0b·글자 11px #b45309). 목업 알약은 단추가 아닌
 *  상태 표시라 눌러도 아무 일도 하지 않는 글자로 그린다. */
export const SCREEN25_MOCK_PROGRESS_PILL = '진행 92% ·약 1분';

/** 지시 363: 전환 중일 때만 그리는 목 글자 — 부분 결과 줄·병합 중 예시 카드·전환 완료 시 안내. */
export const SCREEN25_MOCK_PARTIAL_LINE = '부분 결과 — 병합 완료된 스토어만 조회됨';
export const SCREEN25_MOCK_MERGING_CARD_TITLE = 'REQUIREMENTS — §3.2 저장·프로세스 매핑';
export const SCREEN25_MOCK_MERGING_CARD_DESC = '지식 스토어는 병합 진행 중 · 결과 불완전 가능';
export const SCREEN25_MOCK_AFTER_TITLE = '전환 완료 시';
export const SCREEN25_MOCK_AFTER_BODY = '배너가 사라지고, 검색은 단일 병합 스토어(ws-local/merged.rl) 직접 쿼리로 전환됩니다. 원본 스토어는 읽기 전용 아카이브로 보존됩니다.';

/** 지시 365: 전환 중일 때만 공통 틀이 쓰는 글자 — 상단 바 알약(목업 :8 «통합 모드:
 *  전환 중…» 바탕 #fef3c7·글자 #92400e)과 상태 줄(목업 :48 «전환 진행 중 — …»
 *  글자 #b45309). 검색 화면이 meta.transitioning === true 응답을 받았을 때만
 *  그려진다(shell-state.ts 통로). */
export const SCREEN25_MOCK_TRANSITION_PILL = '통합 모드: 전환 중…';
export const SCREEN25_MOCK_TRANSITION_STATUS = '전환 진행 중 — 이 화면은 전환 중 검색 상태 표시(R-INT-4)를 보여줍니다 · 완료 시 자동 갱신';
