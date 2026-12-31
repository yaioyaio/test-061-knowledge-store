import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SearchPage from './page';
import { getShellTransitioning, clearShellTransitioning } from '@/src/lib/shell-state';
const routerStub = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => routerStub }));
function stub(body: unknown) { vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }))); }
beforeEach(() => vi.clearAllMocks()); afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe('지시 153 I', () => {
  it('I-3 검색 전에는 실제 스토어 문구도 목업 문구도 없고 «없음» 안내가 보인다, I-2 입력 이름이 있다', async () => {
    stub({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 2, tookMs: 9, excludedAmbiguous: 1, transitioning: false } });
    render(<SearchPage />);
    expect(screen.getByLabelText('검색어')).toBeInTheDocument();
    // 지시 409: 검색 전에는 «스토어 3개 쿼리 · 42ms» 목 문구를 그리지 않는다.
    expect(screen.queryByText(/스토어 2개 쿼리/)).not.toBeInTheDocument();
    expect(screen.queryByText('스토어 3개 쿼리 · 42ms')).not.toBeInTheDocument();
    // 대신 «없음» 안내 한 줄 + 다음 할 일이 보인다.
    expect(screen.getByText('검색어를 입력하고 검색을 누르세요.')).toBeInTheDocument();
  });
  it('I-4 결과 카드와 표 없음, excerpt 없음 줄 없음', async () => {
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '지식', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.9, source: 's', excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 2, tookMs: 9, excludedAmbiguous: 1, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    // 지시 334 8: «결과 N건 · AMBIGUOUS N건 제외» 글은 목업에 없어 내렸다 —
    // 검색 완료는 실제 스토어 문구로 기다린다.
    await waitFor(() => expect(screen.getByText('스토어 2개 쿼리 · 9ms')).toBeInTheDocument());
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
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
    // 지시 334: 검색 전 목 카드의 유형 알약 «Concept» 과 중복될 수 있다 —
    // 셀렉터 옵션(리스트박스 옵션)으로 한정해 고른다.
    const option = (await screen.findAllByText('Concept')).find((el) => el.closest('[role="option"], [role="listbox"]'));
    expect(option).toBeTruthy();
    fireEvent.click(option as HTMLElement);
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
    // 지시 334 8: «결과 N건» 글은 내렸다 — 검색 완료를 실제 스토어 문구로 확인한다.
    await waitFor(() => expect(screen.getByText('스토어 2개 쿼리 · 9ms')).toBeInTheDocument());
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
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '개인 노트', confidenceTag: 'INFERRED', confidence: 0.85, score: 0.94, source: 'ws-local/personal.rl', excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 3, tookMs: 42, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    // 지시 334 7: confidence 는 목업대로 INFERRED 행에만 붙는다 (SCREEN-07 :90).
    await waitFor(() => expect(screen.getByText('개인 노트 · ws-local/personal.rl · confidence 0.85')).toBeInTheDocument());
  });

  it('EXTRACTED 행에는 confidence 를 붙이지 않는다 (지시 334 7)', async () => {
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '지식', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.9, source: 'ws-local/knowledge.rl', excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 1, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('지식 · ws-local/knowledge.rl')).toBeInTheDocument());
    expect(screen.queryByText(/confidence 0\.90/)).not.toBeInTheDocument();
  });

  it('소스가 없으면 버킷명만 보인다', async () => {
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '지식', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.9, excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 1, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('지식')).toBeInTheDocument());
  });

  it('결과가 있어도 목업 예시 행(아키텍처 결정록 등)은 섞지 않는다', async () => {
    // 실제 메타는 목 문구와 다른 값으로 둔다 (지시 334 시험 대기 구분).
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '지식', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.9, source: 'ws-local/knowledge.rl', excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 5, tookMs: 7, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('스토어 5개 쿼리 · 7ms')).toBeInTheDocument());
    // 실제 목록(row 1건) 옆에 목업 예시 행 글자가 없다 (규칙 6).
    expect(screen.queryByText('아키텍처 결정록 — 스토어 분할 결정 (2026-12-25)')).toBeNull();
    expect(screen.queryByText('REQUIREMENTS — §3.2 저장·프로세스 매핑')).toBeNull();
    expect(screen.queryByText('Symbol: RelateStoreRule (code.rl)')).toBeNull();
    expect(screen.queryByText('Concept: 통합 모드 파사드 (검수 큐 이동)')).toBeNull();
  });

  it('목 요소가 없다 — 검색 결과가 있으면 전부 실제 자료', async () => {
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '지식', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.9, source: 'ws-local/knowledge.rl', excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 5, tookMs: 7, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('스토어 5개 쿼리 · 7ms')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });
});

