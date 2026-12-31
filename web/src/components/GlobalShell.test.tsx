import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GlobalShell, NAV_ITEMS, isNavHidden } from './GlobalShell';
import { setShellTransitioning, clearShellTransitioning } from '@/src/lib/shell-state';

const pathnameRef = { value: '/' };
vi.mock('next/navigation', () => ({
  usePathname: () => pathnameRef.value,
}));

vi.mock('@/src/lib/api', () => ({
  review: { stats: vi.fn().mockRejectedValue(new Error('실패')) },
  notifications: { unreadCount: vi.fn().mockRejectedValue(new Error('실패')) },
  workspace: {
    get: vi.fn().mockResolvedValue({ name: '', integrationMode: 'logical' }),
    stats: vi.fn().mockResolvedValue({ ingest: {} }),
  },
  stores: { list: vi.fn().mockResolvedValue({ items: [] }) },
}));

import { stores, workspace } from '@/src/lib/api';

const EXPECTED: Array<[string, string]> = [
  ['버킷', '개요'], ['버킷', '코드 / 프로젝트'], ['버킷', '지식 / 문서'], ['버킷', '개인 노트'],
  ['넣기', '인제스트'], ['넣기', '검수 큐'],
  ['찾기', '통합 검색'], ['찾기', '그래프'], ['찾기', '위키'], ['찾기', '리포트'], ['찾기', '태그'],
  ['관리', '버킷 관리'], ['관리', '스토어'], ['관리', '백업 / 복원'], ['관리', '설정'],
  ['알림', '알림'],
];
const EXPECTED_HREFS = ['/', '/code-bucket', '/knowledge-bucket', '/notes', '/ingest', '/review', '/search', '/graph', '/wiki', '/report', '/tags', '/buckets', '/stores', '/backups', '/settings', '/notifications'];

function navLinks() {
  const hrefs = new Set(EXPECTED_HREFS);
  if (!screen.queryAllByRole('link').length) return [];
  return screen.getAllByRole('link').filter((a) => {
    if (!hrefs.has(a.getAttribute('href') ?? '')) return false;
    // SideNavHeading 의 제목 링크는 내비 항목이 아니다.
    return a.textContent?.trim() !== '지식 스튜디오' && a.textContent?.trim() !== '+ 버킷 추가';
  });
}

afterEach(() => cleanup());

describe('전역 내비 자료', () => {
  it('16개를 규격 그룹·순서대로 정의한다', () => {
    expect(NAV_ITEMS).toHaveLength(16);
    expect(NAV_ITEMS.map((i) => [i.group, i.label])).toEqual(EXPECTED);
  });
  it('링크 주소가 결정 표와 같다', () => {
    expect(NAV_ITEMS.map((i) => i.href)).toEqual(EXPECTED_HREFS);
  });
});

describe('전역 내비 렌더', () => {
  it('16개를 그룹·순서대로 렌더하고 건수 조회 실패에도 보인다', async () => {
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const links = navLinks();
    expect(links).toHaveLength(16);
    // 지시 346: 버킷 줄의 수 배지는 링크 텍스트가 아니다 — 첫 라벨 span 만 비교한다.
    const linkText = (a: HTMLElement) => a.querySelector('span')?.textContent?.trim() ?? '';
    expect(links.map(linkText)).toEqual(EXPECTED.map((pair) => pair[1]));
    expect(links.map((a) => a.getAttribute('href'))).toEqual(EXPECTED_HREFS);
  });
  it('현재 경로의 항목에만 aria-current=page 가 붙는다', () => {
    pathnameRef.value = '/review';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const currents = navLinks().filter((a) => a.getAttribute('aria-current') === 'page');
    expect(currents).toHaveLength(1);
    expect(currents[0].getAttribute('href')).toBe('/review');
    pathnameRef.value = '/';
    cleanup();
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const root = navLinks().find((a) => a.getAttribute('href') === '/');
    expect(root?.getAttribute('aria-current')).toBe('page');
  });
});

