/**
 * 화면 05 목 자료 — 목업 SCREEN-05-INGEST-STATUS.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 316).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 316 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다. 목 자료
 * 조작부(«재색인» 단추)는 목업 모양 그대로이나 눌러도 아무 일도 하지 않는다
 * (새 API 호출·화면 이동을 만들지 않는다).
 * 화면의 기존 것(제목·부제, «문서 업로드»·«저장소 연결» 단추, 버킷 행의 실제
 * 버킷명·상태 줄·진행바·상태 라벨, «검수 대기 N건»·«검수 →» 링크)는 실제
 * 자료라 목 자료가 아니다.
 */

/** 버킷 행 «재색인» 단추 (목업 :61-62·:72-73·:83-84 — 세 행 전부) — 버킷 단위
 *  재색인 API 가 없어 목업 모양 그대로 무동작 단추로 그린다. */
export const SCREEN05_MOCK_REINDEX_LABEL = '재색인';

/** «인제스트 로그 (콘솔)» 카드 제목 (목업 :87) — 로그를 주는 API 가 없어 목 자료. */
export const SCREEN05_MOCK_LOG_TITLE = '인제스트 로그 (콘솔)';

/** 목 자료 로그 줄 한 줄 — 글자와 색 (목업 monospace 12px). */
export interface MockLogLineSpec {
  /** 로그 글자 (목업 그대로). */
  text: string;
  /** 글자 색 (SVG fill). */
  color: string;
}

/** 목업 로그 줄 5줄 (목업 :88-92) — 색은 줄마다 목업 값 그대로. */
export const SCREEN05_MOCK_LOG_LINES: MockLogLineSpec[] = [
  { text: '[14:02:11] code: extract 12 files → 34 nodes, 51 edges (EXTRACTED)', color: '#6ee7b7' },
  { text: '[14:02:12] knowledge: semantic pass 3 docs → 9 nodes (INFERRED 0.85)', color: '#93c5fd' },
  { text: '[14:02:13] knowledge: 2 edges AMBIGUOUS → review queue', color: '#fcd34d' },
  { text: '[14:02:15] personal: index 40/89 notes · vector index rebuilt', color: '#6ee7b7' },
  { text: '[14:02:16] store: WAL checkpoint ok · snapshot parquet', color: '#9ca3af' },
];
