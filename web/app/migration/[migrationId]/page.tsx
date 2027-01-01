'use client';

/**
 * 마이그레이션 상태 화면 (화면 19) — 마이그레이션 진행 상태 폴링.
 * 규격: 목업 SCREEN-19-MIGRATION-STATUS, API 명세 §4.7 GET /migration/{migrationId}.
 * 지시 34: 2초 간격 폴링, 완료(completed)·실패(failed)면 폴링 멈춤, 언마운트 시 타이머 정리.
 * 실패 시 error_detail 사유를 보여준다.
 */

import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Badge, Button, ProgressBar, Stack, Text } from '@astryxdesign/core';
import { ScreenHeader } from '@/src/components/bucket-screen';
import {
  migration,
  ApiError,
  RestorePreview,
  MigrationStatusResponse,
} from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';
import { useBucketNames } from '@/src/lib/use-bucket-names';
import { formatDateTime } from '@/src/lib/datetime';
import { setShellTransitioning, clearShellTransitioning } from '@/src/lib/shell-state';
import { MockNote } from '@/src/components/mock-note';
import {
  SCREEN19_MOCK_AFTER_STRUCTURE,
  SCREEN19_MOCK_PROGRESS_LABEL,
  SCREEN19_MOCK_TRANSITION_STATUS,
} from '@/src/lib/mock/screen-19';

// 이 화면은 마이그레이션 ID를 라우트 파라미터로 받고 실시간 폴링한다 — 정적 프리렌더 금지.
export const dynamic = 'force-dynamic';

/** 서버 단계 이름 → 목업 한글 라벨. 서버는 6단계(validate·snapshot·prepare-target·
 *  copy-graph·verify-integrity·finalize)로 나뉘어 있다. 지시 32 D-23: 실제 단계를
 *  그대로 표시하고 진행률은 단계 수로 계산한다. 지시 336 항목 2: 표시는 목업대로 —
 *  가로 원·잇는 선(온보딩 단계 표시 구조 본), 이름은 원 오른쪽. */
const STEP_LABELS: Record<string, string> = {
  validate: '검증',
  snapshot: '스냅샷 생성',
  'prepare-target': '대상 스토어 준비',
  'copy-graph': '병합 진행 중',
  'verify-integrity': 'gid 무결성 검증',
  finalize: '확정',
};

/** 지시 483: 되돌리기(physical_to_logical) 방향의 단계 이름 — 서버 단계 이름은 전환과 같지만
 *  하는 일이 다르다(snapshot 은 스냅샷 확인, copy-graph 는 스냅샷으로 스토어 복원). */
const RESTORE_STEP_LABELS: Record<string, string> = {
  validate: '검증',
  snapshot: '스냅샷 확인',
  'copy-graph': '스토어 복원',
  finalize: '확정',
};

/** 지시 336 항목 2: 단계 표시 한 칸의 원 상태 색 — 온보딩 단계 표시와 같은 규격
 *  (완료 초록, 진행 파랑, 대기 회색 테두리). 지시 348 화면 19 항목 1: 대기 테두리는
 *  목업대로 #9ca3af. */
function stepCircleStyle(state: string): { background: string; border: string; color: string } {
  if (state === 'done') return { background: '#10b981', border: '2px solid #10b981', color: '#ffffff' };
  if (state === 'running') return { background: '#2563eb', border: '2px solid #2563eb', color: '#ffffff' };
  return { background: '#ffffff', border: '2px solid #9ca3af', color: '#9ca3af' };
}

/** 전체 상태 배지 라벨·variant. */
function statusBadge(status: string): { label: string; variant: 'neutral' | 'info' | 'success' | 'error' } {
  if (status === 'completed') return { label: '완료', variant: 'success' };
  if (status === 'failed') return { label: '실패', variant: 'error' };
  if (status === 'running') return { label: '진행 중', variant: 'info' };
  if (status === 'rolled_back') return { label: '되돌림', variant: 'neutral' };
  return { label: status, variant: 'neutral' };
}

