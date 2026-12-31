import { cleanup, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';
import { describe, expect, it } from 'vitest';
import { TransitionBanner } from './TransitionBanner';

describe('전환 배너 (지시 175 E)', () => {
  it('두 문구가 한 번씩, 동그라미가 aria-hidden이다', () => {
    render(<TransitionBanner />);
    expect(screen.getAllByText('통합 모드 전환 진행 중 — 검색 결과가 부분적일 수 있습니다 (R-INT-4)').length).toBe(1);
    expect(screen.getAllByText(/물리적 병합 완료 전까지/).length).toBe(1);
    expect(screen.getByText('!').closest('[aria-hidden]')).toBeTruthy();
    expect(screen.getByRole('status')).toBeTruthy();
  });
});

afterEach(() => cleanup());
describe('지시 286 — 진행 화면 링크', () => {
  it('migrationId가 mig-1이면 링크의 href가 /migration/mig-1이다', () => { render(<TransitionBanner migrationId="mig-1" />); const a = screen.getByText('진행 상황 보기 →').closest('a'); expect(a?.getAttribute('href')).toBe('/migration/mig-1'); });
  it('없거나 null이면 링크가 없다', () => { render(<TransitionBanner />); expect(screen.queryByTestId('transition-progress-link')).toBeNull(); cleanup(); render(<TransitionBanner migrationId={null} />); expect(screen.queryByTestId('transition-progress-link')).toBeNull(); });
  it('기존 두 줄 글은 그대로다', () => { render(<TransitionBanner migrationId="mig-1" />); expect(screen.getByText('통합 모드 전환 진행 중 — 검색 결과가 부분적일 수 있습니다 (R-INT-4)')).toBeInTheDocument(); expect(screen.getByText(/물리적 병합 완료 전까지/)).toBeInTheDocument(); });
});

// 지시 327 — 화면 25 목업 복제: 배너 오른쪽 진행 알약 «진행 92% ·약 1분»(목 자료).
describe('지시 327 — 목업 복제', () => {
  it('진행 알약 «진행 92% ·약 1분»은 그리지 않는다 (지시 455)', () => {
    render(<TransitionBanner />);
    expect(screen.queryByText('진행 92% ·약 1분')).not.toBeInTheDocument();
  });

  it('링크가 있어도 진행 알약은 그리지 않는다 (지시 455)', () => {
    render(<TransitionBanner migrationId="mig-1" />);
    expect(screen.getByText('진행 상황 보기 →')).toBeInTheDocument();
    expect(screen.queryByText('진행 92% ·약 1분')).not.toBeInTheDocument();
  });

  it('목업 기존 글자(제목·본문)는 그대로 있고 목 자료는 없다 (지시 455)', () => {
    render(<TransitionBanner />);
    expect(screen.getByText('통합 모드 전환 진행 중 — 검색 결과가 부분적일 수 있습니다 (R-INT-4)')).toBeInTheDocument();
    expect(screen.getByText(/물리적 병합 완료 전까지/)).toBeInTheDocument();
    // 진행 알약 1개가 지시 455에서 빠졌다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });
});
