import { describe, expect, it } from 'vitest';
import { shellTitle, shellStatus, BUCKET_SIDEBAR_COUNTS } from './shell';

describe('지시 329 — 목업 글자 표', () => {
  it('/code-bucket', () => { expect(shellTitle('/code-bucket')).toBe('코드 / 프로젝트 버킷'); expect(shellStatus('/code-bucket')).toBe('코드 / 프로젝트 버킷 (N22) · 스토어: ws-local/code.rl · 자동 인제스트'); });
  it('/knowledge-bucket', () => { expect(shellTitle('/knowledge-bucket')).toBe('지식 / 문서 버킷'); expect(shellStatus('/knowledge-bucket')).toBe('지식 / 문서 버킷 (N23) · 스토어: ws-local/knowledge.rl · 반자동 인제스트'); });
  it('/notes', () => { expect(shellTitle('/notes')).toBe(null); expect(shellStatus('/notes')).toBe('개인 노트 스토어: 연결됨 · 인덱스 최신 상태 (재색인 필요 없음)'); });
  it('/ingest', () => { expect(shellTitle('/ingest')).toBe(null); expect(shellStatus('/ingest')).toBe('인제스트 작업 1개 진행 중 · 스토어 3개 모두 사용 가능'); });
  it('/review', () => { expect(shellTitle('/review')).toBe(null); expect(shellStatus('/review')).toBe('검수 큐 12건 · 마지막 동기화 2026-12-25 14:02 · 에이전트 지침: 낮은 신뢰도 노드는 근거 먼저 제시'); });
  it('/search', () => { expect(shellTitle('/search')).toBe(null); expect(shellStatus('/search')).toBe('결과 4건 (스토어 3개 병합) · 재정렬: 신뢰도 · 최신성 · 버킷 우선순위'); });
  it('/graph', () => { expect(shellTitle('/graph')).toBe('그래프 탐색기 — 전체 워크스페이스 그래프'); expect(shellStatus('/graph')).toBe('그래프 탐색기 (신규 N14) · 노드 클릭=선택 · 더블클릭=상세 · 커뮤니티=Leiden 클러스터 · 내보내기=graph.html'); });
  it('/wiki', () => { expect(shellTitle('/wiki')).toBe('위키 — 그래프에서 생성된 LLM Wiki (파생물)'); expect(shellStatus('/wiki')).toBe('위키 뷰 (신규 N16) · 페이지 12개 · 마지막 재생성 2026-12-25 14:10 · 그래프 변경 시 자동 갱신'); });
  it('/report', () => { expect(shellTitle('/report')).toBe('그래프 리포트 — 내 워크스페이스 요약'); expect(shellStatus('/report')).toBe('그래프 리포트 (N18) · 생성 2026-12-25 14:20 · 확인 필요 연결 3건 · 고아 노드 12건'); });
  it('/tags', () => { expect(shellTitle('/tags')).toBe('태그 관리'); expect(shellStatus('/tags')).toBe('태그 관리 (N12) · 태그 12개 · 수동 7 / 자동 5 · 태그는 버킷과 별축'); });
  it('/buckets', () => { expect(shellTitle('/buckets')).toBe(null); expect(shellStatus('/buckets')).toBe('버킷 관리 (N3) · 버킷 3개 · 스토어 프로세스 3개 모두 실행 중'); });
  it('/stores', () => { expect(shellTitle('/stores')).toBe('스토어 관리'); expect(shellStatus('/stores')).toBe('스토어 관리 (N8) · 프로세스 3개 실행 중 · 총 메모리 662 MB · 모든 스토어 정상'); });
  it('/backups', () => { expect(shellTitle('/backups')).toBe('백업 / 복원'); expect(shellStatus('/backups')).toBe('백업/복원 (N9) · 백업 4개 · 아카이브 1개 · 마지막 자동 백업 2026-12-25 03:00'); });
  it('/settings', () => { expect(shellTitle('/settings')).toBe(null); expect(shellStatus('/settings')).toBe('설정 (N4) · 변경 사항은 즉시 반영 — 재시작 불필요 · 세션: 만료·비밀번호 변경·로그아웃 (R-AUTH-6~7)'); });
  it('/notifications', () => { expect(shellTitle('/notifications')).toBe('알림'); expect(shellStatus('/notifications')).toBe('알림 (N11) · 읽지 않음 3건 · 필요 조치 2건 · 이력 30일 보관'); });
  it('/integration', () => { expect(shellTitle('/integration')).toBe(null); expect(shellStatus('/integration')).toBe('설정 변경은 검색 파사드에 즉시 반영됩니다 · 전환 중 상태는 SCREEN-08 참조'); });
  it('/repo-ingest', () => { expect(shellTitle('/repo-ingest')).toBe(null); expect(shellStatus('/repo-ingest')).toBe('인제스트 작업 1개 진행 중 · 로컬 처리 (코드 데이터 외부 전송 없음)'); });
  it('/browser', () => { expect(shellTitle('/browser')).toBe('데이터 브라우저 — 노드 / 엣지 원자 데이터 열람'); expect(shellStatus('/browser')).toBe('데이터 브라우저 (신규 N15) · 노드 1,649 / 엣지 4,923 · 링크 스토어 214 · 콘솔은 선택 스토어 대상'); });
  it('/onboarding', () => { expect(shellTitle('/onboarding')).toBe('첫 실행 — 워크스페이스 설정'); expect(shellStatus('/onboarding')).toBe('온보딩 (N1) · 계정(1) · 워크스페이스(2) · 스토어 초기화(3) · LLM 백엔드(4) · 첫 버킷(5) · R-AUTH-5'); });
  it('/setup', () => { expect(shellTitle('/setup')).toBe('첫 실행 — 워크스페이스 설정'); expect(shellStatus('/setup')).toBe('온보딩 (N1) · 계정(1) · 워크스페이스(2) · 스토어 초기화(3) · LLM 백엔드(4) · 첫 버킷(5) · R-AUTH-5'); });
  it('/code-graph', () => { expect(shellTitle('/code-graph')).toBe('코드 그래프 뷰 — 심볼 · 호출 · 영향 범위'); expect(shellStatus('/code-graph')).toBe('코드 그래프 뷰 (신규 N17) · 인덱스 최신 (파일 저장 시 자동 갱신) · 크로스레포 계약 1건 매칭'); });
  it('/login', () => { expect(shellTitle('/login')).toBe('로그인 — 서버형 단일 사용자 (API §5)'); expect(shellStatus('/login')).toBe('로그인 (N19) · 서버형 단일 사용자 (API §5) · R-AUTH-1~7 · 세션 만료 30분'); });
  it('/nodes/ws-1%3Abkt-1%3ADecision-1/backlinks', () => { expect(shellTitle('/nodes/ws-1%3Abkt-1%3ADecision-1/backlinks')).toBe('노드: 스토어 분할 규칙 — 역링크'); expect(shellStatus('/nodes/ws-1%3Abkt-1%3ADecision-1/backlinks')).toBe('역링크 뷰 (N6) · 역링크 6건 · 스토어 3개 조회 완료 · 링크 스토어(F3) 기반'); });
  it('/nodes/ws-1%3Abkt-1%3ADecision-1/context', () => { expect(shellTitle('/nodes/ws-1%3Abkt-1%3ADecision-1/context')).toBe('검수 큐 — 컨텍스트 뷰'); expect(shellStatus('/nodes/ws-1%3Abkt-1%3ADecision-1/context')).toBe('노드 맥락 뷰 (N5) · 검수 큐 12건 중 1건 표시 · 좌우 화살표로 이동'); });
  it('/nodes/ws-1%3Abkt-1%3ADecision-1/link', () => { expect(shellTitle('/nodes/ws-1%3Abkt-1%3ADecision-1/link')).toBe('수동 링크 생성'); expect(shellStatus('/nodes/ws-1%3Abkt-1%3ADecision-1/link')).toBe('수동 링크 생성 (N7) · 시작: 개인 노트 · 대상: 지식 버킷 · 크로스 버킷 링크'); });
  it('/nodes/ws-1%3Abkt-1%3ADecision-1', () => { expect(shellTitle('/nodes/ws-1%3Abkt-1%3ADecision-1')).toBe(null); expect(shellStatus('/nodes/ws-1%3Abkt-1%3ADecision-1')).toBe('노드 ws-local:personal:node-0042 · 스토어 3개 조회 완료'); });
  it('/migration/mig-1', () => { expect(shellTitle('/migration/mig-1')).toBe(null); expect(shellStatus('/migration/mig-1')).toBe('전환 진행 중 — 완료까지 약 1분 · 완료 시 통합 모드가 "물리적"으로 전환됩니다'); });
  it('표에 없는 경로와 / 는 둘 다 null이다', () => { expect(shellTitle('/unknown')).toBeNull(); expect(shellStatus('/unknown')).toBeNull(); expect(shellTitle('/')).toBeNull(); expect(shellStatus('/')).toBeNull(); });
});

describe('지시 346 — 버킷 줄 수 (목 자료)', () => {
  it('코드 1,204 · 지식 356 · 노트 89 세 값만 있다', () => {
    expect(BUCKET_SIDEBAR_COUNTS['/code-bucket']).toBe('1,204');
    expect(BUCKET_SIDEBAR_COUNTS['/knowledge-bucket']).toBe('356');
    expect(BUCKET_SIDEBAR_COUNTS['/notes']).toBe('89');
    expect(Object.keys(BUCKET_SIDEBAR_COUNTS)).toHaveLength(3);
  });
});
