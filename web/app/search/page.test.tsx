import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SearchPage from './page';
const routerStub = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => routerStub }));
function stub(body: unknown) { vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }))); }
beforeEach(() => vi.clearAllMocks()); afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe('지시 153 I', () => {
  it('I-3 검색 전 스토어 문구 없음, I-2 입력 이름이 있다', async () => {
    stub({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 2, tookMs: 9, excludedAmbiguous: 1, transitioning: false } });
    render(<SearchPage />);
    expect(screen.getByLabelText('검색어')).toBeInTheDocument();
    expect(screen.queryByText(/스토어 2개 쿼리/)).not.toBeInTheDocument();
  });
  it('I-4 결과 카드와 표 없음, excerpt 없음 줄 없음', async () => {
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '지식', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.9, source: 's', excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 2, tookMs: 9, excludedAmbiguous: 1, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText(/결과 1건 · AMBIGUOUS 1건 제외/)).toBeInTheDocument());
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText('스토어 2개 쿼리 · 9ms')).toBeInTheDocument();
  });
});