describe('상단 바와 상태 바', () => {
  it('상단 바에 제목·워크스페이스 이름·통합 모드가 나온다', async () => {
    vi.mocked(workspace.get).mockResolvedValue({ id: 'ws', name: '내 워크스페이스', integrationMode: 'logical' } as never);
    pathnameRef.value = '/buckets';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    expect(screen.getByText('지식 스튜디오')).toBeTruthy();
    expect(await screen.findByText(/워크스페이스: 내 워크스페이스/)).toBeTruthy();
    expect(screen.getByText(/통합 모드: 논리적 \(기본\)/)).toBeTruthy();
  });
  it('+ 버킷 추가는 /buckets 링크이고 내비 항목은 16개다', () => {
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const add = screen.getByText('+ 버킷 추가');
    expect(add.closest('a')?.getAttribute('href')).toBe('/buckets');
    expect(navLinks()).toHaveLength(16);
  });
  it('하단 상태 바에 스토어 수가 나온다', async () => {
    vi.mocked(workspace.stats).mockResolvedValue({ stores: { total: 2 }, ingest: {} } as never);
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    expect(await screen.findByText(/스토어 2개 · 로컬 퍼스트/)).toBeTruthy();
  });
  it('워크스페이스·스토어 조회가 실패해도 내비와 본문이 보인다', async () => {
    vi.mocked(workspace.get).mockRejectedValue(new Error('실패'));
    vi.mocked(stores.list).mockRejectedValue(new Error('실패'));
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    expect(screen.getByText('지식 스튜디오')).toBeTruthy();
    expect(screen.getByText('본문')).toBeTruthy();
    expect(navLinks()).toHaveLength(16);
  });
});

describe('마지막 인제스트', () => {
  it('lastFinishedAt 이 있으면 상태 바에 마지막 인제스트가 나온다', async () => {
    vi.mocked(workspace.stats).mockResolvedValue({ ingest: { lastFinishedAt: '2026-12-25T14:02:00Z' } } as never);
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    expect(await screen.findByText(/마지막 인제스트/)).toBeTruthy();
  });
  it('lastFinishedAt 이 없으면 마지막 인제스트가 안 나온다', async () => {
    vi.mocked(workspace.stats).mockResolvedValue({ ingest: {} } as never);
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    expect(screen.getByText(/로컬 퍼스트/)).toBeTruthy();
    expect(screen.queryByText(/마지막 인제스트/)).toBeNull();
  });
});

describe('예외 경로', () => {
  it.each(['/login', '/setup', '/onboarding'])(
    '%s 에서는 내비가 없다', (path) => {
      pathnameRef.value = path;
      render(<GlobalShell><p>본문</p></GlobalShell>);
      expect(screen.getByText('본문')).toBeTruthy();
      expect(navLinks()).toHaveLength(0);
      expect(isNavHidden(path)).toBe(true);
      expect(screen.queryByText('지식 스튜디오')).toBeNull();
      expect(screen.queryByText(/로컬 퍼스트/)).toBeNull();
    });
  it.each(['/code-graph', '/nodes/x/backlinks'])(
    '%s 에서는 내비는 없지만 상단 띠와 바닥 띠가 있다', (path) => {
      pathnameRef.value = path;
      render(<GlobalShell><p>본문</p></GlobalShell>);
      expect(screen.getByText('본문')).toBeTruthy();
      expect(navLinks()).toHaveLength(0);
      expect(isNavHidden(path)).toBe(true);
      expect(screen.getByText('지식 스튜디오')).toBeTruthy();
      expect(screen.getByTestId('status-text')).toBeTruthy(); // 목업 상태 줄로 바뀌었다
    });
  it.each(['/buckets', '/dashboard', '/nodes/x'])(
    '%s 에서는 내비가 있다', (path) => {
      pathnameRef.value = path;
      render(<GlobalShell><p>본문</p></GlobalShell>);
      expect(navLinks()).toHaveLength(16);
      expect(isNavHidden(path)).toBe(false);
    });
});

