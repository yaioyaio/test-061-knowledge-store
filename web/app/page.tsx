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
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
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
import { loadBucketGraphCounts, formatCount, GraphCounts } from '@/src/lib/bucket-graph-counts';
import { formatDateTime } from '@/src/lib/datetime';
import { ingestPillStyle } from '@/src/lib/ingest-pill';
import { ScreenHeader } from '@/src/components/bucket-screen';
import { MOCK_SCREEN_01_BACKEND, MOCK_SCREEN_01_STORE, SCREEN01_MOCK_BUCKET_CARDS } from '@/src/lib/mock/screen-01';
import { MockNote } from '@/src/components/mock-note';

/** 인제스트 모드 표기 (버킷 카드 알약). */
const INGEST_LABEL: Record<string, string> = { manual: '수동', semi_auto: '반자동', auto: '자동 인제스트' };

export default function OverviewPage() {
  const [session, setSession] = useState<SessionStatus | null>(null);
  const [stats, setStats] = useState<WorkspaceStats | null>(null);
  const [checking, setChecking] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);
  // 지시 38 G5 — 버킷 목록은 GET /buckets 로 붙인다.
  const [countsByBucket, setCountsByBucket] = useState<Record<string, GraphCounts>>({});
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
        loadBucketGraphCounts(res.items.map((b) => b.id), buckets.stats).then((m) => { if (!cancelled) setCountsByBucket(m); }).catch(() => {});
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
      <Stack gap={4} style={{ padding: '8px 16px 16px' }}>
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
    <Stack gap={4} style={{ padding: '8px 16px 16px' }}>
      <ScreenHeader title="버킷 개요" subtitle="버킷 = 스토어 = 프로세스 (1:1:1) · 프로젝트당 Relate 스토어 1개" />

      {bucketError && (
        <Text color="accent" role="alert">{bucketError}</Text>
      )}
      <Grid columns={3} style={{ gridTemplateColumns: 'repeat(3, 316px)', columnGap: '20px', rowGap: '24px', width: '988px', marginTop: '9px' }}>
        {bucketList.map((b) => (
          <Card key={b.id} width={316} height={200} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px' }}>
            <Stack style={{ height: '100%', gap: 0 }}>
              <Text style={{ color: '#111827', fontSize: '16px', fontWeight: 700, lineHeight: '22px', marginBottom: '6px' }}>{b.name}</Text>
              <Text style={{ ...ingestPillStyle(b.ingestMode), lineHeight: '22px', marginBottom: '10px' }}>{INGEST_LABEL[b.ingestMode] ?? b.ingestMode}</Text>
              <Text data-testid="overview-bucket-counts" style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>{countsByBucket[b.id] ? `노드 ${formatCount(countsByBucket[b.id].nodeCount)} · 엣지 ${formatCount(countsByBucket[b.id].relCount)}` : '노드 — · 엣지 —'}</Text>
              <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>{MOCK_SCREEN_01_STORE}</Text>
              <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>{MOCK_SCREEN_01_BACKEND}</Text>
              <Link href="/dashboard" style={{ marginTop: 'auto', paddingBottom: '0' }}>
                <Text style={{ color: '#2563eb', fontSize: '12px' }}>버킷 대시보드 →</Text>
              </Link>
            </Stack>
          </Card>
        ))}
        {/* 지시 315 (다): 실제 버킷 목록이 없을 때(빈 상태)만 목업 SCREEN-01 의 예시
            버킷 카드 3장을 목 자료로 그린다 (규칙 6 — 지시 294 의 화면 27 과 같은 꼴).
            지시 424 (다): «버킷 열기 →» 단추 — 카드 묶음 안 예시 단추라 비활성 +
            title «예시 화면의 단추입니다». 자리·크기·색 유지. */}
        {bucketsLoaded && !bucketError && bucketList.length === 0 &&
          SCREEN01_MOCK_BUCKET_CARDS.map((card) => (
            <Card key={card.name} width={316} height={200} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px' }}>
              <Stack style={{ height: '100%', gap: 0 }}>
                {/* 지시 424: 카드 묶음 전체가 목 상수 예시 — 제목 줄에 «예시» 표시를 붙인다. */}
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Text data-mock="true" style={{ color: '#111827', fontSize: '16px', fontWeight: 700, lineHeight: '22px' }}>{card.name}</Text>
                  <MockNote />
                </span>
                <Text data-mock="true" style={{ display: 'inline-block', width: 'fit-content', height: '22px', borderRadius: '11px', fontSize: '11px', padding: '0 12px', lineHeight: '22px', textAlign: 'center', background: card.pill.fill, color: card.pill.color, marginBottom: '10px' }}>{card.pill.label}</Text>
                <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>{card.counts}</Text>
                <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>{card.store}</Text>
                <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>{card.backend}</Text>
                {/* 지시 424 (다): «노트 열기 →» 단추 — 예시 묶음 안 단추라 비활성 +
                    title «예시 화면의 단추입니다». 자리·크기·색 유지. */}
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title="예시 화면의 단추입니다"
                  data-mock="true"
                  style={{ background: 'none', border: 'none', padding: 0, color: '#2563eb', fontSize: '12px', cursor: 'default', textAlign: 'left', marginTop: 'auto', paddingBottom: '0' }}
                >
                  {card.link}
                </button>
              </Stack>
            </Card>
          ))}
        <Link href="/buckets">
          <Card width={316} height={120} padding={6} style={{ background: 'transparent', border: '1px dashed #9ca3af', borderRadius: '10px', padding: '38px 24px 38px' }}>
            <Stack gap={1} hAlign="center">
              <Text style={{ color: '#6b7280', fontSize: '14px', lineHeight: '20px' }}>+ 버킷 추가</Text>
              <Text style={{ color: '#9ca3af', fontSize: '11px', lineHeight: '20px' }}>메타데이터(레이블)로 생성 · 재배치 가능</Text>
            </Stack>
          </Card>
        </Link>
      </Grid>

      {/* 목업 01에 없는 기능은 '워크스페이스' 구역에 모아 둔다 (지시 130 결정 5). */}
      <Stack gap={2} style={{ maxWidth: '988px' }}>
        <Heading level={2}>워크스페이스</Heading>
        <Text color="secondary">
          로그인 만료: {formatDateTime(session.expiresAt)}
        </Text>
        {wsInfo && (
          <Stack gap={2}>
            <Text size="sm">
              통합 모드: {wsInfo.integrationMode === 'logical' ? '논리적' : wsInfo.integrationMode}
            </Text>
            {wsError && (
              <Text color="accent" role="alert">{wsError}</Text>
            )}
            <Stack direction="horizontal" gap={2} hAlign="end" style={{ maxWidth: '988px' }}>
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
        {statsError && (
          <Text color="accent" role="alert">{statsError}</Text>
        )}
        {stats && (
          <Text>그래프: 노드 {stats.graph.nodeCount} · 간선 {stats.graph.edgeCount}</Text>
        )}
        {bucketsLoaded && !bucketError && bucketList.length === 0 && (
          <Link href="/onboarding">
            <Button label="온보딩 마법사 열기 (워크스페이스 → 첫 버킷)" />
          </Link>
        )}
        <Stack direction="horizontal" gap={2}>
          <Link href="/dashboard">
            <Button label="버킷 대시보드" />
          </Link>
          <Link href="/browser">
            <Button label="데이터 브라우저" />
          </Link>
        </Stack>
        <Button
          label="로그아웃" style={{ maxWidth: '988px' }}
          clickAction={async () => {
            await auth.logout();
            router.push('/login');
            router.refresh();
          }}
        />
      </Stack>
    </Stack>
  );
}
