'use client';

/**
 * 전역 내비 셸 (지시 126 D-112) — 내비 항목 16개와 예외 판정을 한 곳에서 관리한다.
 * 목업 SCREEN-01의 좌측 220px 내비와 R-NAV-1~5를 Astryx AppShell·SideNav로 옮긴다.
 */
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Badge } from '@astryxdesign/core/Badge';
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { notifications, review } from '@/src/lib/api';

export interface NavItemDef {
  group: string;
  label: string;
  href: string;
  badgeKey?: 'review' | 'notifications';
}

export const NAV_ITEMS: NavItemDef[] = [
  { group: '버킷', label: '개요', href: '/' },
  { group: '버킷', label: '코드 / 프로젝트', href: '/code-bucket' },
  { group: '버킷', label: '지식 / 문서', href: '/knowledge-bucket' },
  { group: '버킷', label: '개인 노트', href: '/notes' },
  { group: '넣기', label: '인제스트', href: '/ingest' },
  { group: '넣기', label: '검수 큐', href: '/review', badgeKey: 'review' },
  { group: '찾기', label: '통합 검색', href: '/search' },
  { group: '찾기', label: '그래프', href: '/graph' },
  { group: '찾기', label: '위키', href: '/wiki' },
  { group: '찾기', label: '리포트', href: '/report' },
  { group: '찾기', label: '태그', href: '/tags' },
  { group: '관리', label: '버킷 관리', href: '/buckets' },
  { group: '관리', label: '스토어', href: '/stores' },
  { group: '관리', label: '백업 / 복원', href: '/backups' },
  { group: '관리', label: '설정', href: '/settings' },
  { group: '알림', label: '알림', href: '/notifications', badgeKey: 'notifications' },
];

export function isNavHidden(pathname: string): boolean {
  if (pathname === '/login' || pathname === '/setup' || pathname === '/onboarding' || pathname === '/code-graph') {
    return true;
  }
  return pathname.startsWith('/nodes/') && pathname.endsWith('/backlinks');
}

function isSelected(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function GlobalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '/';
  const [reviewCount, setReviewCount] = useState<number | null>(null);
  const [notificationCount, setNotificationCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    review.stats()
      .then((s) => { if (!cancelled && s) setReviewCount(s.pending); })
      .catch(() => { /* 배지 조회 실패는 내비를 막지 않는다 */ });
    notifications.unreadCount()
      .then((r) => { if (!cancelled) setNotificationCount(r.count); })
      .catch(() => { /* 배지 조회 실패는 내비를 막지 않는다 */ });
    return () => { cancelled = true; };
  }, []);

  if (isNavHidden(pathname)) {
    return <>{children}</>;
  }

  const groups: string[] = [];
  for (const item of NAV_ITEMS) {
    if (!groups.includes(item.group)) groups.push(item.group);
  }

  return (
    <AppShell
      height="auto"
      contentPadding={0}
      sideNav={
        <SideNav
          resizable={{ defaultWidth: 220, minWidth: 220, maxWidth: 220 }}
          header={<SideNavHeading heading="지식 스튜디오" headingHref="/" />}
        >
          {groups.map((group) => (
            <SideNavSection
              key={group}
              title={group}
              isHeaderHidden={group === '알림'}
            >
              {NAV_ITEMS.filter((i) => i.group === group).map((item) => {
                const count =
                  item.badgeKey === 'review' ? reviewCount :
                  item.badgeKey === 'notifications' ? notificationCount : null;
                return (
                  <SideNavItem
                    key={item.href}
                    label={item.label}
                    href={item.href}
                    isSelected={isSelected(pathname, item.href)}
                    endContent={count !== null && count > 0 ? <Badge variant="red" label={String(count)} /> : undefined}
                  />
                );
              })}
            </SideNavSection>
          ))}
        </SideNav>
      }
    >
      {children}
    </AppShell>
  );
}