describe('스토어 전체 수 (지시 135)', () => {
  it('목록 한 쪽 50개여도 통계의 전체 131을 보인다', async () => {
    pathnameRef.value = '/';
    vi.mocked(stores.list).mockResolvedValue({ items: Array.from({ length: 50 }, () => ({})) } as never);
    vi.mocked(workspace.stats).mockResolvedValue({ stores: { total: 131 }, ingest: {} } as never);
    render(<GlobalShell><p>본문</p></GlobalShell>);
    expect(await screen.findByText(/스토어 131개 · 로컬 퍼스트/)).toBeTruthy();
  });
});

describe('스토어 보조 길 금지 (지시 138)', () => {
  it('통계가 실패하고 목록이 50개여도 50개가 보이지 않는다', async () => {
    pathnameRef.value = '/';
    vi.mocked(stores.list).mockResolvedValue({ items: Array.from({ length: 50 }, () => ({})) } as never);
    vi.mocked(workspace.stats).mockRejectedValue(new Error('실패'));
    render(<GlobalShell><p>본문</p></GlobalShell>);
    await waitFor(() => expect(screen.queryByText(/스토어 50개/)).toBeNull());
    expect(screen.getByText(/로컬 퍼스트/)).toBeTruthy();
  });
});

describe('지시 174 C — 셸 여백 예외', () => {
  it('/notes 는 여백 0, /wiki 는 여백 그대로', () => {
    pathnameRef.value = '/notes'; render(<GlobalShell><p>본문</p></GlobalShell>);
    expect(screen.getByRole('main').className).toContain('x18gyask');
    cleanup();
    pathnameRef.value = '/wiki'; render(<GlobalShell><p>본문</p></GlobalShell>);
    expect(screen.getByRole('main').className).toContain('x1rey3nv');
  });
});

describe('지시 329 — 화면별 글자', () => {
  it('경로 /graph 면 상단 바 글자가 표의 글자이고 data-mock 이 있다', async () => {
    pathnameRef.value = '/graph';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const el = await screen.findByTestId('top-nav-title');
    expect(el.textContent).toBe('그래프 탐색기 — 전체 워크스페이스 그래프');
    expect(el.getAttribute('data-mock')).toBe('true');
  });
  it('경로 / 면 워크스페이스 글자이고 data-mock 이 없고 상태 줄은 실제 값이다', async () => {
    pathnameRef.value = '/';
    vi.mocked(workspace.get).mockResolvedValue({ id: 'ws', name: '내 워크스페이스', integrationMode: 'logical' } as never);
    vi.mocked(workspace.stats).mockResolvedValue({ stores: { total: 2 }, ingest: {} } as never);
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const el = await screen.findByTestId('top-nav-title');
    expect(el.textContent).toBe('워크스페이스: 내 워크스페이스');
    expect(el.getAttribute('data-mock')).toBeNull();
    expect(await screen.findByText(/스토어 2개 · 로컬 퍼스트/)).toBeTruthy();
  });
  it('경로 /tags 면 상태 줄이 실제 상태 글이다 (지시 416에서 반전)', async () => {
    pathnameRef.value = '/tags';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const status = await screen.findByTestId('status-text');
    expect(status).toHaveTextContent('로컬 퍼스트');
    expect(status).not.toHaveTextContent('태그 12개');
  });
  it('경로 /tags 에서 상태 줄에 data-mock이 없고 «태그 12개» 글이 없다', async () => {
    pathnameRef.value = '/tags';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const status = await screen.findByTestId('status-text');
    expect(status.getAttribute('data-mock')).toBeNull();
    expect(status).not.toHaveTextContent('태그 12개');
  });
  it('근거 문서 링크 글자가 있다', async () => {
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    expect(await screen.findByTestId('status-doc-link')).toHaveTextContent('근거 문서 ↗');
  });
});

