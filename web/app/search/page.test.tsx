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

function stubRecorded(bucketItems: Array<{ id: string; name: string }> = [{ id: 'b1', name: '지식' }]) {
  const urls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('/buckets')) return new Response(JSON.stringify({ items: bucketItems, count: bucketItems.length }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 2, tookMs: 9, excludedAmbiguous: 0, transitioning: false } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  return urls;
}

describe('지시 205 BB — 필터 셋', () => {
  it('필터 줄이 전체로 보인다', async () => {
    stubRecorded();
    render(<SearchPage />);
    await waitFor(() => expect(screen.getByText(/버킷: 전체/)).toBeInTheDocument());
    expect(screen.getByText(/신뢰도: 전체/)).toBeInTheDocument();
    expect(screen.getByText(/유형: 전체/)).toBeInTheDocument();
  });
  it('버킷을 고르고 검색하면 buckets=가 실린다', async () => {
    const urls = stubRecorded();
    render(<SearchPage />);
    await waitFor(() => expect(screen.getByText(/버킷: 전체/)).toBeInTheDocument());
    fireEvent.click(screen.getByText(/버킷: 전체/));
    fireEvent.click(await screen.findByText('지식'));
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(urls.some((u) => u.includes('/search') && u.includes('buckets=b1'))).toBe(true));
  });
  it('신뢰도 AMBIGUOUS 포함이면 confidence=all, 전체면 없다', async () => {
    const urls = stubRecorded();
    render(<SearchPage />);
    await waitFor(() => expect(screen.getByText(/신뢰도: 전체/)).toBeInTheDocument());
    fireEvent.click(screen.getByText(/신뢰도: 전체/));
    fireEvent.click(await screen.findByText('AMBIGUOUS 포함'));
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(urls.some((u) => u.includes('confidence=all'))).toBe(true));
  });
  it('셋 다 전체면 예전과 같은 주소다', async () => {
    const urls = stubRecorded();
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(urls.some((u) => u.endsWith('/search?q=%EB%85%B8%EB%93%9C&limit=50'))).toBe(true));
  });
  it('검색한 뒤 필터를 바꾸면 다시 요청한다', async () => {
    const urls = stubRecorded();
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(urls.filter((u) => u.includes('/search')).length).toBe(1));
    fireEvent.click(screen.getByText(/유형: 전체/));
    fireEvent.click(await screen.findByText('Concept'));
    await waitFor(() => expect(urls.filter((u) => u.includes('/search')).length).toBe(2));
    expect(urls[urls.length - 1]).toContain('types=Concept');
  });
  it('버킷 목록 불러오기가 실패해도 검색이 된다', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/buckets')) return new Response('{}', { status: 500 });
      return new Response(JSON.stringify({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 2, tookMs: 9, excludedAmbiguous: 0, transitioning: false } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText(/결과 0건/)).toBeInTheDocument());
  });
});

describe('지시 286 — 전환 띠 링크', () => {
  it('transitioning true·transitionMigrationId mig-1이면 링크가 보인다', async () => {
    stub({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 1, excludedAmbiguous: 0, transitioning: true, transitionMigrationId: 'mig-1' } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('진행 상황 보기 →')).toBeInTheDocument());
    expect(screen.getByText('진행 상황 보기 →').closest('a')?.getAttribute('href')).toBe('/migration/mig-1');
  });
});

describe('지시 310 — 목업 복제', () => {
  it('결과 행에 소스 경로가 버킷명 뒤에 붙는다 (지시 310 (나))', async () => {
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '개인 노트', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.94, source: 'ws-local/personal.rl', excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 3, tookMs: 42, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('개인 노트 · ws-local/personal.rl · confidence 0.90')).toBeInTheDocument());
  });

  it('소스가 없으면 버킷명 · confidence 만 보인다', async () => {
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '지식', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.9, excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 1, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('지식 · confidence 0.90')).toBeInTheDocument());
  });

  it('결과가 있어도 목업 예시 행(아키텍처 결정록 등)은 섞지 않는다', async () => {
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '지식', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.9, source: 'ws-local/knowledge.rl', excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 3, tookMs: 42, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText(/결과 1건/)).toBeInTheDocument());
    // 실제 목록(row 1건) 옆에 목업 예시 행 글자가 없다 (규칙 6).
    expect(screen.queryByText('아키텍처 결정록 — 스토어 분할 결정 (2026-12-25)')).toBeNull();
    expect(screen.queryByText('REQUIREMENTS — §3.2 저장·프로세스 매핑')).toBeNull();
    expect(screen.queryByText('Symbol: RelateStoreRule (code.rl)')).toBeNull();
    expect(screen.queryByText('Concept: 통합 모드 파사드 (검수 큐 이동)')).toBeNull();
  });

  it('목 요소가 없다 — 이 화면은 (다) 0개 (전부 실제 자료)', async () => {
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '지식', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.9, source: 'ws-local/knowledge.rl', excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 3, tookMs: 42, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText(/결과 1건/)).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });
});
