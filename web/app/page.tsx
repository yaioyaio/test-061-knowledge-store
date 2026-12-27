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
import { auth, SessionStatus } from '@/src/lib/api';

export default function OverviewPage() {
  const [session, setSession] = useState<SessionStatus | null>(null);
  const [checking, setChecking] = useState(true);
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

      <Stack gap={2}>
        <Heading level={2}>바로가기</Heading>
        <Stack direction="horizontal" gap={2}>
          <Link href="/search">
            <Button label="통합 검색" />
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