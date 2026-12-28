/**
 * 마이그레이션 상세 화면의 빈 응답 방어 테스트 (지시 52).
 * 확인: 상태 응답이 {} 이거나 단계·버킷 배열 칸이 빠져도 죽지 않는다, 미처리 오류 0건.
 * 폴링이 2초 뒤 재요청하므로 테스트는 첫 응답만 보고 끝낸다(정리는 afterEach 가 맡는다).
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import MigrationDetailPage from './page';
import { fatalErrors, watchUnhandledErrors } from '@/src/test-utils/unhandled';

const replaceMock = vi.fn();
const routerStub = { replace: replaceMock, push: vi.fn(), refresh: vi.fn() };
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

/** 경로 파라미터를 고정한 라우터 스텁 — 화면이 useParams 로 잡 ID를 읽는다. */
vi.mock('next/navigation', async () => {
  const actual = await vi.importActual<typeof import('next/navigation')>('next/navigation');
  return {
    ...actual,
    useRouter: () => routerStub,
    useParams: () => ({ migrationId: 'mig-TEST0000000000000000000000' }),
  };
});

/** 마이그레이션 경로에 답하는 fetch 스텁. */
function stubMigration(body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/migration/')) {
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ type: 'about:blank', title: 'NotFound', status: 404 }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      );
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('마이그레이션 상세 — 빈 응답도 죽지 않는다 (지시 52)', () => {
  it('응답이 완전히 비어 있어도 렌더링된다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubMigration({});
      render(<MigrationDetailPage />);

      await waitFor(() => expect(document.body.textContent).toBeTruthy());
      // 칸이 없어 죽지 않는다 — 본문에 'undefined' 가 새지 않는다.
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('단계·버킷 배열 칸이 빠져도 렌더링된다', async () => {
    const watch = watchUnhandledErrors();
    try {
      // 배열 칸이 문자열 — 정규화가 빈 배열로 만든다.
      stubMigration({
        migrationId: 'mig-TEST',
        direction: 'logical_to_physical',
        status: 'running',
        sourceBuckets: 'x',
        steps: 'x',
      });
      render(<MigrationDetailPage />);

      await waitFor(() => expect(document.body.textContent).toBeTruthy());
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('단계 항목에 칸이 빠져도 렌더링된다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubMigration({
        migrationId: 'mig-TEST',
        status: 'running',
        steps: [{}, null, 5],
      });
      render(<MigrationDetailPage />);

      await waitFor(() => expect(document.body.textContent).toBeTruthy());
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });

  it('응답이 문자열이어도 죽지 않는다', async () => {
    const watch = watchUnhandledErrors();
    try {
      stubMigration('없음');
      render(<MigrationDetailPage />);

      await waitFor(() => expect(document.body.textContent).toBeTruthy());
      expect(document.body.textContent).not.toContain('undefined');

      await waitFor(() => expect(fatalErrors(watch.errors())).toHaveLength(0));
    } finally {
      watch.restore();
    }
  });
});