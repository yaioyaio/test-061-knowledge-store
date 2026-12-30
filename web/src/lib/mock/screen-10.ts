/**
 * 화면 10 목 자료 — 목업 SCREEN-10-GRAPH-REPORT.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 313).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 313 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다.
 * 통계 카드의 레이블·값(실제 meta)과 «자동 클러스터링 결과» 각주(기존)는 목 자료가
 * 아니고, 안내 카드 줄1은 실제 meta.note 슬롯이라 목 자료가 아니다 (지시 313 (가)).
 * 목업의 예시 행(핵심 개념 바+숫자, 서브시스템 노드/내부 엣지 수, 놀라운 연결
 * 신뢰도 알약, 추천 질문 예시)은 실제 목록 자리라 섞지 않는다 (규칙 6).
 */

/** 노드 통계 카드 각주 (목업 :54 «EXTRACTED 1,382 · INFERRED 245»). 신뢰도별 분해는 주는 API 가 없어 목 자료. */
export const SCREEN10_MOCK_NODE_NOTE = 'EXTRACTED 1,382 · INFERRED 245';

/** 엣지 통계 카드 각주 (목업 :58 «결정적 3,914 · 추론 1,009»). 결정적/추론 분해는 주는 API 가 없어 목 자료. */
export const SCREEN10_MOCK_EDGE_NOTE = '결정적 3,914 · 추론 1,009';

/** 고아 노드 통계 카드 각주 (목업 :66 «문서 추출 8 · 코드 4 — 연결 검토 필요»). 출처 분해는 주는 API 가 없어 목 자료. */
export const SCREEN10_MOCK_ORPHAN_NOTE = '문서 추출 8 · 코드 4 — 연결 검토 필요';

/** 안내 카드 줄2 (목업 :136). 내보내기 형식 설명은 정적 문구라 목 자료. */
export const SCREEN10_MOCK_EXPORT_NOTE = '내보내기 형식은 Graphify의 GRAPH_REPORT.md와 동일한 구조를 따릅니다.';

/**
 * 지시 335 1: 핵심 개념 예시 행 (목업 :71-90) — 이름·연결 수·막대 폭(200 기준).
 * 연결 수는 응답에 없어 (ReportResponse.keyConcepts 는 이름만) 실제 이름 옆에도
 * 목업 값(38/31/27/19)을 목 자료로 붙인다. 막대 폭은 수에 비례한 목업 값.
 */
export const SCREEN10_MOCK_KEY_CONCEPTS = [
  { name: '버킷 = 스토어 = 프로세스', count: 38, bar: 200 },
  { name: '통합 검색 파사드', count: 31, bar: 163 },
  { name: '전역 gid 체계', count: 27, bar: 142 },
  { name: '신뢰도 태그 스키마', count: 19, bar: 100 },
];

/** 지시 335 1: 실제 이름 행에 붙이는 목업 연결 수·막대 폭 (위 예시와 같은 값, 행 순서대로). */
export const SCREEN10_MOCK_KEY_COUNTS = [38, 31, 27, 19];
export const SCREEN10_MOCK_KEY_BARS = [200, 163, 142, 100];

/** 지시 335 2: 서브시스템 예시 행 (목업 :92-107) — 이름·노드 수·내부 엣지 수. 수는 응답에 없어 목 자료. */
export const SCREEN10_MOCK_SUBSYSTEMS = [
  { name: '아키텍처 규칙', nodes: 214, edges: 612 },
  { name: '검색 파사드', nodes: 186, edges: 441 },
  { name: '노트 원본', nodes: 309, edges: 528 },
  { name: '링크 / 식별자', nodes: 142, edges: 305 },
];

/** 지시 335 6: 놀라운 연결 예시 항목 (목업 :113-131) — 관계·설명·점수 알약 글자. 모두 목 자료. */
export const SCREEN10_MOCK_SURPRISES = [
  { rel: '스토어 분할 규칙 —REFERENCES→ 조직도.png', desc: '개인 노트 ↔ 지식 버킷 · 크로스 버킷 · 확인 필요', score: '0.65 확인' },
  { rel: 'RelateStoreRule —DECIDES→ 통합 모드 파사드', desc: '코드 → 개념 역방향 · 결정이 개념을 귀속', score: '0.85' },
  { rel: '릴리즈-가이드.docx 버전 정책 —REFERENCES→ 스토어 분할 규칙', desc: '문서 → 결정 · 외부 문서가 내부 결정 참조', score: '0.75' },
];

/** 지시 335 7: 추천 질문 예시 (목업 :137-140) — 첫 항목은 목업에서 두 줄로 꺾인다. 모두 목 자료. */
export const SCREEN10_MOCK_QUESTIONS = [
  '스토어 분할 규칙에 의존하는 심볼 중 테스트는 없는 것은?',
  '검색 파사드에서 외부로 나가는 링크는?',
  '고아 노드 12개 중 문서 추출분은?',
  '크로스레포 계약 소비자는 어디인가?',
];

/** 지시 335 8: 안내 카드 둘째 줄 (목업 :134) — meta.note 가 없을 때 목업 글자를 목 자료로 그린다. */
export const SCREEN10_MOCK_LOW_CONF_NOTE = '신뢰도가 낮은 연결(0.85 미만)은 "확인 필요"로 분리 표기하고 검수 큐로 보냅니다 (R-SEA-4). 원본 데이터는 변경되지 않습니다.';
