/**
 * 지시 365 화면 25: 공통 틀(GlobalShell)에 «전환 중»임을 알리는 가장 작은 통로.
 *
 * 검색 화면(/search)이 이미 받은 응답 값(meta.transitioning)만 쓴다 — 새 요청·새
 * 엔드포인트를 만들지 않는다. 검색 화면이 응답을 받을 때 켜고(hydrate) 화면을
 * 떠날 때(언마운트)나 전환 중이 아닌 응답을 받으면 끈다(clear). GlobalShell 은
 * useSyncExternalStore 로 읽는다.
 *
 * 전환 중이 아닐 때는 기본값 false 라 다른 모든 화면의 상단 바·상태 줄은 한
 * 픽셀도 바뀌지 않는다.
 */

type Listener = () => void;

let transitioning = false;
/** 지시 388 화면 19: 전환 중일 때 상태 줄 왼쪽 글의 선택 값 — 안 넘기면
 *  기본 문구(화면 25) 그대로. 화면을 떠나면(clear) 같이 되돌아간다. */
let statusText: string | null = null;
const listeners = new Set<Listener>();

function emit() {
  for (const l of listeners) l();
}

/** 전환 중 여부를 읽는다 (GlobalShell 이 useSyncExternalStore 로 사용). */
export function getShellTransitioning(): boolean {
  return transitioning;
}

/** 지시 388 화면 19: 상태 줄 왼쪽 글의 선택 값을 읽는다 (없으면 null —
 *  GlobalShell 은 그때 기존 문구를 쓴다). */
export function getShellStatusText(): string | null {
  return statusText;
}

/** 전환 중을 켠다 — 검색 화면이 meta.transitioning === true 응답을 받았을 때.
 *  지시 388: 선택 상태 줄 글(두 번째 인자)을 함께 넘길 수 있다 — 안 넘기면
 *  기존 문구 그대로 (화면 25 동작 불변). */
export function setShellTransitioning(status?: string): void {
  if (transitioning) return;
  transitioning = true;
  statusText = status ?? null;
  emit();
}

/** 전환 중을 끈다 — 언마운트나 전환 중이 아닌 응답. 선택 글도 되돌린다. */
export function clearShellTransitioning(): void {
  if (!transitioning) return;
  transitioning = false;
  statusText = null;
  emit();
}

/** 구독 — useSyncExternalStore 의 subscribe 인자로 쓴다. */
export function subscribeShellTransitioning(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 지시 437 — 화면이 동작을 끝낸 뒤 셸(배지·상태 줄)의 다시 조회를 알린다.
 *  GlobalShell 은 이 이벤트(`knowledge:shell-refresh`)를 듣고 지금과 같은
 *  함수 4개(review.stats·notifications.unreadCount·workspace.get 제외)를
 *  다시 부른다. 조회 실패는 지금 값을 유지한다. */
export function notifyShellRefresh(): void {
  window.dispatchEvent(new Event('knowledge:shell-refresh'));
}
