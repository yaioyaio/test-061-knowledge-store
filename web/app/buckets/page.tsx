'use client';

/**
 * 버킷 관리 화면 (화면 12) — 버킷 목록 + 생성 + 수정 + 아카이브/복원.
 * 규격: 목업 SCREEN-12-BUCKET-MANAGE, API 명세 §4.2.
 * 삭제 정책 (Q1): 아카이브로 이동, 완전 삭제는 별도 절차.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Badge,
  Button,
  Heading,
  Stack,
  Text,
  TextInput,
} from '@astryxdesign/core';
import { buckets, backups, BucketItem, ArchiveItem, ApiError } from '@/src/lib/api';

export default function BucketManagePage() {
  const [items, setItems] = useState<BucketItem[]>([]);
  const [archives, setArchives] = useState<ArchiveItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    load();
  }, []);

  async function load() {
    try {
      const [bucketRes, archiveRes] = await Promise.all([
        buckets.list(),
        backups.archives(),
      ]);
      setItems(bucketRes.items);
      setArchives(archiveRes.items);
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) {
        router.replace('/login');
      } else {
        setError('버킷 목록을 불러오지 못했습니다.');
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate() {
    if (!newName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      await buckets.create(newName.trim());
      setNewName('');
      await load();
    } catch {
      setError('버킷 생성에 실패했습니다.');
    } finally {
      setCreating(false);
    }
  }

  async function handleArchive(id: string) {
    try {
      await buckets.archive(id);
      await load();
    } catch {
      setError('아카이브에 실패했습니다.');
    }
  }

  async function handleRestore(id: string) {
    try {
      await buckets.restore(id);
      await load();
    } catch (err) {
      // 지시 25: 501이면 "아직 지원하지 않는 기능입니다", 그 외는 기존 메시지
      if (err instanceof ApiError && err.problem.status === 501) {
        setError('아직 지원하지 않는 기능입니다.');
      } else {
        setError('복원에 실패했습니다.');
      }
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
      <Heading level={1}>버킷 관리</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 새 버킷 */}
      <Stack gap={2} style={{ maxWidth: '24rem' }}>
        <Text weight="semibold">새 버킷</Text>
        <Stack direction="horizontal" gap={2}>
          <TextInput
            label="버킷 이름"
            value={newName}
            onChange={setNewName}
            placeholder="예: 리서치"
          />
          <Button
            label={creating ? '생성 중…' : '생성'}
            isDisabled={creating || newName.trim().length === 0}
            clickAction={handleCreate}
          />
        </Stack>
      </Stack>

      {/* 버킷 목록 */}
      {items.length === 0 ? (
        <Text color="secondary">활성 버킷이 없습니다.</Text>
      ) : (
        <Stack gap={3}>
          {items.map((item) => (
            <Stack key={item.id} gap={2}>
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Text weight="medium">{item.name}</Text>
                <Badge label={item.ingestMode} />
                <Badge label={`순서 ${item.sortOrder}`} />
              </Stack>
              <Text color="secondary" size="xsm">
                {item.id}
              </Text>
              <Button
                label="아카이브"
                clickAction={() => handleArchive(item.id)}
              />
            </Stack>
          ))}
        </Stack>
      )}

      {/* 아카이브된 버킷 */}
      {archives.length > 0 && (
        <Stack gap={3}>
          <Heading level={2}>아카이브된 버킷</Heading>
          {archives.map((item) => (
            <Stack key={item.bucketId} gap={2}>
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Text weight="medium">{item.name}</Text>
                <Badge label="아카이브" />
              </Stack>
              <Text color="secondary" size="xsm">
                {item.bucketId} · {item.archivedAt}
              </Text>
              <Button
                label="복원"
                clickAction={() => handleRestore(item.bucketId)}
              />
            </Stack>
          ))}
        </Stack>
      )}

      {/* 안내 */}
      <Stack gap={2}>
        <Text color="secondary" size="xsm">
          삭제는 아카이브로 이동합니다. 마크다운 원본은 자동 삭제되지 않습니다 (Q1).
        </Text>
      </Stack>
    </Stack>
  );
}