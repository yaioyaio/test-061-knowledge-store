/**
 * 시각 표시 공용 함수 (지시 104 D-90).
 *
 * 서버는 모든 시각을 UTC('YYYY-MM-DDTHH:MM:SSZ')로 준다(명세 2.6절).
 * 표시는 클라이언트 몫이다 — 화면마다 제각각 포맷하면 한 화면은 UTC 원문,
 * 한 화면은 로케일 문자열로 보인다. 이 함수 하나모로 모은다.
 *
 * 출력은 브라우저 시간대의 한국어 표기다 — 기존 화면들이 쓰던
 * toLocaleString('ko-KR')과 같은 모양이라 기존 화면의 표기가 바뀌지 않는다.
 * 값이 없거나 날짜로 읽히지 않으면 '—'를 돌려준다('Invalid Date'를
 * 화면에 내보내지 않는다).
 */

/** 값이 없거나 날짜로 읽히지 않을 때 화면에 내보내는 자리 표시. */
const EM_DASH = '—';

/**
 * 시각 값을 화면용 문자열로 바꾼다.
 *
 * @param value 서버가 준 UTC 시각 문자열 또는 없음
 * @param options 테스트용 — 시간대를 고정하고 싶은 경우에만 넘긴다
 *   (화면은 넘기지 않는다 — 브라우저 기본 시간대)
 * @returns 브라우저 시간대의 한국어 표기. 값이 없거나 깨졌으면 '—'
 */
export function formatDateTime(
  value: string | null | undefined,
  options?: { timeZone?: string },
): string {
  if (value === null || value === undefined || value === '') {
    return EM_DASH;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return EM_DASH;
  }
  return date.toLocaleString('ko-KR', options?.timeZone ? { timeZone: options.timeZone } : undefined);
}
