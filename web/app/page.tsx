'use client';

/**
 * 개요 화면 (화면 01) — 워크스페이스 홈.
 * 규격: 목업 SCREEN-01-WORKSPACE-OVERVIEW.
 * 세션 확인 후 미인증이면 로그인으로 이동.
 * 버킷 목록은 GET /buckets, 통계 패널은 GET /workspace/stats 에 연결돼 있다 (지시 38 G5).
 * 지시 39 H8: 워크스페이스 조회·이름 편집 연결 (GET/PATCH /workspace).
 * 서버가 받는 필드는 이름뿐이다 (workspacehandler.updateWorkspaceRequest 실측) —
 * 통합 모드는 전용 엔드포인트만 쓴다.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button, Heading, Stack, Text, TextInput } from '@astryxdesign/core';
import {
  auth,
  buckets,
  workspace,
  SessionStatus,
  WorkspaceStats,
  WorkspaceInfo,
  BucketItem,
  ApiError,
} from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';
import { asText } from '@/src/lib/text';
import { formatDateTime } from '@/src/lib/datetime';

/** 인제스트 모드 표기 (버킷 목록 행). */
const INGEST_LABEL: Record<string, string> = {
  manual: '수동',
  semi_auto: '반자동',
  auto: '자동',
};

export default function OverviewPage() {
  const [session, setSession] = useState<SessionStatus | null>(null);
  const [stats, setStats] = useState<WorkspaceStats | null>(null);
  const [checking, setChecking] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);
  // 지시 38 G5 — 버킷 목록은 GET /buckets 로 붙인다.
  const [bucketList, setBucketList] = useState<BucketItem[]>([]);
  const [bucketError, setBucketError] = useState<string | null>(null);
  const [bucketsLoaded, setBucketsLoaded] = useState(false);
  // 지시 39 H8 — 워크스페이스 조회·이름 편집 (GET/PATCH /workspace).
  const [wsInfo, setWsInfo] = useState<WorkspaceInfo | null>(null);
  const [wsName, setWsName] = useState('');
  const [wsSaving, setWsSaving] = useState(false);
  const [wsError, setWsError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    auth
      .session()
      .then((s) => {
        // 지시 125 D-111 결정 2: 계정이 아직 없으면 계정 설정으로 보낸다.
        // 로그인 화면에는 계정을 만들 길이 없으므로 여기서 한 번 더 확인한다 —
        // 첫 화면이 사용자를 막히는 자리다.
        if (s.setupRequired) {
          router.replace('/setup');
          return;
        }
        if (!s.authenticated) {
          router.replace('/login');
          return;
        }
        setSession(s);
        // 통계 로드 — 지시 52: 정규화본을 받는다. 응답 객체 자체가 없으면
        // null 이라 0 을 찍지 않고 '불러오지 못했습니다' 를 알린다.
        workspace
          .stats()
          .then((res) => {
            if (!res) {
              setStatsError('통계를 불러오지 못했습니다.');
              return;
            }
            setStats(res);
          })
          .catch((err) => {
            if (err instanceof ApiError && err.problem.status === 401) {
              router.replace('/login');
            } else if (err instanceof ApiError && err.problem.detail) {
              // 지시 65 D-51: 서버 detail 자리도 userMessage 로 합친다.
              setStatsError(userMessage(err, err.problem.detail));
            } else {
              setStatsError(userMessage(err, '통계를 불러오지 못했습니다.'));
            }
          });
        // 워크스페이스 조회 (지시 39 H8) — 실패해도 나머지 화면은 쓸 수 있다.
        workspace
          .get()
          .then((info) => {
            // 지시 49 P2: 서버가 이름을 생략하면 빈 칸으로 둔다 —
            // 그대로 두면 아래 .trim()에서 화면이 죽는다.
            setWsInfo(info);
            setWsName(asText(info.name));
          })
          .catch(() => {
            // 조회 실패는 조용히 둔다 — 편집 칸만 나타나지 않는다.
          });
      })
      .catch(() => router.replace('/login'))
      .finally(() => setChecking(false));
  }, [router]);

  // 버킷 목록 — 세션 확인과 별개로 불러온다 (지시 38 G5).
  // 응답은 콜백에서만 setState한다 (이펙트 본체 동기 setState 금지).
  useEffect(() => {
    let cancelled = false;
    buckets
      .list()
      .then((res) => {
        if (cancelled) return;
        setBucketList(res.items);
        setBucketsLoaded(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setBucketsLoaded(true);
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else if (err instanceof ApiError && err.problem.detail) {
          // 지시 65 D-51: 서버 detail 자리도 userMessage 로 합친다.
          setBucketError(userMessage(err, err.problem.detail));
        } else {
          setBucketError(userMessage(err, '버킷 목록을 불러오지 못했습니다.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (checking) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">확인 중…</Text>
      </Stack>
    );
  }

  if (!session) return null;

  /** 이름 저장 (지시 39 H8) — 서버가 받는 필드는 이름뿐이다. */
  async function handleSaveName() {
    if (!wsName.trim()) return;
    setWsSaving(true);
    setWsError(null);
    try {
      const updated = await workspace.update(wsName.trim());
      setWsInfo(updated);
    } catch (err) {
      if (err instanceof ApiError) {
        setWsError(err.problem.detail ?? err.problem.title ?? '이름을 저장하지 못했습니다.');
      } else {
        // 지시 65 D-51: 호스트 거부·스토어 잠김은 조치 문구를 보여 준다.
        setWsError(userMessage(err, '이름을 저장하지 못했습니다.'));
      }
      // 저장 실패 시 현재 값을 되돌린다.
      if (wsInfo) setWsName(asText(wsInfo.name));
    } finally {
      setWsSaving(false);
    }
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Heading level={1}>개요</Heading>

      <Text color="secondary">
        세션: {session.sessionId} · 만료: {formatDateTime(session.expiresAt)}
      </Text>

      {/* 워크스페이스 (지시 39 H8) — 목업 01의 '워크스페이스: 내 워크스페이스' 자리.
          서버가 받는 편집 필드는 이름뿐이고 통합 모드는 전용 엔드포인트만 쓴다. */}
      {wsInfo && (
        <Stack gap={2}>
          <Heading level={2}>워크스페이스</Heading>
          <Text size="sm">
            통합 모드: {wsInfo.integrationMode === 'logical' ? '논리적' : wsInfo.integrationMode}
          </Text>
          {wsError && (
            <Text color="accent" role="alert">{wsError}</Text>
          )}
          <Stack direction="horizontal" gap={2} hAlign="end">
            <TextInput
              label="이름"
              value={wsName}
              onChange={setWsName}
            />
            <Button
              label={wsSaving ? '저장 중…' : '저장'}
              isDisabled={wsSaving || wsName.trim().length === 0 || wsName === asText(wsInfo.name)}
              clickAction={handleSaveName}
            />
          </Stack>
        </Stack>
      )}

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

      {/* 버킷 목록 (화면 01 — 목업의 버킷 카드). GET /buckets 로 연결한다 (지시 38 G5).
          목업의 버킷별 노드 수(1,204 등)는 이 응답에 없는 값이라 표시하지 않는다 —
          버킷 수만큼 통계 API를 추가로 부르는 것은 이 화면 범위가 아니다. */}
      <Stack gap={2}>
        <Heading level={2}>버킷</Heading>
        {bucketError && (
          <Text color="accent" role="alert">{bucketError}</Text>
        )}
        {bucketList.length > 0 ? (
          <Stack gap={1}>
            {bucketList.map((b) => (
              <Text key={b.id}>
                {b.name} · 인제스트 {INGEST_LABEL[b.ingestMode] ?? b.ingestMode}
              </Text>
            ))}
          </Stack>
        ) : !bucketError ? (
          <Text color="secondary">
            {bucketsLoaded ? '등록된 버킷이 없습니다.' : '버킷 불러오는 중…'}
          </Text>
        ) : null}
        {/* 버킷 0개면 온보딩 마법사 진입 링크 (지시 40 — 첫 실행 판정용 서버 값이
            없어 경로로만 연다. 브라우저 저장소 판정은 쓰지 않는다). */}
        {bucketsLoaded && !bucketError && bucketList.length === 0 && (
          <Link href="/onboarding">
            <Button label="온보딩 마법사 열기 (워크스페이스 → 첫 버킷)" />
          </Link>
        )}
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