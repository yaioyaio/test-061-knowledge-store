/**
 * 화면 02 목 자료 — 목업 SCREEN-02-CODE-BUCKET.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 322).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 322 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다.
 * 화면의 기존 것(제목 «코드 / 프로젝트 버킷»·부제, 통계 카드 노드·엣지 값(실제
 * stats), «최종 인제스트» 값(실제 커밋 시각), «연결 소스 (N)» 제목, 실제 저장소 행의
 * «저장소 N»·이름·«1:1:1 격리 · 스토어 재구축 없음 (R-BKT-1)»·상태 알약, 품질 게이트
 * 안내, «이 버킷에서 자주 가는 곳»·빠른 이동 3개)는 실제 자료라 목 자료가 아니다.
 */

/** «최종 인제스트» 카드 각주 (목업 :62) — 경고 건수를 주는 API 가 없어 목업 글자
 *  그대로. 실제 각주 자리에 목 자료로 단다. */
export const SCREEN02_MOCK_INGEST_CAPTION = '전체 성공 · 0건 경고';

/** 목업 «연결 소스» 예시 행 2개 (목업 :66-77) — 저장소 목록 전용 API 가 없어 실제
 *  목록은 저장소 인제스트 잡으로 그린다. 실제 자료가 한 건도 없을 때(빈 상태)만
 *  목업 예시 행을 목 자료로 그린다 (지시 6 — 실제 목록 옆 예시 행 금지). 행 모양은
 *  SourceRow 와 같다(높이 52 · 테두리 #e5e7eb · 반지름 8 · 알약 100x24). */
export const SCREEN02_MOCK_SOURCE_ROWS: Array<{
  prefix: string;
  name: string;
  caption: string;
  stateLabel: string;
  stateBg: string;
}> = [
  {
    prefix: '저장소 1',
    name: 'knowledge-store (이 저장소)',
    caption: '1:1:1 격리 · 스토어 재구축 없음 (R-BKT-1)',
    stateLabel: '동기화됨',
    stateBg: '#059669',
  },
  {
    prefix: '저장소 2',
    name: 'relate (외부 오픈소스)',
    caption: '1:1:1 격리 · 스토어 재구축 없음 (R-BKT-1)',
    stateLabel: '대기',
    stateBg: '#6b7280',
  },
];
