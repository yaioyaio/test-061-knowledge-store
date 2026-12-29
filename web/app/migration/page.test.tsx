/**
 * 마이그레이션 목록 화면 컴포넌트 테스트 (지시 61 B2).
 * 안내 문구와 진입 버튼 동작을 검증한다. 이 화면은 서버를 호출하지 않는다.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import MigrationIndexPage from './page';

const pushMock = vi.fn();
const routerStub = { replace: vi.fn(), push: pushMock, refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
}));

describe('마이그레이션 목록 화면', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('안내 문구를 표시한다', () => {
    render(<MigrationIndexPage />);
    expect(
      screen.getByText(/표시할 마이그레이션이 없습니다/),
    ).toBeInTheDocument();
  });

  it('진입 버튼이 통합 모드 설정으로 이동한다', () => {
    render(<MigrationIndexPage />);
    fireEvent.click(screen.getByText('통합 모드 설정으로'));
    expect(pushMock).toHaveBeenCalledWith('/integration');
  });

  it('화면 제목이 보인다', () => {
    render(<MigrationIndexPage />);
    expect(screen.getByText('마이그레이션 실행 + 상태')).toBeInTheDocument();
  });
});

describe('지시 174 D', () => {
  it('제목이 한 번만 있다', () => {
    render(<MigrationIndexPage />);
    expect(screen.getAllByText('마이그레이션 실행 + 상태').length).toBe(1);
  });
});
