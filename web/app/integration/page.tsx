'use client';

/**
 * 통합 모드 설정 화면 (화면 18) — 통합 모드 선택 + 버킷 예외 + 물리적 통합 2단계.
 * 규격: 목업 SCREEN-18-INTEGRATION-SETTINGS, API 명세 §4.1 PUT /workspace/integration-mode.
 * 지시 32 D-22: 물리적 통합은 확인 토큰 2단계 — 첫 요청 422에서 미리보기·토큰을 받고,
 * 확인하면 토큰을 넣어 다시 보낸다. 토큰은 컴포넌트 상태에만 두고 URL·저장소에 남기지 않는다.
 * 지시 170: 목업 배치 — 제목 줄은 공용 ScreenHeader, 모드 카드 둘(각 484·최소 220·간격 20),
 * 버킷 예외는 카드 하나 안에 세로 넘김, 안내 상자와 버튼 줄은 목업 색·크기.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Stack, Text } from '@astryxdesign/core';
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
import { userMessage } from '@/src/lib/user-message';
import { ScreenHeader } from '@/src/components/bucket-screen';
import { SCREEN18_MOCK_EXCEPTION_ROWS, SCREEN18_MOCK_SEARCH_NOTE } from '@/src/lib/mock/screen-18';

/** 확인 대화 상태 — 물리적 통합 2단계용. */
interface ConfirmState {
  preview: PhysicalPreview;
  token: string;
}

/** 모드 카드 (지시 170): 폭 484 · 최소 높이 220 · 흰 바탕 · 반지름 10 · 안쪽 여백 24.
 * 고른 카드 테두리 2px #2563eb, 고르지 않은 카드 1px #d1d5db.
 * 지시 171: 컴포넌트의 고른 상태 링(inset 2px, 테마 악센트 #1b1b1b=검정)은
 * --_card-ring 을 투명 값으로 덮어 없앤다 — 파란 테두리 한 겹만 남는다.
 * 포커스 링(focus-visible)은 별개 속성·변수라 이 값의 영향받지 않는다. */
function modeCardStyle(isPicked: boolean) {
  return {
    width: '484px',
    minHeight: '220px',
    background: '#ffffff',
    border: isPicked ? '2px solid #2563eb' : '1px solid #d1d5db',
    borderRadius: '10px',
    padding: '24px',
    '--_card-ring': '0 0 transparent',
  } as React.CSSProperties;
}

/** 모드 카드 라디오 (지시 171): 지름 18. 고른 상태 테두리·점 #2563eb,
 * 고르지 않은 상태 테두리 #9ca3af. 점(안쪽 원)은 컴포넌트 기본(검정 CanvasText)
 * 대신 children 로 파란 점을 준다 — 체크 상태일 때만 렌더된다.
 * 지시 182: 컴포넌트의 고른 상태는 테두리뿐 아니라 바탕도 테마 악센트로
 * 칠한다(RadioIndicator checked — 이 테마선 #1b1b1b 검정). 목업은 «흰 바탕 +
 * 테두리 2px 파랑 + 안쪽 파란 점» 이므로 고른 때 backgroundColor 를 흰색으로,
 * 테두리를 2px 로 덮는다 (인라인이 컴포넌트 스타일을 이김 — 지시 181 의
 * 온보딩 providerRadioStyle 과 같은 방식). 고르지 않은 때는 건드리지 않는다. */
function modeRadioStyle(state: string) {
  const picked = state !== 'unchecked';
  return {
    width: '18px',
    height: '18px',
    borderColor: picked ? '#2563eb' : '#9ca3af',
    borderWidth: picked ? '2px' : undefined,
    backgroundColor: picked ? '#ffffff' : undefined,
  };
}