describe('지시 346 — 공통 틀 보정', () => {
  it('버킷 세 줄에 숫자를 그리지 않는다 (지시 412에서 반전)', async () => {
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    await screen.findAllByTestId('nav-item');
    expect(screen.queryByTestId('nav-count-/code-bucket')).toBeNull();
    expect(screen.queryByTestId('nav-count-/knowledge-bucket')).toBeNull();
    expect(screen.queryByTestId('nav-count-/notes')).toBeNull();
  });
  it('하위 경로도 사이드바에서 속한 항목이 고른다 (문서 C-6)', async () => {
    pathnameRef.value = '/browser';
    const { unmount } = render(<GlobalShell><p>본문</p></GlobalShell>);
    const graphLink = navLinks().find((a) => a.getAttribute('href') === '/graph');
    expect(graphLink?.getAttribute('aria-current')).toBe('page');
    unmount();
    pathnameRef.value = '/nodes/g-1/context';
    const contextRender = render(<GlobalShell><p>본문</p></GlobalShell>);
    const reviewLink = navLinks().find((a) => a.getAttribute('href') === '/review');
    expect(reviewLink?.getAttribute('aria-current')).toBe('page');
    contextRender.unmount();
    pathnameRef.value = '/';
    cleanup();
  });
  it('상태 줄에 근거 문서 링크가 파랗고, 연결됨 글자 다음에 점이 온다', async () => {
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const docLink = await screen.findByTestId('status-doc-link');
    // 지시 382 공통 틀: «연결됨» 점 중심을 목업대로 x=1240으로 — 상태 줄 오른쪽
    // 안쪽 여백 20→35, «근거 문서»는 제자리(끝 ≈1184) 유지를 위해 marginRight
    // 21→6(-15)로 보상 (지시 374-era 값 21px에서 정확한 갱신).
    expect(docLink).toHaveStyle({ color: '#1d4ed8', marginRight: '6px' });
    const statusBar = screen.getByTestId('status-bar');
    expect(statusBar).toHaveStyle({ padding: '0 35px 0 20px' });
    const texts = Array.from(statusBar.querySelectorAll('*')).map((n) => n.textContent?.trim()).filter(Boolean);
    const connIdx = texts.findIndex((t) => t === '연결됨');
    const dotIdx = texts.findIndex((t) => t === '●');
    expect(connIdx).toBeGreaterThanOrEqual(0);
    expect(dotIdx).toBeGreaterThan(connIdx);
  });
  it('상단 바 알약이 목업 규격(최소 폭 172, 높이 24, 가운데 정렬)이다', async () => {
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const pill = await screen.findByText(/통합 모드:/);
    expect(pill).toHaveStyle({ minWidth: '172px', height: '24px', textAlign: 'center' });
  });
});

