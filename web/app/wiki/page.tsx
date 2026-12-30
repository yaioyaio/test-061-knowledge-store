'use client';

/**
 * 위키 뷰 화면 (화면 09) — 위키 페이지 목록 + 본문 조회.
 * 규격: 목업 SCREEN-09-WIKI-VIEW, API 명세 §4.4.
 * 위키 페이지는 그래프 커뮤니티에서 생성되는 파생물 (R-VIS-3).
 * 지시 39 H7: 목업의 '위키 전체 재생성' 자리에 다시 생성 버튼을 단다.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Stack, Text, TextInput } from '@astryxdesign/core';
import { extractToc, filterPages } from '@/src/lib/wiki-toc';
import { Card } from '@astryxdesign/core/Card';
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
  const [query, setQuery] = useState('');

  function handleExport() {
    if (!selected) return;
    const url = URL.createObjectURL(new Blob([selected.bodyMarkdown], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `${selected.slug}.md`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }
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
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      <Stack direction="horizontal" gap={5} style={{ alignItems: 'flex-start' }}>
        <Card data-testid="wiki-page-list" width={240} padding={5} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px', flex: '0 0 240px', width: '240px' }}>
          <Stack gap={2}>
            <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>위키 페이지</Text>
            <TextInput label="페이지 검색" isLabelHidden placeholder="페이지 검색…" value={query} onChange={(v) => setQuery(v)} controlStyle={{ height: '28px', fontSize: '12px' }} />
            {items.length === 0 ? (<Text style={{ color: '#9ca3af', fontSize: '12px' }}>위키 페이지가 없습니다. 그래프 커뮤니티에서 생성됩니다.</Text>) : filterPages(items, query).length === 0 ? (<Text style={{ color: '#9ca3af', fontSize: '12px' }}>일치하는 페이지가 없습니다</Text>) : (
              <Stack gap={1}>
                {filterPages(items, query).map((item) => (<Button key={item.id} label={item.title} aria-current={selected?.slug === item.slug ? 'true' : 'false'} isDisabled={selected?.slug === item.slug} style={{ height: '26px', padding: '0 12px', borderRadius: '6px', background: selected?.slug === item.slug ? '#eff6ff' : '#ffffff', color: selected?.slug === item.slug ? '#1d4ed8' : '#374151', fontSize: '12px', fontWeight: selected?.slug === item.slug ? 600 : 400 }} clickAction={() => openPage(item.slug)} />))}
              </Stack>
            )}
            <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{query.trim() ? `페이지 ${filterPages(items, query).length} / ${items.length}` : `페이지 ${items.length}`}</Text>
          </Stack>
        </Card>
        <Card padding={5} style={{ flex: '1 1 auto', minWidth: 0, background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px' }}>
          {bodyLoading ? (<Text color="secondary">본문 불러오는 중…</Text>) : !selected ? (<Text style={{ color: '#9ca3af', fontSize: '13px' }}>왼쪽에서 페이지를 고르세요.</Text>) : (
            <Stack gap={2}>
              <Text style={{ color: '#111827', fontSize: '20px', fontWeight: 700 }}>{selected.title}</Text>
              <Stack direction="horizontal" gap={2}>
                <Badge label={selected.slug} style={{ background: '#f3f4f6', color: '#6b7280', fontSize: '11px' }} />
                <Text style={{ color: '#6b7280', fontSize: '11px' }}>위키 생성: 그래프 변환 · 편집은 원본 노트에서</Text>
              </Stack>
              <Stack style={{ borderTop: '1px solid #e5e7eb' }} />
              <Text style={{ whiteSpace: 'pre-wrap', fontFamily: 'var(--font-mono, monospace)', fontSize: '13px', lineHeight: '1.7', color: '#374151' }}>{selected.bodyMarkdown}</Text>
              <Text style={{ color: '#9ca3af', fontSize: '11px' }}>갱신: {formatDateTime(selected.updatedAt)}</Text>
            </Stack>
          )}
        </Card>
        <Stack gap={5} style={{ width: '240px', flex: '0 0 240px' }}>
          <Card padding={5} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px' }}>
            <Stack gap={2}>
              <Text style={{ color: '#111827', fontSize: '13px', fontWeight: 700 }}>목차</Text>
              {!selected ? <Text style={{ color: '#9ca3af', fontSize: '11px' }}>페이지를 고르면 목차가 나옵니다</Text> : extractToc(selected.bodyMarkdown).length === 0 ? <Text style={{ color: '#9ca3af', fontSize: '11px' }}>제목이 없습니다</Text> : (<ul aria-label="목차" style={{ listStyle: 'none', margin: 0, padding: 0 }}>{extractToc(selected.bodyMarkdown).map((h) => (<li key={h.text} style={{ paddingLeft: `${(h.level - 1) * 12}px` }}><Text style={{ color: '#374151', fontSize: '12px' }}>· {h.text}</Text></li>))}</ul>)}
            </Stack>
          </Card>
          <Card padding={5} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px' }}>
            <Stack gap={2}>
              <Text style={{ color: '#374151', fontSize: '12px', fontWeight: 600 }}>위키 작업</Text>
              <Button label={generating ? '생성 중…' : '위키 전체 재생성'} isDisabled={generating} style={{ height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={handleGenerate} />
              <Button label="마크다운 내보내기" isDisabled={!selected} style={{ height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={handleExport} />
              {generatedCount != null && (<Text color="secondary" size="xsm">생성 {generatedCount}건</Text>)}
            </Stack>
          </Card>
          <Card padding={5} style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '20px' }}>
            <Stack gap={1}>
              <Text style={{ color: '#92400e', fontSize: '12px', fontWeight: 700 }}>위키 정책</Text>
              <Text style={{ color: '#92400e', fontSize: '11px' }}>· 위키는 그래프의 파생물 — 직접 편집하지 않음</Text>
              <Text style={{ color: '#92400e', fontSize: '11px' }}>· 내용 수정은 원본 노트에서 (P1 원칙)</Text>
              <Text style={{ color: '#92400e', fontSize: '11px' }}>· 그래프 갱신 시 자동 재생성</Text>
              <Text style={{ color: '#92400e', fontSize: '11px' }}>· LLM Wiki: 커뮤니티별 페이지 + 개념 페이지</Text>
              <Text style={{ color: '#92400e', fontSize: '11px' }}>· 위키 링크는 gid 참조 — 재배치에도 생존</Text>
            </Stack>
          </Card>
        </Stack>
      </Stack>
    </Stack>
  );
}
