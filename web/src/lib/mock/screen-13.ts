/**
 * 화면 13 목 자료 — 목업 SCREEN-13-STORE-MANAGE.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 305).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 305 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다.
 * 스토어 행 4개(code.rl·knowledge.rl·personal.rl·merged.rl)의 목업 예시 행은
 * 실제 스토어 목록이 있는 자리를 차지하므로 섞지 않는다 (지시 305 규칙 6 —
 * 실제 목록 옆 예시 행 금지, 빈 상태일 때만 예시 행). «메모리» 열의 행 값은
 * 메모리 API 가 없어 목업의 빈 값 «—» 로 둔다.
 */

/**
 * «메모리» 표 머리 열 (목업 :54). 메모리 사용량 API 가 없어 열 머리만 목 자료.
 * 행 메모리 칸은 실제 메모리 값이 없어 목업의 빈 값 «—» (:116) 로 그린다.
 */
export const SCREEN13_MOCK_MEMORY_HEADER = '메모리';

/** 행 메모리 칸의 빈 값 (목업 merged.rl 행의 «—» — 메모리 데이터 없음). */
export const SCREEN13_MOCK_MEMORY_EMPTY = '—';

/** 지시 336 항목 7: 스토어 0건일 때 그리는 목업 예시 행 3개 (SCREEN-13 :58-109 —
 *  code.rl · knowledge.rl · personal.rl, 모두 실행 중). 실제 목록이 있을 때는 그리지
 *  않는다 (규칙 6). 목업 예시 행의 단추(중지·재시작·열기)는 동작 없는 목 단추. */
export const SCREEN13_MOCK_EMPTY_ROWS: Array<{ name: string; sub: string; pid: string; memory: string; checkpoint: string; checkpointSub: string }> = [
  { name: 'code.rl', sub: '코드 / 프로젝트 버킷', pid: 'PID 4821', memory: '412 MB', checkpoint: '2026-12-25 14:02:15', checkpointSub: 'WAL full · parquet 스냅샷' },
  { name: 'knowledge.rl', sub: '지식 / 문서 버킷', pid: 'PID 4822', memory: '186 MB', checkpoint: '2026-12-25 13:58:40', checkpointSub: 'WAL full · parquet 스냅샷' },
  { name: 'personal.rl', sub: '개인 노트 버킷', pid: 'PID 4823', memory: '64 MB', checkpoint: '2026-12-25 14:01:02', checkpointSub: 'WAL full · 마크다운 모드' },
];

/** 지시 336 항목 4: «merged.rl (예정)» 예정 스토어 안내 행 (SCREEN-13 :111-120) —
 *  예시 행이 아니라 목록 끝에 항상 그리는 안내 행. 회색 행, 작업 칸은 상자로 표시. */
export const SCREEN13_MOCK_PLANNED_ROW = {
  name: 'merged.rl (예정)',
  sub: '물리적 통합 시 생성 — 현재 미사용',
  pill: '대기',
  action: '물리적 통합 실행 시 생성 (SCREEN-07)',
};

/**
 * «단일 프로세스 제약» 안내 카드 (목업 :121-126). 화면에 전혀 없던 정적 안내.
 * 카드: 배경 #fffbeb · 테두리 #fde68a · rx10. 제목 #b45309 13·700, 불릿 #92400e 12.
 */
export const SCREEN13_MOCK_CONSTRAINT = {
  /** 카드 제목 (목업 :122). */
  title: '단일 프로세스 제약 (Relate 한계 — §2.1)',
  /** 불릿 4줄 (목업 :123-126) — 목업 글자 그대로. */
  bullets: [
    '· 스토어는 한 프로세스에서만 사용 가능 — 멀티유저·멀티클라이언트 동시 쓰기는 지원되지 않음 (로컬 퍼스트 단일 사용자, P6)',
    '· 라이브 그래프는 RAM 상주 — 페이징 없음. 메모리 사용량이 임계 Near이면 인제스트 일시를 분산하십시오.',
    '· 중지 시 해당 버킷의 검색·인제스트가 중단됩니다. 재시작은 WAL 재생으로 정상 상태 복원됩니다.',
    '· "열기"는 읽기 전용(--read-only) 또는 라이브 팔로우 모드로.studio UI 외부에서 Cypher 직접 쿼리 가능',
  ],
};
