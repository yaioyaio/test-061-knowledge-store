'use client';

/**
 * 위키 뷰 화면 (화면 09) — 위키 페이지 목록 + 본문 조회.
 * 규격: 목업 SCREEN-09-WIKI-VIEW, API 명세 §4.4.
 * 위키 페이지는 그래프 커뮤니티에서 생성되는 파생물 (R-VIS-3).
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

export default function WikiPage() {
  const [items, setItems] = useState<WikiPageListItem[]>([]);
  const [selected, setSelected] = useState<WikiPageDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [bodyLoading, setBodyLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    wiki
      .listPages()
      .then((res) => setItems(res.items))
      .catch((err) => {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError('위키 페이지 목록을 불러오지 못했습니다.');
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
    } catch {
      setError('위키 본문을 불러오지 못했습니다.');
    } finally {
      setBodyLoading(false);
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
            갱신: {new Date(selected.updatedAt).toLocaleString('ko-KR')}
          </Text>
        </Stack>
      )}
    </Stack>
  );
}