// 지시 352 — 공통 틀 보정: 사이드바 줄·구역 간격(목업 y<768 안에 알림), 상단 바 가로 위치.
describe('지시 352 — 공통 틀 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('내비 항목 줄 간격 — 위아래 여백 0 (목업 줄 간격 30) ', async () => {
    pathnameRef.value = '/graph';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const items = await screen.findAllByTestId('nav-item');
    expect(items.length).toBe(16);
    // 지시 352 항목 1: 항목 높이는 28 그대로, 여백 0 (줄 간격은 부품 간격 2 + 28 = 30).
    expect(items[0]).toHaveStyle({ height: '28px', minHeight: '28px', margin: '0px' });
  });

  it('구역 사이 — 위 여백 0, 위 패딩 13px (목업 가로줄 아래 26px 에 머리글)', async () => {
    pathnameRef.value = '/graph';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    await screen.findAllByTestId('nav-item');
    // 가로줄이 있는 구역(넣기·찾기·관리·알림) — borderTop + marginTop 0 + paddingTop 13.
    const sections = Array.from(document.querySelectorAll('[data-direction], div')).filter((el) => {
      const s = el.getAttribute('style') ?? '';
      return s.includes('border-top: 1px solid rgb(229, 231, 235)');
    });
    expect(sections.length).toBeGreaterThanOrEqual(4);
    for (const sec of sections) {
      expect(sec).toHaveStyle({ marginTop: '0px', paddingTop: '13px' });
    }
  });

  it('«+ 버킷 추가» 링크 아래 여백 22px (목업 가로줄 y≈267)', async () => {
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    await screen.findAllByTestId('nav-item');
    const link = screen.getByText('+ 버킷 추가').closest('a') as HTMLAnchorElement;
    expect(link).toHaveStyle({ padding: '6px 14px 22px' });
  });

  it('상단 바 — 왼쪽 패딩 12px(«지식 스튜디오» x=20), 알약 오른쪽 여백 0', async () => {
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const heading = await screen.findByTestId('top-nav-heading');
    // «지식 스튜디오»를 담은 상단 바 — 목업대로 왼쪽 12px (글자 x=20).
    let bar: HTMLElement | null = heading;
    let found = '';
    while (bar) {
      const s = bar.getAttribute('style') ?? '';
      if (s.includes('height: 48px')) { found = s; break; }
      bar = bar.parentElement;
    }
    expect(found).toContain('padding: 0px 20px 0px 12px');
    // 통합 모드 알약 — 오른쪽 여백 0 (오른쪽 끝 x=1260).
    const pill = await screen.findByText(/통합 모드:/);
    expect(pill).toHaveStyle({ marginRight: '0px' });
  });
});

// 지시 365 — 화면 25 보정: 검색 화면이 «전환 중» 응답을 받았을 때만 상단 바 알약·
// 상태 줄 글자가 전환 중 모양으로 바뀐다 (shell-state.ts 통로). 보통 때 그대로.
describe('지시 365 — 화면 25 보정', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); clearShellTransitioning(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); clearShellTransitioning(); });

  it('전환 중이면 알약 «통합 모드: 전환 중…» 바탕 #fef3c7 글자 #92400e', async () => {
    pathnameRef.value = '/search';
    setShellTransitioning();
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const pill = await screen.findByText('통합 모드: 전환 중…');
    expect(pill).toHaveStyle({ background: 'rgb(254, 243, 199)', color: 'rgb(146, 64, 14)' });
    expect(pill.getAttribute('data-mock')).toBe('true');
  });

  it('전환 중이면 상태 줄 글자·색도 목업대로 (#b45309)', async () => {
    pathnameRef.value = '/search';
    setShellTransitioning();
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const status = await screen.findByTestId('status-text');
    expect(status).toHaveTextContent('전환 진행 중 — 이 화면은 전환 중 검색 상태 표시(R-INT-4)를 보여줍니다 · 완료 시 자동 갱신');
    expect(status).toHaveStyle({ color: 'rgb(180, 83, 9)' });
    expect(status.getAttribute('data-mock')).toBe('true');
  });

  it('전환 중이 아니면 보통 알약 «통합 모드: 논리적 (기본)»·상태 줄이 실제 상태 글이다 (지시 416에서 반전)', async () => {
    pathnameRef.value = '/search';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const pill = await screen.findByText(/통합 모드: 논리적 \(기본\)/);
    expect(pill).toHaveStyle({ background: 'rgb(31, 41, 55)', color: 'rgb(147, 197, 253)' });
    const status = screen.getByTestId('status-text');
    expect(status).toHaveTextContent('로컬 퍼스트');
    expect(status).not.toHaveTextContent('결과 4건');
    expect(status).toHaveStyle({ color: 'rgb(107, 114, 128)' });
  });
});