describe('지시 334 — 화면 07 보정 (지시 409에서 반전)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('1·2: 검색 전 상태에는 예시 카드와 «스토어 3개 쿼리 · 42ms» 없이 «없음» 안내가 보인다', async () => {
    stub({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 3, tookMs: 42, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    // 지시 409: 예시 카드 4장과 칩 줄 오른쪽 목업 문구를 그리지 않는다.
    expect(screen.queryByText('아키텍처 결정록 — 스토어 분할 결정 (2026-12-25)')).toBeNull();
    expect(screen.queryByText('REQUIREMENTS — §3.2 저장·프로세스 매핑')).toBeNull();
    expect(screen.queryByText('Symbol: RelateStoreRule (code.rl)')).toBeNull();
    expect(screen.queryByText('Concept: 통합 모드 파사드 (검수 큐 이동)')).toBeNull();
    expect(screen.queryByText('스토어 3개 쿼리 · 42ms')).toBeNull();
    // «없음» 안내 한 줄 + 다음 할 일이 보인다.
    expect(screen.getByText('검색어를 입력하고 검색을 누르세요.')).toBeInTheDocument();
    // 그릴 자료가 없으므로 목 요소가 0개다.
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('9: 검색 결과가 0건이면 «결과가 없습니다.» 안내가 보이고 예시 카드는 없다', async () => {
    stub({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 5, tookMs: 7, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('스토어 5개 쿼리 · 7ms')).toBeInTheDocument());
    // 지시 409: 0건에 예시 카드를 그리지 않고 «없음» 안내가 보인다.
    expect(screen.getByText('결과가 없습니다. 다른 검색어를 쓰거나 검색 범위를 넓혀 보세요.')).toBeInTheDocument();
    expect(screen.queryByText('아키텍처 결정록 — 스토어 분할 결정 (2026-12-25)')).toBeNull();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });

  it('8: «결과 N건 · AMBIGUOUS N건 제외» 글은 그리지 않는다', async () => {
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '지식', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.9, source: 's', excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 2, tookMs: 9, excludedAmbiguous: 1, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('스토어 2개 쿼리 · 9ms')).toBeInTheDocument());
    expect(screen.queryByText(/결과 1건/)).not.toBeInTheDocument();
    expect(screen.queryByText(/AMBIGUOUS 1건 제외/)).not.toBeInTheDocument();
  });

  it('검색 실패면 오류 문구만 보이고 예시 카드가 없다 (지시 409)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ type: 'about:blank', title: 'Error', status: 500 }), { status: 500, headers: { 'Content-Type': 'application/json' } })));
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    // 실패 갈래는 지금대로 오류 문구만 — 예시 카드·«없음» 안내 없다.
    expect(screen.queryByText('아키텍처 결정록 — 스토어 분할 결정 (2026-12-25)')).toBeNull();
    expect(screen.queryByText('검색어를 입력하고 검색을 누르세요.')).not.toBeInTheDocument();
    expect(screen.queryByText(/결과가 없습니다/)).not.toBeInTheDocument();
  });
});

describe('지시 347 — 화면 07 보정 (지시 409에서 반전)', () => {
  it('검색 전에 목 카드가 그려지지 않는다', async () => {
    // 지시 347: 목 카드 높이 96px 을 확인했다. 지시 409로 검색 전 예시 카드를
    // 그리지 않게 되어, 이제 그 자리에 «없음» 안내만 있는 것을 확인한다.
    stub({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 2, tookMs: 9, excludedAmbiguous: 1, transitioning: false } });
    render(<SearchPage />);
    expect(screen.getByText('검색어를 입력하고 검색을 누르세요.')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-mock="true"]')).toHaveLength(0);
  });
});

