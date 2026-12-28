'use client';

/**
 * 통합 모드 설정 화면 (화면 18) — 통합 모드 선택 + 버킷 예외 + 물리적 통합 2단계.
 * 규격: 목업 SCREEN-18-INTEGRATION-SETTINGS, API 명세 §4.1 PUT /workspace/integration-mode.
 * 지시 32 D-22: 물리적 통합은 확인 토큰 2단계 — 첫 요청 422에서 미리보기·토큰을 받고,
 * 확인하면 토큰을 넣어 다시 보낸다. 토큰은 컴포넌트 상태에만 두고 URL·저장소에 남기지 않는다.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text } from '@astryxdesign/core';
import { RadioIndicator } from '@astryxdesign/core/Indicator';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { SelectableCard } from '@astryxdesign/core/SelectableCard';
import { SelectableCardGroup } from '@astryxdesign/core/SelectableCardGroup';
import {
  integrationMode,
  buckets,
  ApiError,
  BucketItem,
  PhysicalPreview,
} from '@/src/lib/api';

/** 확인 대화 상태 — 물리적 통합 2단계용. */
interface ConfirmState {
  preview: PhysicalPreview;
  token: string;
}

export default function IntegrationSettingsPage() {
  const [mode, setMode] = useState<string | null>(null);
  const [bucketItems, setBucketItems] = useState<BucketItem[]>([]);
  const [selected, setSelected] = useState<string | null>('logical');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const router = useRouter();

  useEffect(() => {
    async function load() {
      try {
        const [modeRes, bucketRes] = await Promise.all([
          integrationMode.get(),
          buckets.list(),
        ]);
        setMode(modeRes.mode);
        setSelected(modeRes.mode === 'physical' ? 'physical' : 'logical');
        setBucketItems(bucketRes.items);
      } catch (err) {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError('통합 모드 정보를 불러오지 못했습니다.');
        }
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [router]);

  /** 저장 — 논리 통합이면 바로 PUT, 물리 통합이면 1차(토큰 없음) → 422 미리보기. */
  async function handleSave() {
    setSaving(true);
    setError(null);
    setConfirm(null);

    // 물리적 통합: 예외가 아닌 활성 버킷 전체를 소스로 병합.
    const sourceBuckets = bucketItems
      .filter((b) => !b.integrationException)
      .map((b) => b.id);

    if (selected === 'logical' || selected === null) {
      try {
        await integrationMode.update({ mode: 'logical' });
        setMode('logical');
      } catch {
        setError('통합 모드 변경에 실패했습니다.');
      } finally {
        setSaving(false);
      }
      return;
    }

    // 물리적 통합 — 1차: 토큰 없이 보내 422 미리보기를 받는다 (실행 안 됨).
    if (sourceBuckets.length < 2) {
      setError('물리적 통합은 예외가 아닌 버킷이 2개 이상 필요합니다.');
      setSaving(false);
      return;
    }
    try {
      await integrationMode.update({
        mode: 'physical',
        targetBuckets: sourceBuckets,
      });
      // 토큰 없이는 서버가 422를 돌려준다 — 202가 오면 진행 (방어).
      router.push('/migration');
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 422) {
        const problem = err.problem as ApiError['problem'] & {
          confirmToken?: string;
          preview?: PhysicalPreview;
        };
        if (problem.confirmToken && problem.preview) {
          setConfirm({ preview: problem.preview, token: problem.confirmToken });
        } else {
          setError('물리적 통합 미리보기를 받지 못했습니다.');
        }
      } else {
        setError('물리적 통합 준비에 실패했습니다.');
      }
    } finally {
      setSaving(false);
    }
  }

  /** 확인 — 2차 요청 (토큰 포함). 성공하면 화면 19로 이동. */
  async function handleConfirm() {
    if (!confirm) return;
    setSaving(true);
    setError(null);
    try {
      const res = await integrationMode.update({
        mode: 'physical',
        targetBuckets: confirm.preview.sources.map((s) => s.bucketId),
        confirmToken: confirm.token,
      });
      // 202 — 마이그레이션 ID로 화면 19 이동.
      router.push(`/migration/${res.migrationId ?? res.jobId}`);
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 422) {
        setError('확인 토큰이 유효하지 않습니다. 미리보드를 다시 확인하세요.');
      } else {
        setError('물리적 통합 시작에 실패했습니다.');
      }
      setConfirm(null);
    } finally {
      setSaving(false);
    }
  }

  /** 취소 — 토큰을 버린다 (컴포넌트 상태에서 제거, URL·저장소 미노출). */
  function handleCancel() {
    setConfirm(null);
  }

  /** 버킷 예외 토글 — PATCH /buckets/{id} 본문에 integrationException. */
  async function handleToggleException(bucket: BucketItem, checked: boolean) {
    try {
      const updated = await buckets.setIntegrationException(bucket.id, checked);
      setBucketItems((prev) =>
        prev.map((b) => (b.id === updated.id ? updated : b)),
      );
    } catch {
      setError('버킷 예외 변경에 실패했습니다.');
    }
  }

  if (loading) {
    return (
      <Stack gap={4} padding={4}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  return (
    <Stack gap={4} padding={4}>
      <Heading level={1}>통합 모드 설정</Heading>
      <Text color="secondary" size="xsm">
        통합 모드는 사용자 선택 (R-INT-1/2) · 기본값 논리적 통합 · 변경은 워크스페이스 단위
      </Text>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 옵션 카드 2개 — 목업의 라디오 선택 카드 */}
      <SelectableCardGroup
        label="통합 모드 선택"
        value={selected}
        onChange={(v) => setSelected(v)}
        orientation="horizontal"
        isDisabled={saving}
      >
        <SelectableCard
          value="logical"
          label="논리적 통합"
          renderIndicator={(props) => <RadioIndicator {...props} />}
        >
          <Stack gap={1}>
            <Stack direction="horizontal" gap={2}>
              <Text weight="semibold">논리적 통합</Text>
              <Badge label="기본값 · 권장" variant="blue" />
            </Stack>
            <Text color="secondary" size="xsm">· 버킷별 스토어 유지 (프로젝트당 1개)</Text>
            <Text color="secondary" size="xsm">· 검색 시 파사드 fan-out 후 결과 병합</Text>
            <Text color="secondary" size="xsm">· 데이터 중복 없음 · 원본 버킷 불변</Text>
            <Text color="secondary" size="xsm">· 모드 전환 비용 낮음 (설정 변경)</Text>
            {mode === 'logical' && (
              <Text weight="medium" size="xsm">현재 사용 중</Text>
            )}
          </Stack>
        </SelectableCard>
        <SelectableCard
          value="physical"
          label="물리적 통합"
          renderIndicator={(props) => <RadioIndicator {...props} />}
        >
          <Stack gap={1}>
            <Stack direction="horizontal" gap={2}>
              <Text weight="semibold">물리적 통합</Text>
              <Badge label="명시적 선택 시에만" variant="yellow" />
            </Stack>
            <Text color="secondary" size="xsm">· 선택된 버킷들을 대상 스토어로 병합</Text>
            <Text color="secondary" size="xsm">· 단일 스토어 직접 쿼리 (가장 빠름)</Text>
            <Text color="secondary" size="xsm">· 대상 스토장에 복사본 생성 · 스냅샷 필요</Text>
            <Text color="secondary" size="xsm">· 마이그레이션기 실행 필요 (R-MIG-1)</Text>
            {mode === 'physical' && (
              <Badge label="현재 사용 중" variant="warning" />
            )}
            <Text weight="medium" size="xsm">
              전환 시 원본 버킷은 읽기 전용 아카이브 보존 (R-INT-3)
            </Text>
          </Stack>
        </SelectableCard>
      </SelectableCardGroup>

      {/* 버킷 예외 설정 — 목업 체크박스 목록 */}
      <Stack gap={2}>
        <Text weight="semibold">버킷 예외 — 항상 별도 스토어 유지</Text>
        {bucketItems.map((b) => (
          <CheckboxInput
            key={b.id}
            label={b.name}
            value={b.integrationException}
            isDisabled={saving}
            onChange={(checked) => void handleToggleException(b, checked)}
          />
        ))}
        <Text color="secondary" size="xsm">
          예외 체크 버킷은 물리적 통합 시에도 독립 스토어로 남습니다 (R-INT-1)
        </Text>
      </Stack>

      {/* 안내 박스 */}
      <Stack
        gap={1}
        style={{
          border: '1px solid var(--color-accent-muted)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--spacing-3)',
        }}
      >
        <Text weight="semibold" size="xsm">물리적 통합으로 전환하면?</Text>
        <Text color="secondary" size="xsm">
          대상 버킷의 노드/엣지가 대상 스토어로 복사되고(gid 보존), 원본 스토어는 읽기 전용 아카이브로 보존됩니다. 되돌리려면 아카이브 복원이 필요합니다.
        </Text>
      </Stack>

      {/* 논리로 되돌리기 — 물리적 통합이 완료된 경우에만 활성화 (목업에 없으나 지시 34 요구) */}
      {mode === 'physical' && (
        <Stack gap={2}>
          <Text weight="semibold" size="xsm">논리로 되돌리기</Text>
          <Text color="secondary" size="xsm">
            물리적 통합을 취소하고 원본 버킷을 복원합니다. 병합 이후 추가된 노드는 대상 버킷 아카이브에만 남습니다.
          </Text>
          <Button
            label="논리로 되돌리기"
            isDisabled
            clickAction={() => router.push('/migration')}
          />
        </Stack>
      )}

      {/* 확인 대화 — 미리보기 + 경고 (물리적 통합 2단계) */}
      {confirm && (
        <Stack
          gap={3}
          style={{
            border: '2px solid var(--color-warning)',
            borderRadius: 'var(--radius-lg)',
            padding: 'var(--spacing-3)',
          }}
        >
          <Text weight="semibold">물리적 통합 확인</Text>
          <Badge
            label="원본 버킷은 읽기 전용 아카이브로 보존됩니다. 되돌리려면 아카이브 복원이 필요합니다."
            variant="warning"
          />
          <Stack gap={1}>
            <Text weight="semibold" size="xsm">미리보기 — 원본 버킷별 노드·간선 수</Text>
            {confirm.preview.sources.map((s) => (
              <Stack key={s.bucketId} direction="horizontal" gap={2}>
                <Text size="xsm">{s.nodeName}</Text>
                <Badge label={`노드 ${s.nodeCount}`} />
                {s.edgeCount !== undefined && <Badge label={`간선 ${s.edgeCount}`} />}
              </Stack>
            ))}
            {confirm.preview.targetName && (
              <Text size="xsm">대상: {confirm.preview.targetName}</Text>
            )}
          </Stack>
          <Stack direction="horizontal" gap={2}>
            <Button label="취소" isDisabled={saving} clickAction={handleCancel} />
            <Button
              label={saving ? '전환 중…' : '확인'}
              isDisabled={saving}
              clickAction={handleConfirm}
            />
          </Stack>
        </Stack>
      )}

      {/* 취소 / 저장 */}
      <Stack direction="horizontal" gap={2} hAlign="end">
        <Button label="취소" isDisabled={saving} clickAction={() => router.push('/settings')} />
        <Button
          label={saving ? '저장 중…' : '저장'}
          isDisabled={saving}
          clickAction={handleSave}
        />
      </Stack>
    </Stack>
  );
}