/** 진행 방향 라벨 — 값은 열거형 두 개뿐이다
 *  (`db/migrations/000001_initial_schema.up.sql:23` 의 `migration_direction`).
 *  표에 없는 값이 오면 라벨을 지어내지 않고 원본을 그대로 보여 준다 (지시 154). */
const DIRECTION_LABELS: Record<string, string> = {
  logical_to_physical: '논리적 → 물리적',
  physical_to_logical: '물리적 → 논리적',
};

function directionLabel(direction: string): string {
  return DIRECTION_LABELS[direction] ?? direction;
}

export default function MigrationStatusPage() {
  const router = useRouter();
  const params = useParams();
  const migrationId = typeof params.migrationId === 'string' ? params.migrationId : '';

  const bucketNames = useBucketNames();
  const [status, setStatus] = useState<MigrationStatusResponse | null>(null);
  // 마이그레이션 ID가 없으면 로드할 것이 없으므로 처음부터 로딩 아님.
  const [loading, setLoading] = useState(Boolean(migrationId));
  const [error, setError] = useState<string | null>(null);
  // 지시 35 R1: 되돌리기(논리 복원) 2단계 확인 상태.
  const [restoring, setRestoring] = useState(false);
  const [restorePreview, setRestorePreview] = useState<RestorePreview | null>(null);
  const [restoreConfirmToken, setRestoreConfirmToken] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  // 지시 403 (다): 조회 실패가 3번 연속이면 재조회를 멈추고 «다시 시도» 단추를
  // 보여 준다 — 성공 한 번이면 카운터를 리셋한다.
  const [failCount, setFailCount] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  // 지시 403 (다) — 실패 횟수의 권위 있는 사본 (업데이터 안 부수 효과 금지 —
  // 상태는 화면 표시용, 예약 판단은 이 카운터로 한다).
  const failCountRef = useRef(0);
  // 지시 403 (다) — «다시 시도» 단추가 이펙트 밖에서 폴링을 재시작할 수
  // 있게 하는 통로 (이펙트가 만든 poll 을 ref 로 노출).
  const pollRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    mountedRef.current = true;

    /** 진행 상태 1회 조회 — 완료(completed)·실패(failed)면 폴링 정지. */
    async function poll() {
      if (!migrationId || !mountedRef.current) return;
      try {
        const res = await migration.get(migrationId);
        if (!mountedRef.current) return;
        setStatus(res);
        setError(null);
        setLoading(false);
        setRetrying(false);
        failCountRef.current = 0;
        setFailCount(0);
        // 성공·실패면 폴링 정지.
        if (res.status === 'completed' || res.status === 'failed') {
          return;
        }
        // 2초 뒤 재요청.
        timerRef.current = setTimeout(() => void poll(), 2000);
      } catch (err) {
        if (!mountedRef.current) return;
        setLoading(false);
        setRetrying(false);
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
          return;
        }
        // 지시 403 (가): 조회 실패 시 예시 진행 화면을 그리지 않는다 —
        // «통합 모드 설정으로» 단추가 있는 오류 화면으로 간다 (예시 본문
        // 그리기 분기는 실제 자료(status)가 있을 때만 사용된다).
        const notFound = err instanceof ApiError && err.problem.status === 404;
        setError(
          notFound
            ? '마이그레이션을 찾을 수 없습니다.'
            : userMessage(err, '마이그레이션 상태를 불러오지 못했습니다.'),
        );
        // 지시 403 (다): 실패 횟수를 세어 3번 연속이면 재시도를 멈춘다.
        failCountRef.current += 1;
        setFailCount(failCountRef.current);
        if (failCountRef.current < 3) {
          // 조회 실패는 재시도 (일시 오류 가능) — 3번 미만일 때만 예약.
          timerRef.current = setTimeout(() => void poll(), 2000);
        }
      }
    }
    pollRef.current = poll;

    if (migrationId) {
      void poll();
    }
    return () => {
      // 언마운트 시 타이머 정리 (지시 34 — 언마운트 뒤 요청 없음).
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [migrationId, router]);

  /** 지시 403 (다) — «다시 시도»: 실패 카운터를 리셋하고 폴링을 다시 시작한다. */
  function retry() {
    if (!mountedRef.current) return;
    failCountRef.current = 0;
    setFailCount(0);
    setRetrying(true);
    setError(null);
    setLoading(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    void pollRef.current?.();
  }

  /* 지시 378 화면 19: 예시(목업 본문)일 동안만 공통 틀 «전환 중» 표시 —
     shell-state.ts 기존 통로 (화면 25와 같은 방법). 실제 자료가 오거나
     화면을 떠나면(언마운트) 끈다. 예시 본문이 계속 보이는 동안은 켜진 채로 둔다.
     조기 반환(마이그레이션 없음·로딩) 뒤에 두면 훅 개수가 렌더마다 바뀌어
     깨지므로 최상부에 둔다 — 예시 여부는 status 로부터 같은 식으로 계산한다.
     지시 403 (가): 조회 실패(오류)는 예시 진행 화면을 그리지 않는 오류 화면이
     되므로 «전환 중»을 켜지 않는다 — 오류 화면에는 전환이 진행 중이라는
     뜻이 없다. 예시 본문은 실제 자료 없이 남아 있는 경우에만 켠다. */
  useEffect(() => {
    const example = !(status && statusBadge(status.status)) && !error;
    if (!example) return;
    // 지시 388 화면 19: 상태 줄 왼쪽 글도 목업 19 문구로 (목업 SCREEN-19 :105)
    // — shell-state 통로의 선택 값. 화면을 떠나면(clear) 같이 되돌아간다.
    setShellTransitioning(SCREEN19_MOCK_TRANSITION_STATUS);
    return () => { clearShellTransitioning(); };
  }, [status, error]);

  /** 지시 35 R1 — 되돌리기 1단계: 미리보기 요청 (확인 토큰 없는 호출 → 422 미리보기). */
  async function handleRestorePreview() {
    if (!migrationId || restoring) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      await migration.restoreLogical({ migrationId });
      // 422가 아니라 성공하면(드물게 토큰 없이 수락) 그대로 이동.
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 422 && err.problem.confirmToken) {
        const preview = (err.problem.preview ?? undefined) as RestorePreview | undefined;
        setRestorePreview(preview ?? { migrationId });
        setRestoreConfirmToken(err.problem.confirmToken);
      } else if (err instanceof ApiError && err.problem.status === 401) {
        router.replace('/login');
      } else {
        setRestoreError('복원 미리보기에 실패했습니다.');
      }
    } finally {
      setRestoring(false);
    }
  }

  /** 지시 35 R1 — 되돌리기 2단계: 확인 시 토큰 포함 재요청 → 새 마이그레이션 화면으로. */
  async function handleRestoreConfirm() {
    if (!migrationId || !restoreConfirmToken || restoring) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      const res = await migration.restoreLogical({
        migrationId,
        confirmToken: restoreConfirmToken,
      });
      router.push(`/migration/${encodeURIComponent(res.migrationId)}`);
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) {
        router.replace('/login');
      } else {
        setRestoreError('복원에 실패했습니다.');
      }
      setRestoring(false);
    }
  }

  if (!migrationId) {
    return (
      <Stack gap={4} padding={4}>
        <ScreenHeader
          title="마이그레이션 실행 + 상태"
          subtitle="표시할 마이그레이션이 없습니다"
        />
        <Text color="secondary">
          표시할 마이그레이션이 없습니다. 통합 모드 설정에서 전환을 시작하면 이 화면에서 진행 상태를 볼 수 있습니다.
        </Text>
        <Stack direction="horizontal" gap={2}>
          <Button label="통합 모드 설정으로" clickAction={() => router.push('/integration')} />
        </Stack>
      </Stack>
    );
  }

  if (loading && !status) {
    return (
      <Stack gap={4} padding={4}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  /* 지시 403 (가): 상태 조회 실패 시 예시 진행 화면을 그리지 않는다 —
     «마이그레이션을 찾을 수 없습니다»(404) 또는 서버 오류 문구와
     «통합 모드 설정으로» 단추(/integration)만 있는 오류 화면이다.
     되돌리기 단추는 이 화면에 없다 (지시 403 (가) — 실제 대상이 없는데
     되돌리릴 수 있다고 보이면 안 된다). */
  if (error && !status) {
    return (
      <Stack gap={4} style={{ padding: '8px 16px 16px' }}>
        <ScreenHeader
          title="마이그레이션 실행 + 상태"
          subtitle="논리적 → 물리적 통합 전환 (R-MIG-1) · 스냅샷 생성 → 병합 → 검증"
        />
        <Text color="accent" role="alert" style={{ fontSize: '13px' }}>
          {error}
        </Text>
        {failCount >= 3 && (
          <Text color="secondary" size="xsm">
            상태 조회에 실패했습니다. 잠시 후 다시 시도하거나 «다시 시도»를 눌러 재조회합니다.
          </Text>
        )}
        <Stack direction="horizontal" gap={2}>
          {failCount >= 3 && (
            <Button
              label="다시 시도"
              isDisabled={retrying}
              style={{ width: '116px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px' }}
              clickAction={() => retry()}
            />
          )}
          <Button
            label="통합 모드 설정으로"
            style={{ width: '160px', height: '34px', background: '#2563eb', border: 'none', borderRadius: '6px', color: '#ffffff', fontSize: '13px' }}
            clickAction={() => router.push('/integration')}
          />
        </Stack>
      </Stack>
    );
  }

  const badge = status ? statusBadge(status.status) : null;
  const isRunning = status?.status === 'running' || status?.status === 'pending';
  const isFailed = status?.status === 'failed';
  const isCompleted = status?.status === 'completed';

  /* 지시 403 (가): 조회 실패는 위 오류 화면(«통합 모드 설정으로» 단추)으로
     반환된다 — 본문은 실제 자료(status)가 있을 때만 그려진다. 지시 336의
     「조회 실패해도 목업 예시 화면 전체」는 지시 403이 대신한다. 지시 378의
     「예시일 때 오류 문구를 단추 줄 아래」도 오류 화면의 문구·단추 배치가
     대신한다. */
  const steps: Array<{ label: string; desc: string; state: 'done' | 'running' | 'todo' }> = status
    ? status.steps.map((s) => ({
        label: (status.direction === 'physical_to_logical' ? RESTORE_STEP_LABELS[s.name] : undefined) ?? STEP_LABELS[s.name] ?? s.name,
        desc: s.state === 'done' ? '완료' : s.state === 'running' ? '진행 중' : '대기',
        state: (s.state === 'done' || s.state === 'running' ? s.state : 'todo') as 'done' | 'running' | 'todo',
      }))
    : [];
  const progressLines: string[] = status
    ? [
        ...(status.targetBucket ? [`대상 스토어: ${status.targetBucket}`] : []),
        ...(status.sourceBuckets.length > 0
          ? [`병합 대상: ${status.sourceBuckets.map((id) => bucketNames[id] ?? id).join(' + ')} → gid 보존, 관계 재바인딩`]
          : []),
        ...(isCompleted ? ['아카이브: 원본 버킷은 읽기 전용 보존 (R-INT-3)'] : []),
      ]
    : [];

  return (
    /* 지시 348 화면 19 항목 6: 카드 사이 24px, 본문 여백은 공통 틀과 같은 8px 시작. */
    <Stack style={{ gap: '24px', padding: '8px 16px 16px' }}>
      {/* 지시 336 항목 6: 제목·부제를 공용 ScreenHeader 로 (버킷 상세 등 다른 화면과 동일 틀).
          지시 348 화면 19 항목 6: 오류 글은 제목 줄 오른쪽(right)으로 옮긴다.
          지시 378 화면 19: 예시 본문(목업)일 때의 오류 문구는 여기 두지 않는다 —
          취소·되돌리기 단추 줄 아래로 옮긴다 (아래). 실제 자료일 때만 배지. */}
      <ScreenHeader
        title="마이그레이션 실행 + 상태"
        subtitle={status?.direction === 'physical_to_logical' ? '물리적 → 논리적 통합 복원 (R-MIG-1) · 스냅샷 확인 → 복원 → 확정' : '논리적 → 물리적 통합 전환 (R-MIG-1) · 스냅샷 생성 → 병합 → 검증'}
        right={status && badge ? <Badge label={badge.label} variant={badge.variant} /> : undefined}
      />

      {/* 지시 336 항목 2: 단계 표시 — 목업대로 가로 한 줄, 원(번호) + 이름이 원 오른쪽
          (온보딩 단계 표시 구조 본). 잇는 선은 왼쪽 원의 상태 색. 지시 35 R2: 전체
          진행률 = 완료 단계 수 / 전체 단계 수 — 실제 단계일 때만 바를 그린다.
          지시 348 화면 19 항목 1: 카드 모양을 목업대로(흰 바탕, 988×88, 원 고르게). */}
      <Stack
        style={{
          width: '988px',
          minHeight: '88px',
          marginTop: '8px',
          boxSizing: 'border-box',
          background: '#ffffff',
          border: '1px solid #d1d5db',
          borderRadius: '10px',
          padding: '0 48px',
          justifyContent: 'center',
          gap: '8px',
        }}
      >
        {status && badge && (
          <Text weight="semibold">단계 진행</Text>
        )}
        {status && badge && status.steps.length > 0 && (
          <ProgressBar
            label="전체 진행률"
            value={status.steps.filter((s) => s.state === 'done').length}
            max={status.steps.length}
            hasValueLabel
          />
        )}
        {status && badge && status.steps.length === 0 && (
          <Text color="secondary" size="xsm">단계 정보가 없습니다.</Text>
        )}
        <div data-testid="step-track" style={{ display: 'flex', alignItems: 'center' }}>
          {steps.map((step, i) => {
            const circle = stepCircleStyle(step.state);
            const lineState = steps[i + 1]?.state;
            const lineColor =
              lineState === 'done' ? '#10b981' : lineState === 'running' ? '#2563eb' : '#d1d5db';
            return (
              <div key={`${step.label}-${i}`} style={{ display: 'flex', alignItems: 'center' }}>
                {/* 지시 348 화면 19 항목 1: 선은 원 뒤(오른쪽)로 — 목업도 앞 단계 색. */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: status && badge ? '1 1 0' : `0 0 ${[140, 160, 180, 120][i] ?? 140}px` }}>
                  <span
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '50%',
                      background: circle.background,
                      border: circle.border,
                      color: circle.color,
                      fontSize: '13px',
                      fontWeight: 600,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxSizing: 'border-box',
                      flex: '0 0 32px',
                    }}
                  >
                    {i + 1}
                  </span>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <Text style={{ color: step.state === 'running' ? '#1d4ed8' : step.state === 'todo' ? '#9ca3af' : '#111827', fontSize: '13px', fontWeight: step.state === 'running' ? 700 : 600 }}>{step.label}</Text>
                    {/* 지시 336 항목 1: 목업 예시 단계(오류·빈 상태)의 설명은 목 자료다.
                        실제 단계의 설명(«완료/진행 중/대기»)은 목 자료가 아니다. */}
                    <Text data-mock={status && badge ? undefined : 'true'} style={{ color: step.state === 'todo' ? '#9ca3af' : '#6b7280', fontSize: '11px' }}>{step.desc}</Text>
                  </span>
                </div>
                {i < steps.length - 1 && (
                  <div style={{ width: '80px', height: '2px', background: lineColor, flex: '0 0 80px', marginRight: '20px' }} />
                )}
              </div>
            );
          })}
        </div>
      </Stack>

      {/* 진행 상세 — 지시 336 항목 3: 단계 카드와 같은 틀(카드 제목은 «병합 진행 상태»).
          지시 348 화면 19 항목 2: 목업대로 흰 바탕 988×150, 제목 14px, 설명 12px. */}
      <Stack
        style={{
          width: '988px',
          minHeight: '150px',
          boxSizing: 'border-box',
          background: '#ffffff',
          border: '1px solid #d1d5db',
          borderRadius: '10px',
          padding: '16px 24px 10px',
          gap: '0px',
        }}
      >
        {/* 지시 374 화면 19: 제목 아래 여백 12px, 막대 줄 아래 15px, 카드 아래
            여백 10px — 막대·설명 3줄을 목업 위치로 내리고 카드 아랫변을 410 에
            묶는다 (설명 3줄 +13→-7, 카드 아래 요소 +5 이내). */}
        <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 600, marginBottom: '12px' }}>병합 진행 상태</Text>
        {/* 지시 318 (다): 목업 «병합 진행 상태» 진행바와 «92%» (SCREEN-19 :74-76) —
            병합 내부 진행률은 주는 API 가 없어 목업 모양·값 그대로 목 자료.
            «전체 진행률» 바(단계 수 계산, 위 «단계 진행» 카드)와는 별개.
            지시 369 화면 19 항목 1: 막대 폭 940px(목업 x 276~1216), 채움 862px
            (끝 x 1138), «92%»는 막대 오른쪽 끝에 겹쳐 씀. */}
        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center', marginBottom: '15px', position: 'relative' }}>
          <div data-mock="true" style={{ width: '940px', height: '10px', borderRadius: '5px', background: '#e5e7eb' }}>
            <div style={{ width: '862px', height: '10px', borderRadius: '5px', background: '#2563eb' }} />
          </div>
          {/* 지시 403 (라): «92%» 등 고정 숫자는 실제 값 우선·없으면 예시 표시 —
              병합 내부 진행률은 주는 API 가 없어 예시 표시를 붙인다. */}
          <span style={{ position: 'absolute', right: 0, top: '50%', transform: 'translateY(-50%)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <Text data-mock="true" style={{ color: '#1d4ed8', fontSize: '12px', fontWeight: 700 }}>{SCREEN19_MOCK_PROGRESS_LABEL}</Text>
            <MockNote />
          </span>
        </Stack>
        {/* 지시 154: 서버가 주는데 화면이 안 쓰던 세 칸 — 값이 없으면 줄을 그리지 않는다.
            지시 336 항목 1: 실제 줄이 하나도 없으면(오류·빈 상태) 목업 예시 3줄을 그린다. */}
        {status && badge ? (
          <>
            {status.direction && (
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>
                방향: {directionLabel(status.direction)}
              </Text>
            )}
            {status.snapshotId && (
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>스냅숏: {status.snapshotId}</Text>
            )}
            {status.requestedAt && (
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>
                요청: {formatDateTime(status.requestedAt)}
              </Text>
            )}
            {progressLines.map((line, i) => (
              <Text key={i} style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>{line}</Text>
            ))}
          </>
        ) : (
          progressLines.map((line, i) => (
            <Text key={i} data-mock="true" style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>{line}</Text>
          ))
        )}
      </Stack>

      {/* 경고 — 전환 중 검색 상태 (목업 그대로) — 지시 336 항목 4: 목업 노랑 틀색 그대로.
          지시 348 화면 19 항목 3: 조회 실패·빈 상태(목업 예시 갈래)에서도 그린다. */}
      {(isRunning || !(status && badge)) && (
        <Stack
          data-mock={status && badge ? undefined : 'true'}
          style={{
            width: '988px',
            minHeight: '72px',
            boxSizing: 'border-box',
            background: '#fffbeb',
            border: '1px solid #fde68a',
            borderRadius: '10px',
            padding: '14px 24px',
            gap: '6px',
          }}
        >
          <Text style={{ color: '#b45309', fontSize: '13px', fontWeight: 700 }}>전환 중 검색 상태 (R-INT-4)</Text>
          <Text style={{ color: '#92400e', fontSize: '12px' }}>
            병합 완료 전까지 검색 파사드는 두 모드 결과를 병합하지 않습니다. 검색 화면에 &quot;전환 중&quot; 배너가 표시되며 일부 질의는 부분 결과만 반환할 수 있습니다.
          </Text>
        </Stack>
      )}

      {/* 실패 사유 */}
      {isFailed && status?.errorDetail && (
        <Stack
          gap={1}
          style={{
            width: '988px',
            border: '1px solid var(--color-danger)',
            borderRadius: 'var(--radius-lg)',
            padding: 'var(--spacing-3)',
          }}
        >
          <Text weight="semibold" size="xsm">실패 사유</Text>
          <Text color="accent" size="xsm">{status.errorDetail}</Text>
        </Stack>
      )}

      {/* 완료 안내 */}
      {isCompleted && (
        <Text color="secondary" size="xsm">
          마이그레이션이 완료되었습니다. 통합 모드가 전환되었습니다.
        </Text>
      )}

      {/* 지시 318 (다): 목업 «병합 완료 후 구조» 섹션 (SCREEN-19 :85-95) — 완료 후
          구조를 주는 API 가 없어 목업 글자·모양 그대로 목 자료로 그린다. 목록 행이
          아닌 «본문 아래 추가 구조»라 평시 항상 그림 (버튼 행 위 — 목업 순서).
          지시 348 화면 19 항목 4: 카드 484×120, 여백 20px 24px. */}
      <Stack style={{ gap: '12px', marginTop: '8px' }}>
        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}><Text data-mock="true" style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>{SCREEN19_MOCK_AFTER_STRUCTURE.title}</Text><MockNote /></Stack>
        <Stack direction="horizontal" gap={5}>
          {/* 지시 369 화면 19 항목 2: 카드 패딩 «16px 24px»·간격 4px (이름 591,
              설명 614 예상), 알약 위 8px (알약 645 예상). 두 카드 같은 값. */}
          <Stack style={{ width: '484px', minHeight: '120px', boxSizing: 'border-box', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '16px 24px', gap: '4px' }}>
            <Text data-mock="true" style={{ color: '#111827', fontSize: '13px', fontWeight: 600 }}>{SCREEN19_MOCK_AFTER_STRUCTURE.activeCard.name}</Text>
            <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px' }}>{SCREEN19_MOCK_AFTER_STRUCTURE.activeCard.note}</Text>
            <Text data-mock="true" style={{ display: 'inline-block', width: '86px', height: '20px', borderRadius: '10px', background: '#ecfdf5', color: '#047857', fontSize: '10px', textAlign: 'center', lineHeight: '20px', marginTop: '8px' }}>{SCREEN19_MOCK_AFTER_STRUCTURE.activeCard.pill}</Text>
          </Stack>
          <Stack style={{ width: '484px', minHeight: '120px', boxSizing: 'border-box', background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '16px 24px', gap: '4px' }}>
            <Text data-mock="true" style={{ color: '#6b7280', fontSize: '13px', fontWeight: 600 }}>{SCREEN19_MOCK_AFTER_STRUCTURE.archiveCard.name}</Text>
            <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '12px' }}>{SCREEN19_MOCK_AFTER_STRUCTURE.archiveCard.note}</Text>
            <Text data-mock="true" style={{ display: 'inline-block', width: '86px', height: '20px', borderRadius: '10px', background: '#f3f4f6', color: '#6b7280', fontSize: '10px', textAlign: 'center', lineHeight: '20px', marginTop: '8px' }}>{SCREEN19_MOCK_AFTER_STRUCTURE.archiveCard.pill}</Text>
          </Stack>
        </Stack>
      </Stack>

      {/* 지시 336 항목 7: 하단 단추 행 — 목업대로 본문 아래 오른쪽 정렬, 흰 배경 테두리 단추.
          지시 348 화면 19 항목 5: 폭 988, 취소 100×34 · 되돌리기 116×34.
          지시 403 (나): «취소» → «설정으로 돌아가기» — 동작(/settings 이동)은
          그대로이고 이름이 실제 동작과 일치한다. */}
      <Stack direction="horizontal" hAlign="end" style={{ width: '988px', gap: '12px' }}>
        <Button
          label="설정으로 돌아가기"
          style={{ width: '140px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px' }}
          clickAction={() => router.push('/settings')}
        />
        {/* 지시 35 R1: 되돌리기 — 2단계 복원 흐름 (미리보기 → 확인 → 실행 → 새 화면).
            완료된 물리 통합에서만 활성 (서버가 state 확인 — 미완료면 409). */}
        <Button
          label={restoring ? '복원 준비 중…' : '되돌리기'}
          isDisabled={restoring || isRunning || status?.direction === 'physical_to_logical'}
          style={{ width: '116px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px' }}
          clickAction={() => void handleRestorePreview()}
        />
      </Stack>

      {/* 지시 378 화면 19 → 지시 403 (가): 조회 실패 시 예시 본문 대신 오류
          화면(«통합 모드 설정으로» 단추)으로 반환하므로 이 자리의 오류 문구
          분기는 더 그리지 않는다 — 실제 자료와 오류가 섞이지 않게 했다. */}

      {/* 지시 35 R1: 되돌리기 확인 패널 — 미리보기 안내 + 확인/취소.
          지시 348 화면 19 항목 6: 폭 988 (본문 카드와 같은 폭). */}
      {restorePreview && restoreConfirmToken && (
        <Stack
          gap={2}
          style={{
            width: '988px',
            border: '1px solid var(--color-warning)',
            borderRadius: 'var(--radius-lg)',
            padding: 'var(--spacing-3)',
          }}
        >
          <Text weight="semibold" size="xsm">논리로 되돌리기 — 확인</Text>
          <Text color="secondary" size="xsm">
            스냅샷을 복원하여 논리적 모드로 되돌립니다. 되돌린 뒤 새 마이그레이션 화면에서
            복원 진행 상태를 볼 수 있습니다.
          </Text>
          {/* 서버 미리보기 notice — '병합 이후 추가된 노드' 안내 (지시 35 R1). */}
          {restorePreview.notice && (
            <Text color="secondary" size="xsm">{restorePreview.notice}</Text>
          )}
          {restorePreview.snapshotId && (
            <Text color="secondary" size="xsm">
              복원 스냅샷: {restorePreview.snapshotId}
            </Text>
          )}
          {restoreError && (
            <Text color="accent" size="xsm" role="alert">
              {restoreError}
            </Text>
          )}
          <Stack direction="horizontal" gap={2} hAlign="end">
            <Button
              label="취소"
              isDisabled={restoring}
              clickAction={() => {
                setRestorePreview(null);
                setRestoreConfirmToken(null);
                setRestoreError(null);
              }}
            />
            <Button
              label={restoring ? '복원 중…' : '복원 실행'}
              isDisabled={restoring}
              clickAction={() => void handleRestoreConfirm()}
            />
          </Stack>
        </Stack>
      )}
      {/* 미리보기 실패 등 확인 패널 밖 오류. */}
      {!restorePreview && restoreError && (
        <Text color="accent" role="alert">
          {restoreError}
        </Text>
      )}
    </Stack>
  );
}
