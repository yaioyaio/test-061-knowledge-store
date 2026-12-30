/**
 * 화면 14 목 자료 — 목업 SCREEN-14-BACKUP-RESTORE.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 306).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 306 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다.
 * 백업 행 3개(전체/개인 노트/코드 그래프 백업)와 아카이브 행 1개(code.rl)의
 * 목업 예시 행은 실제 목록이 있는 자리를 차지하므로 섞지 않는다 (지시 306 규칙 6 —
 * 실제 목록 옆 예시 행 금지, 빈 상태일 때만 예시 행).
 */

/**
 * «복원 정책» 카드 본문 줄 2개 (목업 :116-117). 화면에는 완전 삭제 줄의 축약본
 * 한 줄만 있어 목업의 첫 줄(복원 정책)이 없고 둘째 줄도 축약본이다 — 정적 정책
 * 문구라 API 가 없다. 목업 글자 그대로 둘 줄로 그린다.
 */
export const SCREEN14_MOCK_RESTORE_POLICY_LINES = [
  '복원은 대상 스토어를 새 위치로 생성 후 전환합니다 (기존 스토어 덮어쓰기 없음 — 실수 방지).',
  '완전 삭제는 확인 절차 후 가능하며, 마크다운 원본(P1)은 백업 대상과 무관하게 항상 보존됩니다.',
];

/** 지시 339 항목 9: 백업 0건일 때 그리는 목업 예시 행 3개 (SCREEN-14 :66-95 —
 *  전체 백업 · 개인 노트 백업 · 코드 그래프 백업). 실제 목록이 있을 때는 그리지
 *  않는다 (규칙 6). 예시 행의 단추(복원·삭제)는 동작 없는 목 단추. */
export const SCREEN14_MOCK_BACKUP_ROWS: Array<{ name: string; sub: string; stores: string; storesSub: string; size: string; created: string }> = [
  { name: '전체 백업 — 2026-12-25', sub: '자동 (일 1회) · WAL 체크포인트 이후', stores: 'code + knowledge + personal', storesSub: '스토어 3개', size: '1.2 GB', created: '2026-12-25 03:00' },
  { name: '개인 노트 백업 — 2026-12-24', sub: '수동 · 물리 통합 전환 전', stores: 'personal', storesSub: '스토어 1개', size: '86 MB', created: '2026-12-24 18:22' },
  { name: '코드 그래프 백업 — 2026-12-23', sub: '수동 · 인제스트 파이프라인 검증용', stores: 'code', storesSub: '스토어 1개', size: '640 MB', created: '2026-12-23 11:05' },
];

/** 지시 339 항목 8(다): 아카이브 0건일 때 그리는 목업 예시 행 1개 (SCREEN-14 :102-110 —
 *  code.rl 아카이브 행). 바탕 #f9fafb, 높이 68. 예시 행의 단추(복원 원본·완전 삭제)는
 *  동작 없는 목 단추. 출처·보존일 칸은 주는 API 가 없어 목업 글자 그대로. */
export const SCREEN14_MOCK_ARCHIVE_ROW = {
  name: 'code.rl (아카이브)',
  sub: '물리적 통합 전환 시 원본 보존 (R-INT-3)',
  source: '물리 통합 — 예정 (SCREEN-07)',
  kept: '—',
};
