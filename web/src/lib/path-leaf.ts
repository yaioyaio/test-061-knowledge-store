/**
 * 경로의 마지막 조각만 화면에 그리는 공용 함수 (지시 223).
 * 끝의 '/'를 떼고 '/'로 나눈 마지막 조각을 돌려준다. 값이 없거나 빈 값이면 ''.
 */
export function lastPathSegment(value: string | null | undefined): string {
  if (!value) return '';
  const trimmed = value.replace(/\/+$/, '');
  if (trimmed === '') return '';
  const parts = trimmed.split('/');
  return parts[parts.length - 1] ?? '';
}
