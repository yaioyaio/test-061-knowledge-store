/**
 * 화면 28 목 자료 — 목업 SCREEN-28-CODE-GRAPH.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 298).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자·조작부만 목업 글자 그대로
 * 그린다 (지시 298 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다.
 *
 * 규칙 6 (지시 294 화면 27·지시 296 화면 09과 같은 꼴): 호출자 예시 행은 실제
 * 목록이 한 건도 없을 때(빈 상태)만 목 자료로 그린다 — 실제 목록 옆에는 섞지
 * 않는다. 통계 카드·계약 줄·Previews·경로 뷰 카드는 목록 행이 아니라 본문 아래
 * 추가 구조라 목업 순서대로 항상 그린다.
 */

/** 헤더 소스 메타줄 (목업 font-size 12 · 모노스페이스 · #6b7280). */
export const SCREEN28_MOCK_SOURCE_META =
  'src/store/rule.ts:44 · Gortex 실시간 인덱스 · 갱신 2026-12-25 14:02:11';

/** 헤더 신뢰도 알약 (목업 86×20 rx10 · #ecfdf5/#047857 · font-size 10). */
export const SCREEN28_MOCK_CONFIDENCE = { label: 'EXTRACTED', fill: '#ecfdf5', color: '#047857' };

/** 헤더 «· 크로스레포 계약 1» (목업 font-size 11 · #6b7280) — 계약 수 API 없음. */
export const SCREEN28_MOCK_CONTRACT_COUNT = '· 크로스레포 계약 1';

/** 호출자 빈 상태 예시 행 3개 (목업 행 카드 552×64 rx8 · #f9fafb/#e5e7eb). */
export const SCREEN28_MOCK_CALLER_ROWS: Array<{
  /** 행 제목 (목업 font-size 12 · 모노스페이스 · #111827). */
  name: string;
  /** 행 메타 (목업 font-size 11 · 모노스페이스 · #6b7280). */
  meta: string;
  /** 우측 신뢰도 알약 (목업 80×18 rx9 · font-size 9). */
  confidence: { label: string; fill: string; color: string };
}> = [
  {
    name: 'StoreManager.validate()',
    meta: 'src/store/manager.ts:120 · 깊이 1',
    confidence: { label: 'EXTRACTED', fill: '#ecfdf5', color: '#047857' },
  },
  {
    name: 'IngestPipeline.ingest()',
    meta: 'src/ingest/pipeline.ts:88 · 깊이 1',
    confidence: { label: 'EXTRACTED', fill: '#ecfdf5', color: '#047857' },
  },
  {
    name: 'MigrationRunner.run()',
    meta: 'src/migrate/runner.ts:31 · 깊이 2 (크로스레포)',
    confidence: { label: 'INFERRED', fill: '#fffbeb', color: '#b45309' },
  },
];

/** 목록 아래 «호출 체인: …» (목업 font-size 11 · #9ca3af). */
export const SCREEN28_MOCK_CALL_CHAIN =
  '호출 체인: IngestPipeline.ingest() → StoreManager.validate() → RelateStoreRule';

/** 목록 아래 «각 엣지의 해소 방식…» (목업 font-size 11 · #9ca3af). */
export const SCREEN28_MOCK_RESOLVE_NOTE =
  '각 엣지의 해소 방식(tree-sitter / LSP / 계약 매칭)은 소스 보기에서 확인';

/** 영향 범위 통계 카드 2개 (목업 270×88 rx8). */
export const SCREEN28_MOCK_STATS: Array<{
  value: string;
  label: string;
  note: string;
  fill: string;
  border: string;
  valueColor: string;
}> = [
  { value: '3', label: '깨지는 호출자', note: '매개변수 타입 변경 기준', fill: '#fef2f2', border: '#fecaca', valueColor: '#b91c1c' },
  { value: '5', label: '영향받는 테스트', note: '변경 후 실행 권장 테스트', fill: '#fffbeb', border: '#fde68a', valueColor: '#b45309' },
];

/** «크로스레포 계약: …» 줄 (목업 행 카드 556×64 rx8 · #f9fafb/#e5e7eb). */
export const SCREEN28_MOCK_CONTRACT = {
  /** 행 제목 (목업 font-size 12 · weight 600 · #111827). */
  title: '크로스레포 계약: HTTP GET /api/stores/{id}',
  /** 행 메타 (목업 font-size 11 · #6b7280). */
  meta: '제공: knowledge-studio (이 레포) · 소비: admin-console (별도 레포) — 계약 ID: http::GET::/api/stores/{id}',
};

/** «변경 Previews (디스크 미변경)» 블록 (제목 font-size 12 · 700 · #6b7280, 줄 11 · #374151). */
export const SCREEN28_MOCK_PREVIEWS = {
  title: '변경 Previews (디스크 미변경)',
  lines: [
    '· StoreManager.validate() — 호출부 3곳 시그니처 불일치',
    '· 테스트 5개 재작성 필요 (fixture 업데이트 포함)',
    '· admin-console의 계약 소비자 1곳 — 배포 순서 조율 필요',
  ],
};

