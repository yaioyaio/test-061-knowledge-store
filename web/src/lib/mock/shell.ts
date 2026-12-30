/** 공통 틀(상단 바 글자·상태 줄) 목업 글자 — 지시 329. 서버 값이 없는 곳은 목 자료. */

/** 사이드바 버킷 항목 수 (SCREEN-01 목업) — 버킷별 노드 수는 워크스페이스 통계에 없어 목 자료. 지시 346. */
export const BUCKET_SIDEBAR_COUNTS: Record<string, string> = {
  '/code-bucket': '1,204',
  '/knowledge-bucket': '356',
  '/notes': '89',
};
type ShellEntry = { title: string | null; status: string | null };
const SHELL_ENTRIES: Record<string, ShellEntry> = {
  '/code-bucket': { title: '코드 / 프로젝트 버킷', status: '코드 / 프로젝트 버킷 (N22) · 스토어: ws-local/code.rl · 자동 인제스트' },
  '/knowledge-bucket': { title: '지식 / 문서 버킷', status: '지식 / 문서 버킷 (N23) · 스토어: ws-local/knowledge.rl · 반자동 인제스트' },
  '/notes': { title: null, status: '개인 노트 스토어: 연결됨 · 인덱스 최신 상태 (재색인 필요 없음)' },
  '/ingest': { title: null, status: '인제스트 작업 1개 진행 중 · 스토어 3개 모두 사용 가능' },
  '/review': { title: null, status: '검수 큐 12건 · 마지막 동기화 2026-12-25 14:02 · 에이전트 지침: 낮은 신뢰도 노드는 근거 먼저 제시' },
  '/search': { title: null, status: '결과 4건 (스토어 3개 병합) · 재정렬: 신뢰도 · 최신성 · 버킷 우선순위' },
  '/graph': { title: '그래프 탐색기 — 전체 워크스페이스 그래프', status: '그래프 탐색기 (신규 N14) · 노드 클릭=선택 · 더블클릭=상세 · 커뮤니티=Leiden 클러스터 · 내보내기=graph.html' },
  '/wiki': { title: '위키 — 그래프에서 생성된 LLM Wiki (파생물)', status: '위키 뷰 (신규 N16) · 페이지 12개 · 마지막 재생성 2026-12-25 14:10 · 그래프 변경 시 자동 갱신' },
  '/report': { title: '그래프 리포트 — 내 워크스페이스 요약', status: '그래프 리포트 (N18) · 생성 2026-12-25 14:20 · 확인 필요 연결 3건 · 고아 노드 12건' },
  '/tags': { title: '태그 관리', status: '태그 관리 (N12) · 태그 12개 · 수동 7 / 자동 5 · 태그는 버킷과 별축' },
  '/buckets': { title: null, status: '버킷 관리 (N3) · 버킷 3개 · 스토어 프로세스 3개 모두 실행 중' },
  '/stores': { title: '스토어 관리', status: '스토어 관리 (N8) · 프로세스 3개 실행 중 · 총 메모리 662 MB · 모든 스토어 정상' },
  '/backups': { title: '백업 / 복원', status: '백업/복원 (N9) · 백업 4개 · 아카이브 1개 · 마지막 자동 백업 2026-12-25 03:00' },
  '/settings': { title: null, status: '설정 (N4) · 변경 사항은 즉시 반영 — 재시작 불필요 · 세션: 만료·비밀번호 변경·로그아웃 (R-AUTH-6~7)' },
  '/notifications': { title: '알림', status: '알림 (N11) · 읽지 않음 3건 · 필요 조치 2건 · 이력 30일 보관' },
  '/integration': { title: null, status: '설정 변경은 검색 파사드에 즉시 반영됩니다 · 전환 중 상태는 SCREEN-08 참조' },
  '/repo-ingest': { title: null, status: '인제스트 작업 1개 진행 중 · 로컬 처리 (코드 데이터 외부 전송 없음)' },
  '/browser': { title: '데이터 브라우저 — 노드 / 엣지 원자 데이터 열람', status: '데이터 브라우저 (신규 N15) · 노드 1,649 / 엣지 4,923 · 링크 스토어 214 · 콘솔은 선택 스토어 대상' },
  '/onboarding': { title: '첫 실행 — 워크스페이스 설정', status: '온보딩 (N1) · 계정(1) · 워크스페이스(2) · 스토어 초기화(3) · LLM 백엔드(4) · 첫 버킷(5) · R-AUTH-5' },
  '/setup': { title: '첫 실행 — 워크스페이스 설정', status: '온보딩 (N1) · 계정(1) · 워크스페이스(2) · 스토어 초기화(3) · LLM 백엔드(4) · 첫 버킷(5) · R-AUTH-5' },
  '/code-graph': { title: '코드 그래프 뷰 — 심볼 · 호출 · 영향 범위', status: '코드 그래프 뷰 (신규 N17) · 인덱스 최신 (파일 저장 시 자동 갱신) · 크로스레포 계약 1건 매칭' },
  '/login': { title: '로그인 — 서버형 단일 사용자 (API §5)', status: '로그인 (N19) · 서버형 단일 사용자 (API §5) · R-AUTH-1~7 · 세션 만료 30분' },
};
const REGEX_ENTRIES: Array<[RegExp, ShellEntry]> = [
  [/^\/nodes\/[^/]+\/backlinks$/, { title: '노드: 스토어 분할 규칙 — 역링크', status: '역링크 뷰 (N6) · 역링크 6건 · 스토어 3개 조회 완료 · 링크 스토어(F3) 기반' }],
  [/^\/nodes\/[^/]+\/context$/, { title: '검수 큐 — 컨텍스트 뷰', status: '노드 맥락 뷰 (N5) · 검수 큐 12건 중 1건 표시 · 좌우 화살표로 이동' }],
  [/^\/nodes\/[^/]+\/link$/, { title: '수동 링크 생성', status: '수동 링크 생성 (N7) · 시작: 개인 노트 · 대상: 지식 버킷 · 크로스 버킷 링크' }],
  [/^\/nodes\/[^/]+$/, { title: null, status: '노드 ws-local:personal:node-0042 · 스토어 3개 조회 완료' }],
  [/^\/migration\/[^/]+$/, { title: null, status: '전환 진행 중 — 완료까지 약 1분 · 완료 시 통합 모드가 "물리적"으로 전환됩니다' }],
];
function lookup(pathname: string): ShellEntry | null {
  for (const [re, entry] of REGEX_ENTRIES) if (re.test(pathname)) return entry;
  return SHELL_ENTRIES[pathname] ?? null;
}
export function shellTitle(pathname: string): string | null {
  return lookup(pathname)?.title ?? null;
}
export function shellStatus(pathname: string): string | null {
  return lookup(pathname)?.status ?? null;
}
