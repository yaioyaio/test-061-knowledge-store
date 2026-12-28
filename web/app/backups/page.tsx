'use client';

/**
 * 백업 화면 (화면 14) — 백업 목록 + 생성 + 복원 + 삭제.
 * 규격: 목업 SCREEN-14-BACKUP-RESTORE, API 명세 §4.10 GET/POST /backups.
 * 그래프는 파생물이므로 기본 제외, 선택 옵션으로 포함.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text } from '@astryxdesign/core';
import { backups, BackupItem, ApiError } from '@/src/lib/api';

export default function BackupsPage() {
  const [items, setItems] = useState<BackupItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    load();
  }, []);

  async function load() {
    try {
      const res = await backups.list();
      setItems(res.items);
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) {
        router.replace('/login');
      } else {
        setError('백업 목록을 불러오지 못했습니다.');
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate() {
    setCreating(true);
    setError(null);
    try {
      await backups.create(false);
      await load();
    } catch {
      setError('백업 생성에 실패했습니다.');
    } finally {
      setCreating(false);
    }
  }

  async function handleRestore(id: string) {
    try {
      await backups.restore(id);
      setError(null);
    } catch (err) {
      // 지시 25: 501이면 "아직 지원하지 않는 기능입니다", 그 외는 기존 메시지
      if (err instanceof ApiError && err.problem.status === 501) {
        setError('아직 지원하지 않는 기능입니다.');
      } else {
        setError('복원에 실패했습니다.');
      }
    }
  }

  async function handleDelete(id: string) {
    try {
      await backups.remove(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch {
      setError('삭제에 실패했습니다.');
    }
  }

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Heading level={1}>백업 / 복원</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      <Button
        label={creating ? '생성 중…' : '백업 생성'}
        isDisabled={creating}
        clickAction={handleCreate}
      />

      {items.length === 0 ? (
        <Text color="secondary">백업이 없습니다.</Text>
      ) : (
        <Stack gap={3}>
          {items.map((item) => (
            <Stack key={item.id} gap={2}>
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Badge label={item.kind} />
                {item.includesGraph && <Badge label="그래프 포함" />}
                <Badge label={item.state} />
              </Stack>
              <Text color="secondary" size="xsm">
                {item.path} · {new Date(item.createdAt).toLocaleString('ko-KR')}
              </Text>
              <Stack direction="horizontal" gap={2}>
                <Button
                  label="복원"
                  clickAction={() => handleRestore(item.id)}
                />
                <Button
                  label="삭제"
                  clickAction={() => handleDelete(item.id)}
                />
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}
    </Stack>
  );
}