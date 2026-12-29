import { render, screen } from '@testing-library/react';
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
