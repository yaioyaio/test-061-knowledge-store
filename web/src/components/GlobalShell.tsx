'use client';

/**
 * 전역 내비 셸 (지시 126 D-112, 지시 127 D-113) — 목업 SCREEN-01의 상단 바·내비·상태 바를
 * Astryx AppShell·TopNav·SideNav로 옮긴다. 항목 16개와 예외 판정은 이 파일 한 곳에서 관리한다.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Badge } from '@astryxdesign/core/Badge';
import { SideNav, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { TopNav, TopNavHeading } from '@astryxdesign/core/TopNav';
import { Stack, Text } from '@astryxdesign/core';
import { notifications, review, workspace } from '@/src/lib/api';
import { formatDateTime } from '@/src/lib/datetime';
import { shellTitle } from '@/src/lib/mock/shell';
import { SCREEN25_MOCK_TRANSITION_PILL, SCREEN25_MOCK_TRANSITION_STATUS } from '@/src/lib/mock/screen-25';
import { getShellStatusText, getShellTransitioning, subscribeShellTransitioning } from '@/src/lib/shell-state';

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

/** 인증 전 세 경로만 셸 자체(상단 띠·바닥 띠·바탕)를 생략한다 — 지시 190 AL. */
export function isShellHidden(pathname: string): boolean {
  return pathname === '/login' || pathname === '/setup' || pathname === '/onboarding';
}

/** 지시 346 — 하위 경로가 속한 목업 고른 줄 (문서별 화면 대응).
 *  /browser → 그래프, /nodes/…/context → 검수 큐, 그 밖의 /nodes/… → 통합 검색,
 *  /integration·/migration → 설정, /repo-ingest → 인제스트. */
const SUBPATH_SELECTION: Array<[RegExp, string]> = [
  [/^\/browser\/?$/, '/graph'],
  [/^\/nodes\/[^/]+\/context\/?$/, '/review'],
  [/^\/nodes\/[^/]+(\/link)?\/?$/, '/search'],
  [/^\/integration\/?$/, '/settings'],
  [/^\/migration\/?$/, '/settings'],
  [/^\/migration\/[^/]+\/?$/, '/settings'],
  [/^\/repo-ingest\/?$/, '/ingest'],
];

function isSelected(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  if (pathname === href || pathname.startsWith(`${href}/`)) return true;
  return SUBPATH_SELECTION.some(([re, target]) => target === href && re.test(pathname));
}

