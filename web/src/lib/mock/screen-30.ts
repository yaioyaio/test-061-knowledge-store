/**
 * 화면 30 목 자료 — 목업 SCREEN-30-LOGIN.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 295).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자·조작부만 목업 글자 그대로
 * 그린다 (지시 295 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙이고,
 * 조작부(«근거 문서 ↗»)는 눌러도 아무 일도 하지 않는다 — 새 API 호출·화면
 * 이동을 만들지 않는다.
 *
 * 목업 상단 바 제목 «지식 스튜디오»는 이미 화면에 있는 카드 제목과 같은 글자라
 * (가) — 여기에 중복하지 않는다 («제목이 한 번만 있다» 시험, 지시 179 AC).
 */

/** 상단 바 부제 (목업 font-size 13 · #9ca3af). */
export const SCREEN30_MOCK_TOPBAR_SUBTITLE = '로그인 — 서버형 단일 사용자 (API §5)';

/** 정책 안내 두 줄 (목업 넷째·다섯째 줄, font-size 11 · #9ca3af). */
export const SCREEN30_MOCK_POLICY_LINES = [
  '· 원격 대역 차단은 리버스 프록시 전제, 앱은 LAN 한정 (R-APP-4)',
  '· 미설정 상태면 이 화면이 계정 생성 폼으로 전환됩니다 (R-AUTH-5)',
] as const;

/** 첫 실행 안내 상자 글자 (목업 320×36 rx6 · 상자 #eff6ff/#bfdbfe · 글자 #1d4ed8 font-size 11). */
export const SCREEN30_MOCK_FIRST_RUN = '첫 실행이면 로그인 후 온보딩(26) 5단계 마법사(계정 포함)가 표시됩니다';

/** 하단 상태 줄 글자 (목업 font-size 11 · #6b7280). */
export const SCREEN30_MOCK_STATUS = '로그인 (N19) · 서버형 단일 사용자 (API §5) · R-AUTH-1~7 · 세션 만료 30분';

/** 하단 상태 줄 «근거 문서 ↗» (목업 font-size 11 · #1d4ed8) — 눌러도 아무 일도 하지 않는다. */
export const SCREEN30_MOCK_DOC_LINK = '근거 문서 ↗';
