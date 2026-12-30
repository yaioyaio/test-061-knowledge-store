/**
 * 화면 17 목 자료 — 목업 SCREEN-17-NODE-DETAIL.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 304).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 304 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다.
 * «원본 열기» 단추는 기존 화면 요소(비활성)라 여기 모으지 않고 화면 코드에서
 * 무동작 단정으로 바꾼다 — 새 방침 «비활성 모양 금지» (지시 304 (다)).
 * 연결 카드 4개의 목업 예시 행은 실제 링크 목록이 있는 자리를 차지하므로
 * 섞지 않는다 (지시 304 규칙 6 — 실제 목록 옆 예시 행 금지).
 */

/**
 * 버킷 / 스토어 필드의 스토어 파일 경로 부분 (목업 «개인 노트 · ws-local/personal.rl»
 * 의 «ws-local/personal.rl»). 버킷 이름은 실제 자료(버킷 목록 조회), 스토어 파일
 * 경로는 API에 없어 목업 그대로 (지시 166 «만들지 않는다»는 새 방침이 대신한다).
 */
export const SCREEN17_MOCK_STORE_PATH = 'ws-local/personal.rl';

/** 속성 줄 2개 (목업 monospace 글자 그대로). 실제 속성 묶음 API가 없어 목 자료. */
export const SCREEN17_MOCK_PROP_LINES = ['source_type: markdown', 'indexed: true'];

/** 검수 큐 대기 건수 (목업 «검수 큐 대기 1건»의 «1건»). 검수 큐 카운트 API가 없다. */
export const SCREEN17_MOCK_REVIEW_COUNT = '1건';

/** 본문 요약 목업 두 줄 (목업 따옴표 요약). excerpt가 비었을 때만. */
export const SCREEN17_MOCK_EXCERPT_LINES = ['"프로젝트(버킷)당 Relate 스토어는 1개로', '고정한다. 버킷 = 스토어 = 프로세스 1:1:1."'];
