import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearShellTransitioning, getShellTransitioning, setShellTransitioning, subscribeShellTransitioning } from './shell-state';

// 지시 365 화면 25 — 공통 틀 «전환 중» 통로. 기본값 false 라 보통 때의 화면은
// 한 픽셀도 바뀌지 않는다.
afterEach(() => { clearShellTransitioning(); vi.restoreAllMocks(); });

describe('지시 365 — 화면 25 보정 (shell-state)', () => {
  it('기본값은 false — 전환 중이 아닌 화면의 공통 틀은 그대로', () => {
    expect(getShellTransitioning()).toBe(false);
  });

  it('set 후 true, clear 후 다시 false — 구독자에게 알린다', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeShellTransitioning(listener);
    setShellTransitioning();
    expect(getShellTransitioning()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    clearShellTransitioning();
    expect(getShellTransitioning()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    setShellTransitioning();
    expect(listener).toHaveBeenCalledTimes(2); // 구독 해제 후에는 알리지 않는다
  });

  it('중복 set·중복 clear 는 한 번만 알린다', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeShellTransitioning(listener);
    setShellTransitioning();
    setShellTransitioning();
    expect(listener).toHaveBeenCalledTimes(1);
    clearShellTransitioning();
    clearShellTransitioning();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });
});
