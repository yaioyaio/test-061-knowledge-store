/**
 * 화면 15 목 자료 — 목업 SCREEN-15-SETTINGS.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 314).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 314 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다. 목 자료
 * 조작부(«복사» 단추, «시스템 따름 ▾»·«신뢰도 순 ▾» 선택 상자)는 목업 모양
 * 그대로이나 눌러도 아무 일도 하지 않는다.
 * 화면의 기존 것(공급자 선택·엔드포인트·모델명 실제 입력, «연결 확인» 단추,
 * «연결됨» 상태 문구, 알림 보관 기간·세션 만료 실제 입력, «변경하기» 자리인
 * 비밀번호 변경 폼, «로그아웃», «저장»)은 실제 자료라 목 자료가 아니다.
 */

/** LLM 카드 아래 각주 (목업 :71) — API 키 방식 주의 문구, 정적 경고라 목 자료. */
export const SCREEN15_MOCK_LLM_API_KEY_NOTE =
  'API 키 방식(Anthropic/OpenAI/Gemini)은 선택 시 데이터가 외부로 전송됩니다 — 로컬 퍼스트 원칙(P6) 확인 필요';

/** «저장소 / 데이터 위치» 카드 전체 (목업 :73-78) — 스토어 루트는 주는 API 가 없어 목 자료. */
export const SCREEN15_MOCK_STORAGE_CARD = {
  title: '저장소 / 데이터 위치',
  rootLabel: '스토어 루트',
  rootValue: '~/knowledge-studio/ws-local',
  note: '모든 Relate 스토어·백업·아카이브가 이 하위에 생성됩니다 (로컬 전용)',
};

/** «에이전트 연동 (MCP)» 카드 전체 (목업 :80-87) — MCP 엔드포인트는 주는 API 가 없어 목 자료.
 *  «복사» 단추는 목업 모양 그대로이나 무동작 (지시 314 4). */
export const SCREEN15_MOCK_MCP_CARD = {
  title: '에이전트 연동 (MCP)',
  endpointLabel: '통합 검색 MCP 엔드포인트 (R-SEA-3)',
  endpointValue: 'http://127.0.0.1:7475/mcp',
  copyButton: '복사',
  note: '에이전트 지침: 구조 질문→그래프, 의미 질문→하이브리드, 코드 실시간→Gortex',
};

/** «표시» 카드 전체 (목업 :89-97) — 테마·검색 정렬은 주는 API 가 없어 목 자료.
 *  «시스템 따름 ▾»·«신뢰도 순 ▾» 선택 상자는 목업 모양 그대로이나 무동작. */
export const SCREEN15_MOCK_DISPLAY_CARD = {
  title: '표시',
  themeLabel: '테마',
  themeValue: '시스템 따름 ▾',
  sortLabel: '검색 기본 정렬',
  sortValue: '신뢰도 순 ▾',
  note: '안심 모드: AMBIGUOUS 기본 제외 (R-SEA-4)',
};

/** 알림 카드 각주 2줄 (목업 :103-104) — 정리 방식 설명은 정적 문구라 목 자료. */
export const SCREEN15_MOCK_NOTIFICATION_NOTES: string[] = [
  '경과분은 DELETE /notifications/purge로 정리',
  '(R-NTF-4 · 알림은 파생물 — 재구축 가능 R-NTF-3)',
];

/** 계정 카드 각주 2줄 (목업 :116-117) — 세션 쿠키·계정 생성 설명은 정적 문구라 목 자료. */
export const SCREEN15_MOCK_ACCOUNT_NOTES: string[] = [
  '단일 사용자 세션 쿠키 (API §5) · 비밀번호 변경 시 타 세션 만료',
  '계정은 온보딩 1단계에서 생성 (R-AUTH-5~7)',
];
