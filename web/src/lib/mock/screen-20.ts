/**
 * 화면 20 목 자료 — 목업 SCREEN-20-REPO-INGEST.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 319).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 319 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다. 목 자료
 * 조작부(«백엔드 선택» 라디오 2개, 행 «상세» 단추)는 목업 모양 그대로 그리되
 * 눌러도 아무 일도 하지 않는다 (새 API 호출·화면 이동을 만들지 않는다).
 * 화면의 기존 것(제목·부제, «저장소 연결» 폼 전체, «연결된 저장소 (N)» 제목,
 * 실제 저장소 행의 이름·상태 알약·«저장소 인제스트 · 날짜» 줄·진행률 바, 진행 중
 * 행의 «해제» 단추(지시 218 HA), 품질 게이트 안내)는 실제 자료라 목 자료가 아니다.
 */

/** «백엔드 선택» 라디오 2개 (목업 :55-60) — 백엔드 선택을 주는 API 가 없어
 *  목업 모양 그대로 무동작. 첫 번째가 선택된 모양(목업 :56-58), 두 번째는
 *  빈 원(목업 :59-60). */
export const SCREEN20_MOCK_BACKEND_LABEL = '백엔드 선택';
export const SCREEN20_MOCK_BACKEND_OPTIONS: Array<{ label: string; selected: boolean }> = [
  { label: 'Gortex 실시간', selected: true },
  { label: 'Graphify 스냅샷', selected: false },
];

/** 행 «상세» 단추 (목업 :74-75·:85-86 — 두 행 모두) — 저장소 상세 API 가 없어
 *  목업 모양 그대로 무동작 단추로 그린다. */
export const SCREEN20_MOCK_DETAIL_LABEL = '상세';

/** 진행 중 행 «인제스트 중 62%» 각주 (목업 :70 알약 글자) — 진행률 숫자를 주는
 *  API 가 없어 목업 값 그대로. 실제 상태 알약 «인제스트 중» 은 실제 자료라 유지하고
 *  이 각주를 설명 줄 아래에 단다. 목업 저장소 1 의 설명 줄 «Gortex 실시간 감시 ·
 *  파일 변경 시 자동 갱신 · 크로스레포 계약 매칭 대기»(:71) 는 실제 행 설명 자리
 *  («저장소 인제스트 · 날짜») 와 같은 자리라 실제 자료가 채움 (지시 308 선례). */
export const SCREEN20_MOCK_PROGRESS_NOTE = '인제스트 중 62%';

/** 저장소 2 설명 각주 (목업 :83) — 노드·엣지 수·마지막 인제스트 시각을 주는 API 가
 *  없어 목업 글자 그대로. 지시 336 항목 2: 실제 행에서는 그리지 않고, 저장소가 0건일
 *  때 그리는 목업 예시 행 2 의 설명 줄에서만 쓴다. */
export const SCREEN20_MOCK_REPO2_NOTE =
  'Graphify 스냅샷 · 노드 8,412 · 엣지 21,330 · 마지막 인제스트 2026-12-24 22:10';

/** 지시 336 항목 1·2: 저장소 0건일 때 그리는 목업 예시 행 2개 (목업 저장소 1 «knowledge-studio
 *  (로컬)» 인제스트 중 62% · 저장소 2 «relate (GitHub)» 완료, SCREEN-20 :66-86). 실제 목록이
 *  있을 때는 그리지 않는다 — 실제 행에는 실제 값만 쓴다. */
export const SCREEN20_MOCK_EMPTY_ROWS: Array<{ name: string; pillLabel: string; pillBg: string; pillColor: string; desc: string; pct: number; bar: string }> = [
  {
    name: 'knowledge-studio (로컬)',
    pillLabel: '인제스트 중 62%',
    pillBg: '#eff6ff',
    pillColor: '#1d4ed8',
    desc: 'Gortex 실시간 감시 · 파일 변경 시 자동 갱신 · 크로스레포 계약 매칭 대기',
    pct: 62,
    bar: '#2563eb',
  },
  {
    name: 'relate (GitHub)',
    pillLabel: '완료',
    pillBg: '#ecfdf5',
    pillColor: '#047857',
    desc: SCREEN20_MOCK_REPO2_NOTE,
    pct: 100,
    bar: '#10b981',
  },
];
