import { describe, expect, it } from 'vitest';
import { storeStatusText } from './store-status';
describe('storeStatusText', () => {
  it('없음 → —', () => { expect(storeStatusText()).toBe('—'); });
  it('running + pid 4821', () => { expect(storeStatusText({ state: 'running', pid: 4821 })).toBe('프로세스 PID 4821 · 실행 중'); });
  it('running 인데 pid 없음 → 실행 중', () => { expect(storeStatusText({ state: 'running' })).toBe('실행 중'); });
  it('stopped + pid 남아 있어도 → 중지', () => { expect(storeStatusText({ state: 'stopped', pid: 4821 })).toBe('중지'); });
  it('모르는 상태 starting → starting', () => { expect(storeStatusText({ state: 'starting' })).toBe('starting'); });
});
