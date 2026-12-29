/**
 * 사용자 오류 문구 (지시 65 D-51).
 *
 * 화면의 catch 블록은 setError('고정 문구') 만 쓰다가 서버가 보낸 사유를
 * 버린다. 사용자가 스스로 조치할 수 있는 오류(호스트 거부·스토어 잠김)는
 * 조치 방법을 알려 줘야 한다. 그 밖의 오류는 고정 문구를 유지한다.
 *
 * 이 함수는 순수 함수다 — 네트워크·스토리지에 닿지 않는다.
 */

import { ApiError, HOST_NOT_ALLOWED_MESSAGE } from './api';

/** 스토어 잠김(502 store-busy) 안내 문구 — 지시 65 D-51. */
export const STORE_BUSY_MESSAGE =
  '그래프 스토어가 다른 작업을 처리 중입니다. 잠시 뒤 다시 시도하세요.';

/** 지시 100 D-86: 로그인 잠금(429 rate-limited) 안내 문구를 만든다.
 *
 *  Retry-After 초가 있으면 그 시간을 싣는다 — 사용자가 얼마나 기다려야
 *  하는지 알아야 다시 눌러도 되는지 판단할 수 있다. 헤더가 없거나 숫자가
 *  아니면 초 없이 문구만 보여 준다(서버가 헤더를 보내지 않는 경우에도
 *  말이 성립해야 한다). */
export function rateLimitedMessage(retryAfterSeconds?: number): string {
  if (retryAfterSeconds === undefined) {
    return '로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.';
  }
  return `로그인 시도가 많습니다. ${retryAfterSeconds}초 후 다시 시도해 주세요.`;
}

/** 문제 코드를 뽑는다 — type 의 마지막 마디 (예: …/errors/host-not-allowed → host-not-allowed). */
function problemCode(problem: { type?: string }): string {
  const type = problem.type ?? '';
  const idx = type.lastIndexOf('/');
  return idx >= 0 ? type.slice(idx + 1) : type;
}

/** 지시 178: 사용자가 스스로 조치할 수 있는 오류의 한국어 안내 — 서버가 구체적인
 *  사유(detail)를 싣지 않은 때만 돌려준다. detail 이 있으면 화면은 그것을 그대로
 *  보여 준다 — «지금 보이던 서버 detail 이 사라지면 안 된다» (지시 178).
 *  배경: 서버의 store-busy 응답 중 구체적인 한국어 detail 을 싣지 않는 자리는
 *  인제스트 커밋 하나(서버 ingesthandler)뿐이고, 그 영문 title 이 화면에
 *  새던 구멍을 이 함수가 막는다. 그 밖의 코드는 null — 화면은 지금 식
 *  (detail ?? title ?? 고정 문구)을 그대로 쓴다. */
export function knownUserMessage(err: unknown): string | null {
  if (err instanceof ApiError) {
    if (err.problem.detail) return null; // 서버의 구체적 사유가 우선
    const code = problemCode(err.problem);
    if (code === 'store-busy') return STORE_BUSY_MESSAGE;
    if (code === 'host-not-allowed') return HOST_NOT_ALLOWED_MESSAGE;
  }
  return null;
}

/**
 * 오류에서 사용자에게 보여 줄 문구를 고른다.
 *
 * - ApiError 이고 코드가 host-not-allowed → 지시 63 의 안내 문구 (상수 재사용)
 * - ApiError 이고 코드가 store-busy → 스토어 잠김 안내 문구
 * - ApiError 이고 코드가 rate-limited → 지시 100 의 잠금 안내 문구
 *   (Retry-After 초가 있으면 그 시간을 싣는다)
 * - 그 밖 (다른 ApiError·일반 Error·문자열·null·undefined 등) → fallback
 *
 * 서버 detail 을 그대로 화면에 싣는 범위는 넓히지 않는다 — 지금 detail 을
 * 보여 주는 화면은 그대로 둔다.
 */
export function userMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const code = problemCode(error.problem);
    if (code === 'host-not-allowed') {
      return HOST_NOT_ALLOWED_MESSAGE;
    }
    if (code === 'store-busy') {
      return STORE_BUSY_MESSAGE;
    }
    if (code === 'rate-limited') {
      return rateLimitedMessage(error.problem.retryAfterSeconds);
    }
  }
  return fallback;
}