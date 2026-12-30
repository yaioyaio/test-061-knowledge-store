/**
 * 화면 19 목 자료 — 목업 SCREEN-19-MIGRATION-STATUS.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 318).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 318 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다.
 * 화면의 기존 것(제목·부제, 실제 단계 목록(서버 6단계 — 지시 32 D-23), «병합 진행
 * 상태» 제목, 방향·스냅숏·요청·대상 스토어·병합 대상·아카이브 실제 줄, «전환 중
 * 검색 상태 (R-INT-4)» 경고, «취소»·«되돌리기» 단추)은 실제 자료라 목 자료가 아니다.
 */

/** «병합 진행 상태» 카드 진행바의 퍼센트 글자 (목업 :76 «92%») — 병합 내부
 *  진행률은 주는 API 가 없어 목업 값 그대로 (전체 진행률은 단계 수로 계산해
 *  «단계 진행» 카드에 실제 값으로 그려진다 — 별개). */
export const SCREEN19_MOCK_PROGRESS_LABEL = '92%';

/** 지시 388 화면 19: 예시 상태일 때 공통 틀 상태 줄 왼쪽 글 (목업
 *  SCREEN-19 :105 — «전환 진행 중 — 완료까지 약 1분 · 완료 시 통합 모드가
 *  "물리적"으로 전환됩니다»). shell-state.ts 통로로 GlobalShell 에 넘긴다. */
export const SCREEN19_MOCK_TRANSITION_STATUS = '전환 진행 중 — 완료까지 약 1분 · 완료 시 통합 모드가 "물리적"으로 전환됩니다';

/** «병합 완료 후 구조» 섹션 전체 (목업 :85-95) — 완료 후 스토어 구조를 주는
 *  API 가 없어 목업 글자·모양 그대로. 카드 두 장(활성·아카이브)의 제목·설명·알약. */
export const SCREEN19_MOCK_AFTER_STRUCTURE = {
  title: '병합 완료 후 구조',
  activeCard: {
    name: 'ws-local/merged.rl (활성)',
    note: '코드 + 지식 통합 스토어 · 단일 쿼리',
    pill: '읽기/쓰기',
  },
  archiveCard: {
    name: '원본 아카이브 2개 (보존)',
    note: 'code.rl · knowledge.rl — 되돌리기 시 복원 원본',
    pill: '읽기 전용',
  },
};

/** 지시 336 항목 1: 조회 실패·빈 상태(오류)에서 그리는 목업 예시 단계 4개
 *  (목업 SCREEN-19 :52-70 — 대상 선택·스냅샷 생성·병합 진행 중·검증).
 *  서버 단계(6개)가 아닌 목업 글자 그대로이며 실제 단계 카드와 섞지 않는다. */
export const SCREEN19_MOCK_STEPS: Array<{ name: string; desc: string; state: 'done' | 'running' | 'todo' }> = [
  { name: '대상 선택', desc: '코드 + 지식', state: 'done' },
  { name: '스냅샷 생성', desc: '원본 2개 스토어 보존', state: 'done' },
  { name: '병합 진행 중', desc: '노드 1,432 / 1,560', state: 'running' },
  { name: '검증', desc: 'gid 무결성 확인', state: 'todo' },
];

/** 지시 336 항목 1: 목업 예시 «병합 진행 상태» 설명 3줄 (목업 :80-82) — 대상
 *  스토어·병합 대상·아카이브 값을 주는 API 가 없는 오류 상태에서 목업 글자 그대로. */
export const SCREEN19_MOCK_PROGRESS_LINES = [
  '대상 스토어: ws-local/merged.rl (신규 생성)',
  '병합 대상: 코드 (1,204노드) + 지식 (356노드) → gid 보존, 관계 재바인딩',
  '아카이브: ws-local/code.rl, ws-local/knowledge.rl → 읽기 전용 보존 (R-INT-3)',
];
