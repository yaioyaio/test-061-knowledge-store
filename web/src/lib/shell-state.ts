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
const listeners = new Set<Listener>();

function emit() {
  for (const l of listeners) l();
}

/** 전환 중 여부를 읽는다 (GlobalShell 이 useSyncExternalStore 로 사용). */
export function getShellTransitioning(): boolean {
  return transitioning;
}

/** 전환 중을 켠다 — 검색 화면이 meta.transitioning === true 응답을 받았을 때. */
export function setShellTransitioning(): void {
  if (transitioning) return;
  transitioning = true;
  emit();
}

/** 전환 중을 끈다 — 언마운트나 전환 중이 아닌 응답. */
export function clearShellTransitioning(): void {
  if (!transitioning) return;
  transitioning = false;
  emit();
}

/** 구독 — useSyncExternalStore 의 subscribe 인자로 쓴다. */
export function subscribeShellTransitioning(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
