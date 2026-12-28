/**
 * gid 라우트 헬퍼 (지시 35).
 * gid는 콜론을 포함한다 (예: ws-…:bkt-…:node-…). 라우트 세그먼트로 쓸 때
 * 인코딩(encodeURIComponent)과 디코딩(decodeURIComponent)을 일관되게 쓴다.
 * API 경로에 넣을 때는 각 API 헬퍼가 encodeURIComponent를 쓴다 (api.ts).
 */

/** 노드 라우트 경로 — /nodes/{인코딩된 gid}. 하위 세그먼트(context·link·backlinks)는 선택. */
export function nodePath(gid: string, segment?: 'context' | 'link' | 'backlinks'): string {
  const base = `/nodes/${encodeURIComponent(gid)}`;
  return segment ? `${base}/${segment}` : base;
}

/** 라우트 매개변수 gid 디코딩 — 디코딩 실패 시 원본을 반환한다.
 *  라우터가 인코딩된 세그먼트를 주면 디코딩되고, 이미 디코딩된 값이면 그대로 둔다. */
export function decodeGid(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
