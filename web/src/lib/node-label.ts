/**
 * 노드 이름 표시 공용 함수 (지시 105 D-91).
 *
 * 서버는 라벨이 없는 노드(외부 참조 노드·이름 없는 커뮤니티)의 `label` 을
 * 빈 문자열로 준다(명세 2.7절). 화면이 그 값을 그대로 그리면 이름 자리가
 * 공백으로 남는다 — 이름 없는 노드와 로딩 중인 노드를 구분할 수 없게 된다.
 *
 * 형식은 바꾸지 않는다. 값 있는 이름은 그대로 돌려주고 빈 값일 때만 자리
 * 표시를 씌운다. 서버 응답도 바꾸지 않는다 — 표기는 화면 몫이다.
 */

/** 이름이 없는 노드를 화면에 내보내는 자리 표시. */
export const NO_LABEL = '(이름 없음)';

/**
 * 노드 이름을 화면용 문자열로 바꾼다.
 *
 * @param value 서버가 준 노드 라벨 또는 없음
 * @returns 화면에 그릴 이름. 값이 없거나 공백뿐이면 '(이름 없음)'
 */
export function formatNodeLabel(value: string | null | undefined): string {
  if (value === null || value === undefined || value.trim() === '') {
    return NO_LABEL;
  }
  return value;
}
