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

/** 코드 그래프 뷰 경로 — /code-graph?gid={인코딩된 gid} (지시 38 G6).
 *
 *  코드 유형 판정 기준은 실측 결과 **없다**: 노드 유형은 인제스트 워커가 넘기는
 *  자유 문자열(`worker.py` SemanticNode.node_type)이고, 노드 유형 열거형·버킷 종류
 *  열거형이 스키마에 없다 (DB 스키마 §bucket·§node 확인). 서버의 코드 심볼 API도
 *  유형이 아니라 CALLS 엣지로 심볼을 찾는다 (graphhandler SymbolCalls).
 *  그래서 "코드 유형 노드만 링크" 규칙은 지어내지 않고, 유형 판정 없이
 *  이 헬퍼로 경로를 만든다 — 검색·노드 상세는 어떤 노든 이 경로로 보낼 수 있다.
 */
export function codeGraphPath(gid: string): string {
  return `/code-graph?gid=${encodeURIComponent(gid)}`;
}
