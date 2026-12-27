'use client';

/**
 * 태그 화면 (화면 11) — 태그 정의 목록 + 생성 + 삭제.
 * 규격: 목업 SCREEN-11-TAG-MANAGE, API 명세 §4.9.
 * R-TAG-3: 태그 정의는 버킷 아카이브와 무관하게 보존.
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
import { tags, TagItem, ApiError } from '@/src/lib/api';

export default function TagsPage() {
  const [items, setItems] = useState<TagItem[]>([]);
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
      const res = await tags.list();
      setItems(res.items);
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) {
        router.replace('/login');
      } else {
        setError('태그 목록을 불러오지 못했습니다.');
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
      await tags.create(newName.trim());
      setNewName('');
      await load();
    } catch {
      setError('태그 생성에 실패했습니다.');
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await tags.remove(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch {
      setError('태그 삭제에 실패했습니다.');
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
      <Heading level={1}>태그</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 새 태그 */}
      <Stack gap={2} style={{ maxWidth: '24rem' }}>
        <Text weight="semibold">새 태그</Text>
        <Stack direction="horizontal" gap={2}>
          <TextInput
            label="태그 이름"
            value={newName}
            onChange={setNewName}
            placeholder="예:.archived"
          />
          <Button
            label={creating ? '생성 중…' : '생성'}
            isDisabled={creating || newName.trim().length === 0}
            clickAction={handleCreate}
          />
        </Stack>
      </Stack>

      {/* 태그 목록 */}
      {items.length === 0 ? (
        <Text color="secondary">정의된 태그가 없습니다.</Text>
      ) : (
        <Stack gap={3}>
          {items.map((item) => (
            <Stack key={item.id} gap={2}>
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Text weight="medium">{item.name}</Text>
                <Badge label={`사용 ${item.usageCount}건`} />
              </Stack>
              {item.description && (
                <Text color="secondary" size="xsm">
                  {item.description}
                </Text>
              )}
              <Button
                label="삭제"
                clickAction={() => handleDelete(item.id)}
              />
            </Stack>
          ))}
        </Stack>
      )}

      <Text color="secondary" size="xsm">
        태그 정의는 버킷 아카이브와 무관하게 보존됩니다 (R-TAG-3). 삭제 시 노드 부여는 해제됩니다.
      </Text>
    </Stack>
  );
}