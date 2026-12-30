/**
 * 화면 12 목 자료 — 목업 SCREEN-12-BUCKET-MANAGE.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 324).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 324 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다.
 * 화면의 기존 것(제목 «버킷 관리»·부제, «순서 변경»·«+ 버킷» 단추, 표 머리 다섯
 * 칸 «버킷»·«스토어»·«노드 / 엣지»·«통합 예외»·«작업», 실제 버킷 행의 이름(실제
 * item.name)·인제스트 방식(실제 INGEST_LABEL)·스토어 상태(실제 storeStatusText)·
 * 노드/엣지 수(실제 stats)·«별도 유지»/«병합 가능» 알약(실제 integrationException)·
 * «이름»·«설정»·«삭제» 단추, 삭제 정책 안내, «새 버킷 추가» 폼)는 실제 자료라
 * 목 자료가 아니다.
 */

/** 목업 «버킷» 열 예시 행 3개 (목업 :63-104) — 실제 버킷 목록은 buckets.list 로
 *  그린다. 실제 자료가 한 건도 없을 때(빈 상태)만 목업 예시 행을 목 자료로 그린다
 *  (지시 6 — 실제 목록 행 옆 예시 행 금지, 지시 322 화면 02·지시 323 화면 03 선례).
 *  행 모양은 실제 행과 같다(높이 76 · 테두리 #e5e7eb · 반지름 6 · 칸 224/224/160/140/184). */
export const SCREEN12_MOCK_ROWS: Array<{
  name: string;
  caption: string;
  storePath: string;
  storeStatus: string;
  counts: string;
  pillLabel: string;
  pillBg: string;
  pillColor: string;
}> = [
  {
    name: '코드 / 프로젝트',
    caption: '자동 인제스트 · Gortex 실시간',
    storePath: 'ws-local/code.rl',
    storeStatus: '프로세스 PID 4821 · 실행 중',
    counts: '1,204 / 3,871',
    pillLabel: '별도 유지',
    pillBg: '#fffbeb',
    pillColor: '#b45309',
  },
  {
    name: '지식 / 문서',
    caption: '반자동 시맨틱 추출',
    storePath: 'ws-local/knowledge.rl',
    storeStatus: '프로세스 PID 4822 · 실행 중',
    counts: '356 / 912',
    pillLabel: '병합 가능',
    pillBg: '#f3f4f6',
    pillColor: '#4b5563',
  },
  {
    name: '개인 노트',
    caption: '마크다운 원본',
    storePath: 'ws-local/personal.rl',
    storeStatus: '프로세스 PID 4823 · 실행 중',
    counts: '89 / 140',
    pillLabel: '별도 유지',
    pillBg: '#fffbeb',
    pillColor: '#b45309',
  },
];

/** 목업 예시 행의 «작업» 단추 3개 (목업 :72-77) — 목 자료 조작부는 목업 모양
 *  그대로 그리되 눌러도 아무 일도 하지 않는다 (지시 324 4). 색은 목업 그대로
 *  («삭제»만 #b91c1c, 나머지 #374151). */
export const SCREEN12_MOCK_ROW_ACTIONS: Array<{ label: string; color: string }> = [
  { label: '이름', color: '#374151' },
  { label: '설정', color: '#374151' },
  { label: '삭제', color: '#b91c1c' },
];
