'use client';

/**
 * 위키 뷰 화면 (화면 09) — 위키 페이지 목록 + 본문 조회.
 * 규격: 목업 SCREEN-09-WIKI-VIEW, API 명세 §4.4.
 * 위키 페이지는 그래프 커뮤니티에서 생성되는 파생물 (R-VIS-3).
 * 지시 39 H7: 목업의 '위키 전체 재생성' 자리에 다시 생성 버튼을 단다.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text } from '@astryxdesign/core';
import {
  wiki,
  WikiPageListItem,
  WikiPageDetail,
  ApiError,
} from '@/src/lib/api';
import { formatDateTime } from '@/src/lib/datetime';
import { userMessage } from '@/src/lib/user-message';

export default function WikiPage() {
  const [items, setItems] = useState<WikiPageListItem[]>([]);
  const [selected, setSelected] = useState<WikiPageDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [bodyLoading, setBodyLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 다시 생성 상태 (지시 39 H7) — 서버가 준 수만 표시한다.
  const [generating, setGenerating] = useState(false);
  const [generatedCount, setGeneratedCount] = useState<number | null>(null);
  const router = useRouter();

  useEffect(() => {
    wiki
      .listPages()
      .then((res) => setItems(res.items))
      .catch((err) => {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '위키 페이지 목록을 불러오지 못했습니다.'));
        }
      })
      .finally(() => setLoading(false));
  }, [router]);

  async function openPage(slug: string) {
    setBodyLoading(true);
    setError(null);
    try {
      const page = await wiki.getPage(slug);
      setSelected(page);
    } catch (err) {
      setError(userMessage(err, '위키 본문을 불러오지 못했습니다.'));
    } finally {
      setBodyLoading(false);
    }
  }

  /** 위키 다시 생성 (지시 39 H7). 버킷을 지정하지 않으면 활성 버킷 전체다. */
  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    setGeneratedCount(null);
    try {
      const res = await wiki.generate();
      setGeneratedCount(res.generated);
      // 생성 뒤 목록을 다시 읽는다 (새 페이지가 생겼을 수 있다).
      const list = await wiki.listPages();
      setItems(list.items);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.problem.detail ?? err.problem.title ?? '위키 생성에 실패했습니다.');
      } else {
        setError(userMessage(err, '위키 생성에 실패했습니다.'));
      }
    } finally {
      setGenerating(false);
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
      <Heading level={1}>위키</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 위키 전체 재생성 (지시 39 H7) — 목업 09의 자리. 파생물이라 확인 없이도
          되돌릴 수 있지만, 그래프를 훑는 작업이라 버튼을 눌러야 실행된다. */}
      <Stack direction="horizontal" gap={2}>
        <Button
          label={generating ? '생성 중…' : '위키 전체 재생성'}
          isDisabled={generating}
          clickAction={handleGenerate}
        />
      </Stack>
      {generatedCount != null && (
        <Text color="secondary" size="xsm">
          생성 {generatedCount}건
        </Text>
      )}

      {items.length === 0 ? (
        <Text color="secondary">
          위키 페이지가 없습니다. 그래프 커뮤니티에서 생성됩니다.
        </Text>
      ) : (
        <Stack direction="horizontal" gap={2}>
          {items.map((item) => (
            <Button
              key={item.id}
              label={item.title}
              isDisabled={selected?.slug === item.slug}
              clickAction={() => openPage(item.slug)}
            />
          ))}
        </Stack>
      )}

      {bodyLoading && <Text color="secondary">본문 불러오는 중…</Text>}

      {selected && (
        <Stack gap={2}>
          <Stack direction="horizontal" gap={2} hAlign="end">
            <Heading level={2}>{selected.title}</Heading>
            <Badge label={selected.slug} />
          </Stack>
          <Text
            style={{
              whiteSpace: 'pre-wrap',
              fontFamily: 'var(--font-mono, monospace)',
            }}
          >
            {selected.bodyMarkdown}
          </Text>
          <Text color="secondary" size="xsm">
            갱신: {formatDateTime(selected.updatedAt)}
          </Text>
        </Stack>
      )}
    </Stack>
  );
}