/** 경로 뷰 카드 제목 (목업 font-size 14 · weight 700 · #111827). */
export const SCREEN28_MOCK_PATH_TITLE = '경로 뷰 — 두 심볼 사이 연결 (예: 프론트엔드 fetch → 핸들러)';

/**
 * 경로 뷰 그래프 (지시 298: 화면에 그림 영역이 없어 목업의 원·선을 그대로 옮긴다).
 * 좌표는 목업 값에서 경로 뷰 카드 배경 rect 의 x·y(20, 566) 를 뺀 값이다.
 */
export const SCREEN28_MOCK_PATH_GRAPH = {
  /** 카드 캔버스 전체 — 지시 349 화면 28 항목 1: 목업에서 그림은 왼쪽 720px 만
   *  쓴다 — viewBox 를 목업 그림 영역(카드 배경 rect 기준 x 24~740, y 52~144)으로
   *  자른다 (이전엔 1240 폭을 880px 자리에 넣어 0.71배로 줄어 들었다). */
  viewBox: '24 52 716 92',
  /** 원 4개 — 목업 circle (cx·cy·r·fill) 에서 카드 x·y 를 뺀 좌표. 원 안 글자 2줄 + 아래 파일 라벨. */
  nodes: [
    { cx: 100, cy: 90, r: 20, fill: '#2563eb', fontSize: 8, lines: ['fetch(', '"/api/stores")'], label: 'frontend.ts:88' },
    { cx: 280, cy: 90, r: 20, fill: '#10b981', fontSize: 8, lines: ['GET /api/', 'stores/{id}'], label: 'routes.ts:12' },
    { cx: 460, cy: 90, r: 20, fill: '#10b981', fontSize: 8, lines: ['Store', 'Handler'], label: 'handler.ts:34' },
    { cx: 640, cy: 90, r: 20, fill: '#f59e0b', fontSize: 7, lines: ['Relate', 'StoreRule'], label: 'rule.ts:44' },
  ],
  /** 선 3개 — 목업 line (x1·y1·x2·y2·stroke, 점선은 dasharray) 에서 카드 x·y 를 뺀 좌표. 선 위 라벨 1줄. */
  edges: [
    { x1: 120, x2: 260, y: 90, stroke: '#2563eb', dash: undefined, label: 'HTTP 계약', labelColor: '#6b7280' },
    { x1: 300, x2: 440, y: 90, stroke: '#2563eb', dash: undefined, label: 'calls', labelColor: '#6b7280' },
    { x1: 480, x2: 620, y: 90, stroke: '#f59e0b', dash: '5 3', label: 'INFERRED 0.85', labelColor: '#b45309' },
  ],
};

/** 그래프 오른쪽 요약 4줄 (목업 순서 — 12/600·11·11·10, 색 #111827·#6b7280·#6b7280·#9ca3af). */
export const SCREEN28_MOCK_PATH_SUMMARY = [
  '경로 요약: 4홉 · 전체 신뢰도 = 가장 약한 홉 (INFERRED 0.85)',
  '경로 모드에서는 각 홉의 해소 방식과 신뢰도가 표시되어,',
  '결정적 해소(tree-sitter/LSP)와 추론(계약 매칭)을 구분한다',
  '코드 그래프 뷰는 코드 버킷(Gortex 실시간 인덱스) 기준 — 실시간 갱신 보장',
];

/** 머리 목업 심볼 이름 (지시 331 1 — 목업 :11 «RelateStoreRule» 모노스페이스
 * 굵게 17px, :12 «Symbol · 코드 / 프로젝트 버킷», :16 «호출자 3 · 피호출 5 ·
 * 크로스레포 계약 1») — gid 없이 들어온 목업 화면 전체를 목 자료로 그릴 때
 * 쓴다. 실제 심볼 라벨은 별도 API가 없어 항상 목업 그대로. */
export const SCREEN28_MOCK_HEADER = {
  symbolName: 'RelateStoreRule',
  symbolKindBucket: 'Symbol · 코드 / 프로젝트 버킷',
  countLine: '호출자 3 · 피호출 5 · 크로스레포 계약 1',
};

/** 탭 알약 글자 꼴 (지시 331 3 — 목업 :22-34 «호출자 (3)» «피호출 (5)» «영향
 * 범위 (8)» «경로» «테스트 (5)» «계약 (1)»). 수 있는 탭은 실제 수, 없는 탭은
 * 목업 수(data-mock). 너비는 목업 rect 값(높이 24·반지름 6). */
export const SCREEN28_MOCK_TABS: Array<{ key: string; label: string; width: string }> = [
  { key: 'callers', label: '호출자 (3)', width: '88px' },
  { key: 'callees', label: '피호출 (5)', width: '88px' },
  { key: 'impact', label: '영향 범위 (8)', width: '120px' },
  { key: 'path', label: '경로', width: '88px' },
  { key: 'tests', label: '테스트 (5)', width: '100px' },
  { key: 'contracts', label: '계약 (1)', width: '100px' },
];
