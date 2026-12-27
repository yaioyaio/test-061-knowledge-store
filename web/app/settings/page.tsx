'use client';

/**
 * 설정 화면 (화면 15) — 전체 설정 조회 + 주요 항목 편집.
 * 규격: 목업 SCREEN-15-SETTINGS, API 명세 §4.10 GET/PUT /settings.
 * 편집 가능: 알림 보관 기간, 세션 만료, 모호 노드 제외, LLM 엔드포인트.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Button,
  Heading,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@astryxdesign/core';
import { settings, Settings, ApiError } from '@/src/lib/api';

export default function SettingsPage() {
  const [cfg, setCfg] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    settings
      .get()
      .then(setCfg)
      .catch((err) => {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError('설정을 불러오지 못했습니다.');
        }
      })
      .finally(() => setLoading(false));
  }, [router]);

  async function handleSave() {
    if (!cfg) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await settings.update({
        notifications: { retentionDays: cfg.notifications.retentionDays },
        search: { excludeAmbiguous: cfg.search.excludeAmbiguous },
        session: { timeoutMinutes: cfg.session.timeoutMinutes },
        llmBackend: cfg.llmBackend,
      });
      setSaved(true);
    } catch {
      setError('저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  if (!cfg) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="accent" role="alert">
          {error ?? '설정을 불러오지 못했습니다.'}
        </Text>
      </Stack>
    );
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)', maxWidth: '36rem' }}>
      <Heading level={1}>설정</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}
      {saved && <Text color="secondary">저장했습니다.</Text>}

      {/* 읽기 전용 정보 */}
      <Stack gap={2}>
        <Text weight="semibold">통합 모드</Text>
        <Text color="secondary">{cfg.integrationMode}</Text>
      </Stack>

      {/* 편집 가능 항목 */}
      <Stack gap={3}>
        <Text weight="semibold">알림 보관 기간 (일)</Text>
        <TextInput
          label="보관 기간"
          value={String(cfg.notifications.retentionDays)}
          onChange={(value) => {
            const n = parseInt(value, 10);
            if (!Number.isNaN(n)) {
              setCfg({
                ...cfg,
                notifications: { retentionDays: n },
              });
            }
          }}
        />
      </Stack>

      <Stack gap={3}>
        <Text weight="semibold">세션 만료 (분)</Text>
        <TextInput
          label="만료 시간"
          value={String(cfg.session.timeoutMinutes)}
          onChange={(value) => {
            const n = parseInt(value, 10);
            if (!Number.isNaN(n)) {
              setCfg({
                ...cfg,
                session: { timeoutMinutes: n },
              });
            }
          }}
        />
      </Stack>

      <Stack gap={3}>
        <Text weight="semibold">LLM 엔드포인트</Text>
        <TextInput
          label="엔드포인트"
          value={cfg.llmBackend.endpoint}
          onChange={(value) =>
            setCfg({
              ...cfg,
              llmBackend: { ...cfg.llmBackend, endpoint: value },
            })
          }
        />
        <Text color="secondary" size="xsm">
          프로바이더: {cfg.llmBackend.provider}
        </Text>
      </Stack>

      <Switch
        label="모호(AMBIGUOUS) 노드 검색 제외"
        value={cfg.search.excludeAmbiguous}
        onChange={(checked) =>
          setCfg({
            ...cfg,
            search: { excludeAmbiguous: checked },
          })
        }
      />

      <Button
        label={saving ? '저장 중…' : '저장'}
        isDisabled={saving}
        clickAction={handleSave}
      />
    </Stack>
  );
}