describe('지시 363 — 화면 25 보정', () => {
  it('전환 중일 때만 부분 결과 줄·병합 중 카드·전환 완료 시 상자가 있다', async () => {
    stub({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 1, excludedAmbiguous: 0, transitioning: true, transitionMigrationId: 'mig-1' } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('부분 결과 — 병합 완료된 스토어만 조회됨')).toBeInTheDocument());
    // 지시 409: 검색 전 예시 카드가 사라져 «REQUIREMENTS — §3.2…» 는 병합 중
    // 카드 한 번만 남는다 (예전에는 예시 카드 1 + 병합 카드 1 = 2).
    expect(screen.getAllByText('REQUIREMENTS — §3.2 저장·프로세스 매핑').length).toBe(1);
    expect(screen.getByText('병합 중 — 부분')).toBeInTheDocument();
    expect(screen.getByText('전환 완료 시')).toBeInTheDocument();
  });

  it('전환 중이 아닐 때는 세 요소가 없다', async () => {
    stub({ items: [{ gid: 'g1', label: '노드', type: 'concept', bucketId: 'b1', bucketName: '지식', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.9, source: 's', excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 2, tookMs: 9, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('스토어 2개 쿼리 · 9ms')).toBeInTheDocument());
    expect(screen.queryByText('부분 결과 — 병합 완료된 스토어만 조회됨')).not.toBeInTheDocument();
    expect(screen.queryByText('병합 중 — 부분')).not.toBeInTheDocument();
    expect(screen.queryByText('전환 완료 시')).not.toBeInTheDocument();
  });
});

// 지시 365 — 화면 25 보정: «전환 완료 시» 상자 세로 배치와 공통 틀 «전환 중» 통로.
describe('지시 365 — 화면 25 보정', () => {
  afterEach(() => { clearShellTransitioning(); });

  it('«전환 완료 시» 상자는 제목·본문 세로 배치 — 위아래 14px 좌우 24px, 줄 사이 6px', async () => {
    stub({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 1, excludedAmbiguous: 0, transitioning: true, transitionMigrationId: 'mig-1' } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    const title = await screen.findByText('전환 완료 시');
    const body = screen.getByText(/배너가 사라지고/);
    // 제목과 본문은 다른 줄 — 상자는 세로 배치(flex column).
    const box = title.parentElement as HTMLElement;
    expect(box).toHaveStyle({ flexDirection: 'column', gap: '6px', padding: '14px 24px' });
    expect(body.parentElement).toBe(box);
    expect(title).not.toBe(body);
  });

  it('전환 중 응답을 받으면 공통 틀 통로가 켜진다 — 응답 안 하면 꺼진다', async () => {
    stub({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 1, excludedAmbiguous: 0, transitioning: true, transitionMigrationId: 'mig-1' } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await screen.findByText('전환 완료 시');
    expect(getShellTransitioning()).toBe(true);
    cleanup();
    stub({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 2, tookMs: 9, excludedAmbiguous: 0, transitioning: false } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('스토어 2개 쿼리 · 9ms')).toBeInTheDocument());
    expect(getShellTransitioning()).toBe(false);
  });
});

describe('지시 368 — 화면 25 보정', () => {
  it('전환 중 점선 카드에 Document 알약과 110px 병합 중 알약이 있다', async () => {
    stub({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 1, excludedAmbiguous: 0, transitioning: true, transitionMigrationId: 'mig-1' } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('Document')).toBeInTheDocument());
    expect(screen.getByText('병합 중 — 부분').style.width).toBe('110px');
  });
});

describe('지시 383 — 화면 25 보정', () => {
  it('전환 중 첫 결과 카드의 유형 알약은 최소 64px이고 진행 알약은 그리지 않는다 (지시 455)', async () => {
    stub({ items: [{ gid: 'g1', label: '노드', type: 'Note', bucketId: 'b1', bucketName: '지식', confidenceTag: 'EXTRACTED', confidence: 0.9, score: 0.9, source: 's', excerpt: '' }], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 1, excludedAmbiguous: 0, transitioning: true, transitionMigrationId: 'mig-1' } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getAllByText('Note').length).toBeGreaterThanOrEqual(1));
    const notePill = screen.getAllByText('Note').find((el) => el.style.minWidth === '64px');
    expect(notePill).toBeTruthy();
    expect(notePill!.style.textAlign).toBe('center');
    expect(screen.queryByText(/진행 92%/)).not.toBeInTheDocument();
  });

  it('전환 중 예시 카드 제목 안에 예시 알약 1개가 있다 (지시 455)', async () => {
    stub({ items: [], nextCursor: null, hasMore: false, meta: { storesQueried: 1, tookMs: 1, excludedAmbiguous: 0, transitioning: true, transitionMigrationId: 'mig-1' } });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '노드' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    await waitFor(() => expect(screen.getByText('REQUIREMENTS — §3.2 저장·프로세스 매핑')).toBeInTheDocument());
    expect(screen.getByText('REQUIREMENTS — §3.2 저장·프로세스 매핑').parentElement?.querySelectorAll('[data-mock-note="true"]')).toHaveLength(1);
  });
});
