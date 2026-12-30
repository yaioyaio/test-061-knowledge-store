/**
 * 화면 03 목 자료 — 목업 SCREEN-03-KNOWLEDGE-BUCKET.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 323).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 323 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다.
 * 화면의 기존 것(제목 «지식 / 문서 버킷»·부제, 통계 카드 노드·엣지 값(실제 stats),
 * «최종 업로드» 값(실제 커밋 시각), «최근 문서 (N)» 제목, 실제 문서 행의 «문서 N»·
 * 이름(실제 sourceRef)·«1:1:1 격리 · 스토어 재구축 없음 (R-BKT-1)»·«추출 완료»/
 * «추출 중»/«실패» 알약, 선별 인제스트 안내, «이 버킷에서 자주 가는 곳»·빠른 이동
 * 3개)는 실제 자료라 목 자료가 아니다.
 */

/** «최종 업로드» 카드 각주 (목업 :62) — 대기 문서·이미지 건수를 세는 칸이 없어
 *  목업 글자 그대로. 실제 각주 자리에 목 자료로 단다. */
export const SCREEN03_MOCK_UPLOAD_CAPTION = '문서 2건 · 이미지 1건 대기';

/** 목업 «최근 문서» 예시 행 2개 (목업 :66-77) — 문서 목록 전용 API 가 없어 실제
 *  목록은 문서 업로드 인제스트 잡으로 그린다. 실제 자료가 한 건도 없을 때(빈 상태)만
 *  목업 예시 행을 목 자료로 그린다 (지시 6 — 실제 목록 옆 예시 행 금지). 행 모양은
 *  SourceRow 와 같다(높이 52 · 테두리 #e5e7eb · 반지름 8 · 알약 100x24). */
export const SCREEN03_MOCK_DOC_ROWS: Array<{
  prefix: string;
  name: string;
  caption: string;
  stateLabel: string;
  stateBg: string;
}> = [
  {
    prefix: '문서 1',
    name: '아키텍처-결정서.pdf',
    caption: '1:1:1 격리 · 스토어 재구축 없음 (R-BKT-1)',
    stateLabel: '추출 완료',
    stateBg: '#059669',
  },
  {
    prefix: '문서 2',
    name: '릴리즈-가이드.docx',
    caption: '1:1:1 격리 · 스토어 재구축 없음 (R-BKT-1)',
    stateLabel: '추출 중',
    stateBg: '#2563eb',
  },
];

export const SCREEN03_MOCK_LAST_UPLOAD = '어제';
