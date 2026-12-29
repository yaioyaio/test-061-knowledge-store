import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GlobalShell, NAV_ITEMS, isNavHidden } from './GlobalShell';

const pathnameRef = { value: '/' };
vi.mock('next/navigation', () => ({
  usePathname: () => pathnameRef.value,
}));

vi.mock('@/src/lib/api', () => ({
  review: { stats: vi.fn().mockRejectedValue(new Error('실패')) },
  notifications: { unreadCount: vi.fn().mockRejectedValue(new Error('실패')) },
}));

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
    return a.textContent?.trim() !== '지식 스튜디오';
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
    expect(links.map((a) => a.textContent?.trim())).toEqual(EXPECTED.map((pair) => pair[1]));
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

describe('예외 경로', () => {
  it.each(['/login', '/setup', '/onboarding', '/code-graph', '/nodes/x/backlinks'])(
    '%s 에서는 내비가 없다', (path) => {
      pathnameRef.value = path;
      render(<GlobalShell><p>본문</p></GlobalShell>);
      expect(screen.getByText('본문')).toBeTruthy();
      expect(navLinks()).toHaveLength(0);
      expect(isNavHidden(path)).toBe(true);
    });
  it.each(['/buckets', '/dashboard', '/nodes/x'])(
    '%s 에서는 내비가 있다', (path) => {
      pathnameRef.value = path;
      render(<GlobalShell><p>본문</p></GlobalShell>);
      expect(navLinks()).toHaveLength(16);
      expect(isNavHidden(path)).toBe(false);
    });
});