export function GlobalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '/';
  const [reviewCount, setReviewCount] = useState<number | null>(null);
  const [notificationCount, setNotificationCount] = useState<number | null>(null);
  const [wsName, setWsName] = useState<string>('');
  const [integrationMode, setIntegrationMode] = useState<string>('logical');
  const [storeCount, setStoreCount] = useState<number | null>(null);
  const [lastFinishedAt, setLastFinishedAt] = useState<string | null>(null);
  // 지시 365 화면 25 항목 2·3: 검색 화면이 «전환 중» 응답을 받았을 때만 상단 바
  // 알약·상태 줄 글자를 전환 중 모양으로 바꾼다 (shell-state.ts 통로). 보통 때
  //는 기본값 false 라 다른 화면의 공통 틀은 한 픽셀도 바뀌지 않는다.
  const transitioning = useSyncExternalStore(subscribeShellTransitioning, getShellTransitioning, () => false);
  // 지시 388 화면 19: 전환 중 상태 줄 글의 선택 값 — 화면이 넘기면 그것을,
  // 안 넘기면 기존 문구(화면 25) 그대로. 색은 지금처럼 주황(#b45309).
  const statusTextOverride = useSyncExternalStore(subscribeShellTransitioning, getShellStatusText, () => null);

  // 지시 437: 배지·상태 줄 다시 조회 — 처음 한 번(workspace.get 포함)과
  // 경로 변경· 셸 갱신 이벤트(knowledge:shell-refresh) 때 부르는 조회다.
  // 조회 실패는 지금 값 유지 (catch 가 setState 하지 않는다). 언마운트 뒤
  // setState 를 막는 alive 플래그를 클로저로 공유한다.
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const loadShellData = useCallback(() => {
    if (!aliveRef.current) return;
    review.stats()
      .then((s) => { if (aliveRef.current && s) setReviewCount(s.pending); })
      .catch(() => { /* 배지 조회 실패는 내비를 막지 않는다 */ });
    notifications.unreadCount()
      .then((r) => { if (aliveRef.current && r) setNotificationCount(r.count); })
      .catch(() => { /* 배지 조회 실패는 내비를 막지 않는다 */ });
    workspace.stats()
      .then((s) => { if (aliveRef.current && s) { if (s.stores?.total != null) setStoreCount(s.stores.total); setLastFinishedAt(s.ingest?.lastFinishedAt ?? null); } })
      .catch(() => { /* 조회 실패해도 상태 바는 그대로 보인다 */ });
  }, []);

  useEffect(() => {
    if (!aliveRef.current) return;
    // 워크스페이스 이름·통합 모드는 처음 한 번만 (지시 437 — 다시 조회하지
    // 않는 함수 4개 목록에 없는 유일한 값).
    workspace.get()
      .then((w) => { if (aliveRef.current && w) { setWsName(w.name ?? ''); setIntegrationMode(w.integrationMode ?? 'logical'); } })
      .catch(() => { /* 조회 실패해도 바는 그대로 보인다 */ });
  }, []);

  // 지시 437 (가): 경로가 바뀔 때 배지·상태 줄을 다시 조회한다.
  useEffect(() => {
    loadShellData();
  }, [pathname, loadShellData]);

  // 지시 437 (나): 화면이 동작을 끝낸 뒤 보내는 셸 갱신 이벤트를 듣는다.
  // 리스너는 언마운트 때 정리한다.
  useEffect(() => {
    const onRefresh = () => loadShellData();
    window.addEventListener('knowledge:shell-refresh', onRefresh);
    return () => {
      window.removeEventListener('knowledge:shell-refresh', onRefresh);
    };
  }, [loadShellData]);

  if (isShellHidden(pathname)) {
    return <>{children}</>;
  }

  const groups: string[] = [];
  for (const item of NAV_ITEMS) {
    if (!groups.includes(item.group)) groups.push(item.group);
  }

  return (
    <>
      <AppShell
        height="fill"
        variant="wash"
        style={{ background: '#eef1f5', paddingBottom: '32px' }}
        contentPadding={pathname === '/notes' ? 0 : 4}
        topNav={
          <TopNav
            // 지시 352 공통 틀 항목 2: «지식 스튜디오» x=20 (목업) — 왼쪽 12px 로 줄인다.
            style={{ background: '#111827', height: '48px', color: '#ffffff', padding: '0 20px 0 12px' }}
            heading={<TopNavHeading heading="지식 스튜디오" data-testid="top-nav-heading" />}
            startContent={
              <Stack direction="horizontal" gap={2} style={{ marginLeft: '8px' }}>
                <Text data-testid="top-nav-title" data-mock={shellTitle(pathname) ? 'true' : undefined} style={{ color: '#9ca3af', fontSize: '13px' }}>
                  {shellTitle(pathname) ?? `워크스페이스: ${wsName}`}
                </Text>
              </Stack>
            }
            endContent={
              // 지시 352 공통 틀 항목 2: 알약 오른쪽 끝 x=1260 (목업 x=1088~1260) —
              // 오른쪽 여백 0. 지시 365 화면 25 항목 2: 전환 중이면 목업 SCREEN-25
              // (:7-8) 대로 바탕 옅은 노랑 #fef3c7·글자 «통합 모드: 전환 중…»
              // 진한 주황·갈색 #92400e 로 바꾼다 (모양 규격 그대로).
              <Text data-mock={transitioning ? 'true' : undefined} style={{ background: transitioning ? '#fef3c7' : '#1f2937', border: transitioning ? 'none' : '1px solid #374151', borderRadius: '12px', color: transitioning ? '#92400e' : '#93c5fd', fontSize: '12px', minWidth: '172px', height: '24px', lineHeight: '22px', padding: '0 12px', textAlign: 'center', marginRight: 0 }}>
                {transitioning ? SCREEN25_MOCK_TRANSITION_PILL : `통합 모드: ${integrationMode === 'logical' ? '논리적 (기본)' : integrationMode}`}
              </Text>
            }
          />
        }
        sideNav={isNavHidden(pathname) ? undefined : (
          <SideNav
            // 지시 352 공통 틀 항목 1: 첫 머리글 «버킷» y=79~80 (목업 y=84 기준선)
            // — 위 여백 6px.
            style={{ background: '#ffffff', borderRight: '1px solid #d1d5db', width: '220px', padding: '6px 4px 0' }}
            resizable={{ defaultWidth: 220, minWidth: 220, maxWidth: 220 }}
          >
            {groups.map((group, groupIndex) => (
              <SideNavSection
                key={group}
                title={group}
                isHeaderHidden={group === '알림'}
                style={{
                  // 지시 352 공통 틀 항목 1: 구역 사이 — 마지막 줄 아래 6px 에
                  // 가로줄, 가로줄 아래 26px 에 머리글 (목업 가로줄 369 → «찾기» 395).
                  ...(groupIndex > 0 ? { borderTop: '1px solid #e5e7eb', marginTop: '0px', paddingTop: '13px' } : {}),
                }}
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
                      data-testid="nav-item"
                      isSelected={isSelected(pathname, item.href)}
                      style={{
                        ...(isSelected(pathname, item.href)
                          ? { background: '#eff6ff', color: '#1d4ed8', borderLeft: '3px solid #2563eb', borderRadius: '6px' }
                          : { color: '#374151', borderLeft: '3px solid transparent' }),
                        height: '28px',
                        minHeight: '28px',
                        // 지시 352 공통 틀 항목 1: 줄 간격 30px (목업 92→122→152) —
                        // 위아래 여백 0.
                        margin: 0,
                        fontSize: '13px',
                        fontWeight: isSelected(pathname, item.href) ? 600 : 400,
                      }}
                      endContent={
                        count !== null && count > 0 ? (
                          <Badge variant="red" label={String(count)} style={{ background: '#fef2f2', color: '#b91c1c', height: '16px', minHeight: '16px', fontSize: '10px', borderRadius: '8px', padding: '0 6px' }} />
                        ) : undefined
                      }
                    />
                  );
                })}
                {group === '버킷' && (
                  // 지시 352 공통 틀 항목 1: «+ 버킷 추가» 아래 가로줄 y≈267 (목업) —
                  // 아래 여백 22px.
                  <Link href="/buckets" style={{ display: 'block', padding: '6px 14px 22px' }}>
                    <Text style={{ color: '#2563eb', fontSize: '12px' }}>+ 버킷 추가</Text>
                  </Link>
                )}
              </SideNavSection>
            ))}
          </SideNav>
        )}
      >
        {children}
      </AppShell>
      <Stack data-testid="status-bar"
        direction="horizontal"
        hAlign="between"
        style={{ position: 'fixed', bottom: 0, left: 0, right: 0, width: '100%', background: '#ffffff', borderTop: '1px solid #d1d5db', height: '32px', minHeight: '32px', padding: '0 35px 0 20px', zIndex: 10 }}
      >
        {/* 지시 365 화면 25 항목 3: 전환 중이면 목업 SCREEN-25 (:48) 대로 글자·색을
            바꾼다 (주황·갈색 #b45309). 보통 때는 경로별 상태 줄 그대로. */}
        <Text data-testid="status-text" data-mock={transitioning ? 'true' : undefined} style={{ color: transitioning ? '#b45309' : '#6b7280', fontSize: '11px' }}>
          {transitioning ? (statusTextOverride ?? SCREEN25_MOCK_TRANSITION_STATUS) : `${storeCount !== null ? `스토어 ${storeCount}개 · 로컬 퍼스트` : '로컬 퍼스트'}${lastFinishedAt ? ` · 마지막 인제스트 ${formatDateTime(lastFinishedAt)}` : ''}`}
        </Text>
        <Stack direction="horizontal" gap={2}>
          {/* 지시 382 공통 틀: «연결됨» 점 중심을 목업대로 x=1240으로 — 상태 줄
              오른쪽 안쪽 여백 20→35(+15). «근거 문서»는 8px 넘게 움직이면 안
              되므로 marginRight 21→6(-15)으로 보상해 제자리(끝 ≈1184)를
              유지한다. 결과: 점 중심 ≈1239.5, «연결됨» 끝 ≈1227(목업 1230). */}
          <span data-mock="true" data-testid="status-doc-link" style={{ color: '#1d4ed8', fontSize: '11px', marginRight: '6px' }}>근거 문서 ↗</span>
          <Text style={{ color: '#6b7280', fontSize: '11px' }}>연결됨</Text>
          <Text style={{ color: '#10b981', fontSize: '11px' }}>●</Text>
        </Stack>
      </Stack>
    </>
  );
}
