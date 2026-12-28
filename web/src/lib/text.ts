/**
 * 화면 텍스트 안전화 헬퍼 (지시 49 P2).
 *
 * 서버 응답은 필드가 빠질 수 있다(예: 워크스페이스에 이름이 비어 있으면 `name` 자체가 없다).
 * 그 값을 그대로 상태에 넣고 `.trim()` 등을 부르면 화면이 통째로 죽는다
 * (`TypeError: Cannot read properties of undefined (reading 'trim')`).
 * 응답을 상태에 넣는 자리에서 한 번 걸러서, 문자열이 아니면 빈 문자열로 둔다.
 */

/** 서버 응답 값을 화면용 문자열로 바꾼다 — 문자열이 아니면 빈 문자열. */
export function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