/** 목업 배지 (지시 170): 높이 22 · 반지름 11 · 글자 11. */
function modeBadgeStyle(bg: string, color: string) {
  return {
    background: bg,
    color,
    height: '22px',
    borderRadius: '11px',
    fontSize: '11px',
  };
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
          setError(userMessage(err, '통합 모드 정보를 불러오지 못했습니다.'));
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
      } catch (err) {
        setError(userMessage(err, '통합 모드 변경에 실패했습니다.'));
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
          setError(userMessage(err, '물리적 통합 미리보기를 받지 못했습니다.'));
        }
      } else {
        setError(userMessage(err, '물리적 통합 준비에 실패했습니다.'));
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
        setError(userMessage(err, '물리적 통합 시작에 실패했습니다.'));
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
    } catch (err) {
      setError(userMessage(err, '버킷 예외 변경에 실패했습니다.'));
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
      {/* 제목 줄 (지시 170: 공용 ScreenHeader) */}
      <ScreenHeader
        title="통합 모드 설정"
        subtitle="통합 모드는 사용자 선택 (R-INT-1/2) · 기본값 논리적 통합 · 변경은 워크스페이스 단위"
      />

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 옵션 카드 2개 (지시 170) — 가로 나란히, 간격 20.
          «통합 모드 선택» 라벨은 화면에서 감추고 라디오 묶음의 접근성 이름으로만 남긴다. */}
      <div style={{ marginTop: '9px' }}>
      <SelectableCardGroup
        label="통합 모드 선택"
        isLabelHidden
        value={selected}
        onChange={(v) => setSelected(v)}
        orientation="horizontal"
        isDisabled={saving}
        controlStyle={{ gap: '20px' }}
      >
        <SelectableCard
          value="logical"
          label="논리적 통합"
          renderIndicator={(props) => (
            <RadioIndicator
              {...props}
              style={modeRadioStyle(props.state)}
            >
              {props.state !== 'unchecked' && (
                <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#2563eb' }} />
              )}
            </RadioIndicator>
          )}
          style={modeCardStyle(selected === 'logical')}
        >
          <Stack gap={2}>
            <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
              <Text style={{ color: '#111827', fontSize: '16px', fontWeight: 700, minWidth: '134px' }}>
                논리적 통합
              </Text>
              <Badge
                label="기본값 · 권장"
                style={modeBadgeStyle('#eff6ff', '#1d4ed8')}
              />
            </Stack>
            <Stack style={{ gap: 0 }}>
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>
                · 버킷별 스토어 유지 (프로젝트당 1개)
              </Text>
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>
                · 검색 시 파사드 fan-out 후 결과 병합
              </Text>
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>
                · 데이터 중복 없음 · 원본 버킷 불변
              </Text>
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>
                · 모드 전환 비용 낮음 (설정 변경)
              </Text>
            </Stack>
            <Stack style={{ height: '1px', background: '#e5e7eb', margin: '8px 0 4px 0' }} />
            {mode === 'logical' && (
              <Stack direction="horizontal" gap={1} style={{ alignItems: 'baseline' }}>
                <Text style={{ color: '#047857', fontSize: '12px' }}>현재 사용 중</Text>
                {/* 지시 325 (다): 목업 «현재 사용 중 · 검색 42ms (스토어 3개 병렬)»
                    (:62)의 검색 각주 — 검색 시간·병렬 스토어 수를 주는 API 가 없어
                    목업 글자 그대로 목 자료로 붙인다. */}
                <Text data-mock="true" style={{ color: '#047857', fontSize: '12px' }}>{SCREEN18_MOCK_SEARCH_NOTE}</Text>
              </Stack>
            )}
          </Stack>
        </SelectableCard>
        <SelectableCard
          value="physical"
          label="물리적 통합"
          renderIndicator={(props) => (
            <RadioIndicator
              {...props}
              style={modeRadioStyle(props.state)}
            >
              {props.state !== 'unchecked' && (
                <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#2563eb' }} />
              )}
            </RadioIndicator>
          )}
          style={modeCardStyle(selected === 'physical')}
        >
          <Stack gap={2}>
            <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
              <Text style={{ color: '#111827', fontSize: '16px', fontWeight: 700, minWidth: '118px' }}>
                물리적 통합
              </Text>
              <Badge
                label="명시적 선택 시에만"
                style={{ ...modeBadgeStyle('#fffbeb', '#b45309'), minWidth: '110px', justifyContent: 'center' }}
              />
            </Stack>
            <Stack style={{ gap: 0 }}>
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>
                · 선택된 버킷들을 대상 스토어로 병합
              </Text>
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>
                · 단일 스토어 직접 쿼리 (가장 빠름)
              </Text>
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>
                · 대상 스토장에 복사본 생성 · 스냅샷 필요
              </Text>
              <Text style={{ color: '#6b7280', fontSize: '12px', lineHeight: '22px' }}>
                · 마이그레이션기 실행 필요 (R-MIG-1)
              </Text>
            </Stack>
            <Stack style={{ height: '1px', background: '#e5e7eb', margin: '8px 0 4px 0' }} />
            {mode === 'physical' && (
              <Badge label="현재 사용 중" variant="warning" />
            )}
            <Text style={{ color: '#b45309', fontSize: '12px' }}>
              전환 시 원본 버킷은 읽기 전용 아카이브 보존 (R-INT-3)
            </Text>
          </Stack>
        </SelectableCard>
      </SelectableCardGroup>
      </div>

      {/* 버킷 예외 설정 (지시 170) — 섹션 제목 아래 카드 하나, 체크 줄은 카드 안에서만 세로 넘김 */}
      <Stack style={{ gap: '14px', marginTop: '15px' }}>
        <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>
          버킷 예외 — 항상 별도 스토어 유지
        </Text>
        {/* 지시 348 화면 18 항목 1: 카드 높이 180 — 패딩 아래 24px, 안쪽 간격 27px. */}
        <Stack
          style={{
            width: '988px',
            background: '#ffffff',
            border: '1px solid #d1d5db',
            borderRadius: '10px',
            padding: '20px 24px 24px',
            gap: '27px',
          }}
        >
          <Stack
            data-testid="bucket-exception-rows"
            style={{
              maxHeight: '92px',
              overflowY: 'auto',
              gap: '16px',
            }}
          >
            {bucketItems.map((b) => (
              <CheckboxInput
                key={b.id}
                label={b.name}
                size="sm"
                value={b.integrationException}
                isDisabled={saving}
                onChange={(checked) => void handleToggleException(b, checked)}
              />
            ))}
            {/* 지시 325 (다): 빈 상태에서만 목업 «버킷 예외» 체크 행 예시 3개를
                목 자료로 그린다 (SCREEN-18 :78-84, 지시 6 — 실제 목록 행이 있는
                자리에는 섞지 않는다). 체크 상자는 목업 모양(16x16 · rx3)이고
                눌러도 아무 일도 하지 않는다. */}
            {bucketItems.length === 0 &&
              SCREEN18_MOCK_EXCEPTION_ROWS.map((row) => (
                <Stack key={row.label} direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                  <span
                    data-mock="true"
                    style={
                      row.checked
                        ? { width: '16px', height: '16px', borderRadius: '3px', background: '#2563eb', color: '#ffffff', fontSize: '11px', lineHeight: '16px', textAlign: 'center', flexShrink: 0 }
                        : { width: '16px', height: '16px', borderRadius: '3px', background: '#ffffff', border: '1px solid #9ca3af', flexShrink: 0 }
                    }
                  >
                    {row.checked ? '✓' : ''}
                  </span>
                  <Text data-mock="true" style={{ color: row.checked ? '#111827' : '#374151', fontSize: '13px' }}>{row.label}</Text>
                </Stack>
              ))}
          </Stack>
          <Text style={{ color: '#9ca3af', fontSize: '11px' }}>
            예외 체크 버킷은 물리적 통합 시에도 독립 스토어로 남습니다 (R-INT-1)
          </Text>
        </Stack>
      </Stack>

      {/* 안내 상자 (지시 170) — 글자·보이는 조건은 그대로, 모양만 목업 맞춤 */}
      <Stack
        style={{
          width: '988px',
          background: '#eff6ff',
          border: '1px solid #bfdbfe',
          borderRadius: '10px',
          padding: '10px 24px',
          gap: '4px',
          marginTop: '8px',
        }}
      >
        <Text style={{ color: '#1d4ed8', fontSize: '12px', fontWeight: 600 }}>
          물리적 통합으로 전환하면?
        </Text>
        <Text style={{ color: '#1e40af', fontSize: '11px' }}>
          대상 버킷의 노드/엣지가 대상 스토어로 복사되고(gid 보존), 원본 스토어는 읽기 전용 아카이브로 보존됩니다. 되돌리려면 아카이브 복원이 필요합니다.
        </Text>
      </Stack>

      {/* 지시 35 R1: 화면 18의 비활성 '논리로 되돌리기' 버튼 제거 —
          되돌리기는 화면 19의 2단계 복원 흐름으로 일원화 (목업에 없음). */}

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

      {/* 취소 / 저장 (지시 170) — 오른쪽 정렬, 간격 12. 동작·비활성 조건은 그대로. */}
      <Stack direction="horizontal" hAlign="end" style={{ gap: '12px', width: '988px', marginTop: '4px' }}>
        <Button
          label="취소"
          isDisabled={saving}
          clickAction={() => router.push('/settings')}
          width={72}
          style={{
            height: '34px',
            background: '#ffffff',
            border: '1px solid #d1d5db',
            borderRadius: '6px',
            color: '#374151',
            fontSize: '13px',
          }}
        />
        <Button
          label={saving ? '저장 중…' : '저장'}
          isDisabled={saving}
          clickAction={handleSave}
          width={80}
          style={{
            height: '34px',
            background: '#2563eb',
            borderRadius: '6px',
            color: '#ffffff',
            fontSize: '13px',
          }}
        />
      </Stack>
    </Stack>
  );
}