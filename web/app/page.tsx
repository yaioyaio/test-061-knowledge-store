'use client';

/**
 * 개요 화면 (화면 01) — 워크스페이스 홈.
 * 규격: 목업 SCREEN-01-WORKSPACE-OVERVIEW.
 * 세션 확인 후 미인증이면 로그인으로 이동.
 * 현재 버전: 검색 진입 + 로그아웃만 — 버킷 카드는 백엔드 버킷 API 연동 후속.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button, Heading, Stack, Text } from '@astryxdesign/core';
import { auth, workspace, SessionStatus, WorkspaceStats, ApiError } from '@/src/lib/api';

export default function OverviewPage() {
  const [session, setSession] = useState<SessionStatus | null>(null);
  const [stats, setStats] = useState<WorkspaceStats | null>(null);
  const [checking, setChecking] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    auth
      .session()
      .then((s) => {
        if (!s.authenticated) {
          router.replace('/login');
          return;
        }
        setSession(s);
        // 통계 로드
        workspace
          .stats()
          .then(setStats)
          .catch((err) => {
            if (err instanceof ApiError && err.problem.status === 401) {
              router.replace('/login');
            } else {
              setStatsError('통계를 불러오지 못했습니다.');
            }
          });
      })
      .catch(() => router.replace('/login'))
      .finally(() => setChecking(false));
  }, [router]);

  if (checking) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">확인 중…</Text>
      </Stack>
    );
  }

  if (!session) return null;

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Heading level={1}>개요</Heading>

      <Text color="secondary">
        세션: {session.sessionId} · 만료: {session.expiresAt ?? '-'}
      </Text>

      {/* 통계 패널 (화면 01 — SDD §2.1) */}
      <Stack gap={2}>
        <Heading level={2}>통계</Heading>
        {statsError && (
          <Text color="accent" role="alert">{statsError}</Text>
        )}
        {stats ? (
          <Stack gap={1}>
            <Text>버킷: 전체 {stats.buckets.total} · 활성 {stats.buckets.active}</Text>
            <Text>스토어: 전체 {stats.stores.total} · 실행 중 {stats.stores.running} · 사용 가능 {stats.stores.available}</Text>
            <Text>그래프: 노드 {stats.graph.nodeCount} · 간선 {stats.graph.edgeCount}</Text>
          </Stack>
        ) : !statsError ? (
          <Text color="secondary">통계 불러오는 중…</Text>
        ) : null}
      </Stack>

      <Stack gap={2}>
        <Heading level={2}>바로가기</Heading>
        <Stack direction="horizontal" gap={2}>
          <Link href="/search">
            <Button label="통합 검색" />
          </Link>
          {/* 내비 항목 — 내비 모델 표 등재 (지시 36 화면 02·03 버킷 항목). */}
          <Link href="/code-bucket">
            <Button label="코드 / 프로젝트" />
          </Link>
          <Link href="/knowledge-bucket">
            <Button label="지식 / 문서" />
          </Link>
          <Link href="/review">
            <Button label="검수 큐" />
          </Link>
          <Link href="/buckets">
            <Button label="버킷 관리" />
          </Link>
          <Link href="/stores">
            <Button label="스토어" />
          </Link>
          <Link href="/ingest">
            <Button label="인제스트" />
          </Link>
          <Link href="/tags">
            <Button label="태그" />
          </Link>
          <Link href="/graph">
            <Button label="그래프" />
          </Link>
          <Link href="/wiki">
            <Button label="위키" />
          </Link>
          <Link href="/report">
            <Button label="리포트" />
          </Link>
          <Link href="/dashboard">
            <Button label="버킷 대시보드" />
          </Link>
          <Link href="/browser">
            <Button label="데이터 브라우저" />
          </Link>
          <Link href="/notifications">
            <Button label="알림" />
          </Link>
          <Link href="/backups">
            <Button label="백업" />
          </Link>
          <Link href="/settings">
            <Button label="설정" />
          </Link>
        </Stack>
      </Stack>

      <Button
        label="로그아웃"
        clickAction={async () => {
          await auth.logout();
          router.push('/login');
          router.refresh();
        }}
      />
    </Stack>
  );
}