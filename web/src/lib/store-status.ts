export const STORE_STATE_LABEL: Record<string, string> = { running: '실행 중', stopped: '중지', error: '오류', archived: '보관' };
export function storeStatusText(store?: { state: string; pid?: number }): string {
  if (!store) return '—';
  const label = STORE_STATE_LABEL[store.state] ?? store.state;
  return typeof store.pid === 'number' && store.state === 'running' ? `프로세스 PID ${store.pid} · ${label}` : label;
}
