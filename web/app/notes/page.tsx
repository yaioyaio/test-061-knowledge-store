'use client';

/**
 * 노트 편집기 화면 (화면 04) — 노트 목록 + 마크다운 편집 + 저장/재색인.
 * 규격: 목업 SCREEN-04-NOTE-EDITOR, API 명세 §4.11.
 * 원본 원칙(P1): 노트는 마크다운 원본, 그래프는 파생물. 재색인은 인제스트 잡 생성.
 */

import { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Heading,
  Stack,
  Text,
  TextInput,
} from '@astryxdesign/core';
import {
  notes,
  buckets,
  BucketItem,
  NoteListItem,
  NoteDetail,
} from '@/src/lib/api';
import { asText } from '@/src/lib/text';

export default function NotesPage() {
  const [bucketList, setBucketList] = useState<BucketItem[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<string>('');
  const [items, setItems] = useState<NoteListItem[]>([]);
  const [selected, setSelected] = useState<NoteDetail | null>(null);
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    buckets
      .list()
      .then((res) => {
        setBucketList(res.items);
        if (res.items.length > 0) {
          setSelectedBucket(res.items[0].id);
        }
      })
      .catch(() => setError('버킷 목록을 불러오지 못했습니다.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!selectedBucket) return;
    notes
      .list(undefined, selectedBucket)
      .then((res) => setItems(res.items))
      .catch(() => setError('노트 목록을 불러오지 못했습니다.'));
  }, [selectedBucket]);

  async function openNote(id: string) {
    setError(null);
    try {
      const note = await notes.get(id);
      setSelected(note);
      // 지시 49 P2: 서버가 본문을 생략하면 빈 본문으로 둔다 (그대로 두면 저장에 undefined가 간다).
      setBody(asText(note.body));
      setDirty(false);
    } catch {
      setError('노트를 열지 못했습니다.');
    }
  }

  async function handleSave() {
    if (!selected) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await notes.save(selected.id, body);
      setDirty(false);
      setNotice('저장했습니다.');
    } catch {
      setError('저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  async function handleReindex() {
    if (!selected) return;
    setReindexing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await notes.reindex(selected.id);
      setNotice(`재색인 잡 생성: ${res.jobId.slice(0, 16)}…`);
    } catch {
      setError('재색인에 실패했습니다.');
    } finally {
      setReindexing(false);
    }
  }

  async function handleCreate() {
    if (!newTitle.trim() || !selectedBucket) return;
    setError(null);
    setNotice(null);
    try {
      await notes.create(selectedBucket, newTitle.trim());
      setNewTitle('');
      const res = await notes.list(undefined, selectedBucket);
      setItems(res.items);
      setNotice('노트를 생성했습니다.');
    } catch {
      setError('노트 생성에 실패했습니다.');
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
      <Heading level={1}>노트</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}
      {notice && (
        <Text color="primary" role="status">
          {notice}
        </Text>
      )}

      {/* 버킷 선택 */}
      {bucketList.length > 0 && (
        <Stack gap={2}>
          <Text weight="semibold">버킷</Text>
          <Stack direction="horizontal" gap={2}>
            {bucketList.map((bucket) => (
              <Button
                key={bucket.id}
                label={bucket.name}
                isDisabled={selectedBucket === bucket.id}
                clickAction={() => setSelectedBucket(bucket.id)}
              />
            ))}
          </Stack>
        </Stack>
      )}

      {/* 새 노트 */}
      <Stack gap={2} style={{ maxWidth: '28rem' }}>
        <Text weight="semibold">새 노트</Text>
        <Stack direction="horizontal" gap={2}>
          <TextInput
            label="노트 제목"
            value={newTitle}
            onChange={setNewTitle}
            placeholder="예: 아키텍처 결정록"
          />
          <Button
            label="생성"
            isDisabled={newTitle.trim().length === 0 || !selectedBucket}
            clickAction={handleCreate}
          />
        </Stack>
      </Stack>

      {/* 노트 목록 */}
      {items.length === 0 ? (
        <Text color="secondary">이 버킷에 노트가 없습니다.</Text>
      ) : (
        <Stack gap={2}>
          {items.map((item) => (
            <Stack key={item.id} gap={1}>
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Button
                  label={item.title}
                  isDisabled={selected?.id === item.id}
                  clickAction={() => openNote(item.id)}
                />
                <Badge label={`${item.sizeBytes}B`} />
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}

      {/* 편집기 */}
      {selected && (
        <Stack gap={2}>
          <Stack direction="horizontal" gap={2} hAlign="end">
            <Heading level={2}>{selected.title}</Heading>
            <Badge label={dirty ? '저장 안 됨' : '저장됨'} />
          </Stack>
          <TextInput
            label="본문 (마크다운)"
            value={body}
            onChange={(v) => {
              setBody(v);
              setDirty(true);
            }}
          />
          <Stack direction="horizontal" gap={2}>
            <Button
              label={saving ? '저장 중…' : '저장'}
              isDisabled={!dirty || saving}
              clickAction={handleSave}
            />
            <Button
              label={reindexing ? '재색인 중…' : '재색인'}
              isDisabled={reindexing}
              clickAction={handleReindex}
            />
          </Stack>
          <Text color="secondary" size="xsm">
            마크다운이 원본 · 그래프는 파생물 (P1). 재색인은 인제스트 잡을 생성합니다.
          </Text>
        </Stack>
      )}
    </Stack>
  );
}