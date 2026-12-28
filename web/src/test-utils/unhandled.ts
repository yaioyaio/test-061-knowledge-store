/**
 * 화면 테스트용 미처리 오류 감시 (지시 52).
 *
 * 화면이 응답 칸 하나 때문에 죽으면 테스트는 '통과'로 표시되지만 Vitest 가
 * unhandled exception 으로 종료 코드를 1로 만든다(간헐 실패의 원). 그걸
 * 테스트 안에서 잡아서 0건인지 단언한다 — Vitest 설정은 바꾸지 않는다.
 *
 * 감시 대상:
 * - console.error — React 가 렌더 중 예외를 던질 때 여기 남긴다.
 * - window 의 error / unhandledrejection — 비동기 예외.
 */

/** 감기 시작한다. 반환값은 감시 결과를 읽는 함수와 되돌리는 함수. */
export function watchUnhandledErrors(): {
  errors: () => string[];
  restore: () => void;
} {
  const seen: string[] = [];

  const origError = console.error;
  console.error = (...args: unknown[]) => {
    seen.push(args.map(toText).join(' '));
    origError(...args);
  };

  const onError = (e: ErrorEvent) => seen.push(e.message || 'window error');
  const onRejection = (e: PromiseRejectionEvent) =>
    seen.push(String(e.reason?.message ?? e.reason ?? 'unhandledrejection'));
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  return {
    errors: () => seen,
    restore: () => {
      console.error = origError;
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    },
  };
}

function toText(value: unknown): string {
  if (value instanceof Error) return value.message;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * 감시 도중 나온 오류 중 '진짜 화면 죽음'만 골라낸다.
 *
 * React 는 렌더 예외를 console.error 로 남기긴 하는데, 일부 라이브러리가
 * 의도적으로 쓰는 경고(키 중복 등)가 섞일 수 있다. 이 감시의 목적은
 * '응답 칸이 없어서 화면이 죽었다'를 잡는 것이므로 TypeError 위주로 본다.
 */
export function fatalErrors(errors: string[]): string[] {
  return errors.filter(
    (e) =>
      e.includes('Cannot read properties of') ||
      e.includes('is not a function') ||
      e.includes('undefined is not an object'),
  );
}