// 지시 382 — 공통 틀: 상태 줄 오른쪽 «연결됨» 점의 중심을 목업 SCREEN-01
// (:87 (1240,784) r4, «연결됨» 끝 1230)대로 x=1240으로 — 상태 줄 오른쪽
// 안쪽 여백만 고친다(20→35). «근거 문서» 위치(오른쪽 끝 ≈1185)는 8px 넘게
// 움직이면 안 되므로 그 marginRight 만 -15(21→6)로 보상한다.
describe('지시 382 — 공통 틀 보정', () => {
  afterEach(() => cleanup());

  it('상태 줄 오른쪽 안쪽 여백이 35px이다 (점 중심 x=1240)', async () => {
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    await screen.findByTestId('status-doc-link');
    const statusBar = screen.getByTestId('status-bar');
    // 왼쪽 여백 20 유지 + 오른쪽 35 — 점 중심 1280-35-점반경 ≈ 1240.
    expect(statusBar).toHaveStyle({ padding: '0 35px 0 20px' });
  });

  it('«근거 문서»는 제 자리를 유지한다 — marginRight 6px (이전 21px, -15 보상)', async () => {
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    const docLink = await screen.findByTestId('status-doc-link');
    // 오른쪽 끝이 8px 넘게 움직이면 안 된다 — 여백 -15 보상(21→6)으로 제자리.
    expect(docLink).toHaveStyle({ marginRight: '6px' });
  });

  it('«연결됨» 글자 다음에 «●» 점이 온다 (순서·글자 그대로)', async () => {
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    await screen.findByTestId('status-doc-link');
    const statusBar = screen.getByTestId('status-bar');
    const texts = Array.from(statusBar.querySelectorAll('*')).map((n) => n.textContent?.trim()).filter(Boolean);
    const connIdx = texts.findIndex((t) => t === '연결됨');
    const dotIdx = texts.findIndex((t) => t === '●');
    expect(connIdx).toBeGreaterThanOrEqual(0);
    expect(dotIdx).toBeGreaterThan(connIdx);
  });
});

// 지시 437 — 배지·상태 줄 다시 조회: 경로 변경과 셸 갱신 이벤트.
describe('지시 437 — 배지·상태 줄 다시 조회', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('경로가 바뀌면 배지·상태 줄 조회가 다시 불린다 (처음 한 번 더)', async () => {
    vi.mocked(workspace.stats).mockResolvedValue({ stores: { total: 3 }, ingest: {} } as never);
    pathnameRef.value = '/';
    const { rerender } = render(<GlobalShell><p>본문</p></GlobalShell>);
    // 처음 조회 — 스토어 수 표시로 확인.
    expect(await screen.findByText(/스토어 3개 · 로컬 퍼스트/)).toBeTruthy();
    const afterFirst = vi.mocked(workspace.stats).mock.calls.length;
    expect(afterFirst).toBeGreaterThanOrEqual(1);
    // 경로 변경 — usePathname 스텁이 새 값을 내게 하고 다시 그린다.
    pathnameRef.value = '/review';
    rerender(<GlobalShell><p>본문</p></GlobalShell>);
    await waitFor(() => expect(vi.mocked(workspace.stats).mock.calls.length).toBeGreaterThan(afterFirst));
  });

  it('knowledge:shell-refresh 이벤트가 오면 다시 불린다', async () => {
    vi.mocked(workspace.stats).mockResolvedValue({ stores: { total: 4 }, ingest: {} } as never);
    pathnameRef.value = '/';
    render(<GlobalShell><p>본문</p></GlobalShell>);
    expect(await screen.findByText(/스토어 4개 · 로컬 퍼스트/)).toBeTruthy();
    const afterFirst = vi.mocked(workspace.stats).mock.calls.length;
    window.dispatchEvent(new Event('knowledge:shell-refresh'));
    await waitFor(() => expect(vi.mocked(workspace.stats).mock.calls.length).toBeGreaterThan(afterFirst));
  });
});
