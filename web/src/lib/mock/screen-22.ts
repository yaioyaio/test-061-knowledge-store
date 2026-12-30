/**
 * 화면 22 목 자료 — 목업 SCREEN-22-NODE-CONTEXT.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 303).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자·조작부만 목업 글자 그대로
 * 그린다 (지시 303 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙이고,
 * 체크 상자 모양 조작부는 눌러도 아무 일도 하지 않는다 — 새 API 호출·화면 이동을
 * 만들지 않는다. 비활성 모양으로 바꾸지 않는다.
 *
 * 검수 대상 헤더의 목업 엣지 제목·AMBIGUOUS 배지·score 줄은 지시 35 의 «노드
 * 기준 표시» 결정(실제 자료)이 같은 자리를 차지하므로 (가) 로 둔다 (지시 303
 * 보고 ⑤) — 여기 모으지 않는다.
 */

/** 원문 카드 «추정 관계가 발견된 문장…» 2줄 (목업 font-size 11 · #6b7280). */
export const SCREEN22_MOCK_INFERRED_SENTENCE = [
  '추정 관계가 발견된 문장 — 두 개념(파사드, 스토어 분할 규칙)이',
  '같은 문맥에서 언급되어 REFERENCES 관계로 추정됨',
];

/** «관련 원문 노드» 섹션 (라벨 font-size 11 · 700 · #6b7280). */
export const SCREEN22_MOCK_RELATED_NODES = {
  heading: '관련 원문 노드',
  /** 행 (목업 흰 행 512×44 rx6 · #e5e7eb 테두리 — 제목 12 · #111827, 메타 10 · #9ca3af). */
  nodes: [
    { title: 'Concept: 통합 모드 파사드', meta: '이 문서에서 추출 · INFERRED 0.85' },
    { title: 'Decision: 스토어 분할 규칙', meta: '개인 노트에서 추출 · EXTRACTED 1.0' },
  ],
};

/** 원문 카드 하단 안내 (목업 font-size 11 · #9ca3af). */
export const SCREEN22_MOCK_ORIGINAL_NOTE = '원문 클릭 시 해당 위치로 이동 · 원본 PDF는 보존';

/**
 * «신뢰도 루브릭 (Graphify)» 블록 (목업 글자 그대로).
 * 바는 목업 치수 그대로 — 배경 360×8 rx4 #e5e7eb, 채움 198/360 (= 55%) #ef4444.
 */
export const SCREEN22_MOCK_RUBRIC = {
  /** 라벨 (목업 font-size 11 · 700 · #6b7280). */
  title: '신뢰도 루브릭 (Graphify)',
  /** 값 줄 (목업 font-size 12 · #b91c1c). */
  value: '0.55 — speculative (추정)',
  /** 스케일 2줄 (목업 font-size 11 · #6b7280). */
  scale: ['0.95 명시적 참조 → 0.85 강한 근거 → 0.75 합리적', '→ 0.65 이름 유사만 → 0.55 추측'],
  /** 채움 폭 비율 — 목업 198/360. */
  fillPercent: '55%',
};

/**
 * 검수 체크리스트 상자는 목업 글자(항목 3줄)가 기존 화면에 있어(가) 화면 코드에
 * 그대로 둔다 — 여기 모으지 않는다. 상자는 화면 코드의 목 자료 단추로 그린다
 * (체크 2개 #2563eb 배경 + 흰 체크, 빈 1개 흰 배경 #9ca3af 테두리 — 지시 303 (다)).
 */

/** «일괄 승인 시 체크리스트 생략…» 줄 (목업 font-size 11 · #9ca3af). */
export const SCREEN22_MOCK_BULK_NOTE = '일괄 승인 시 체크리스트 생략 — 신중 사용 권장';

/** «에이전트 지침…» 줄 (목업 font-size 11 · #9ca3af). */
export const SCREEN22_MOCK_AGENT_NOTE = '에이전트 지침: 낮은 신뢰도 노드는 근거 먼저 제시 (R-SEA-4)';

/**
 * 지시 340 항목 4: 머리 상자의 목업 점수 줄 (목업 :55 — font-size 11 · #6b7280).
 * 실제 점수·출처 API가 없어 목업 글자 그대로 data-mock 으로 그린다.
 */
export const SCREEN22_MOCK_SCORE_LINE = 'score 0.55 (추정) · 출처: 시맨틱 추출 · 지식 버킷';

/**
 * 지시 340 항목 6: 원문 카드 인용 상자 (목업 :65-68 — 512×88, 바탕 #f9fafb,
 * 반지름 6, 글자 12px #374151 세 줄). «파사드»·«재정렬»은 파랑 굵게(tspan).
 * 원문을 읽지 못할(contextAvailable 거짓) 때 이 아래에 목 자료로 그린다.
 */
export const SCREEN22_MOCK_QUOTE_LINES: Array<Array<{ text: string; strong?: boolean }>> = [
  [{ text: '"…통합 모드는 사용자가 선택하며, 기본값은 논리적 통합이다.' }],
  [{ text: '검색 ' }, { text: '파사드', strong: true }, { text: '가 워크스페이스 수준에서 각 버킷 스토어를' }],
  [{ text: '순차/병렬 쿼리하고 결과를 ' }, { text: '재정렬', strong: true }, { text: '하여 전달한다…"' }],
];
