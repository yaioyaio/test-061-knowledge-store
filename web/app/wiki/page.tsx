'use client';

/**
 * 위키 뷰 화면 (화면 09) — 위키 페이지 목록 + 본문 조회.
 * 규격: 목업 SCREEN-09-WIKI-VIEW, API 명세 §4.4.
 * 위키 페이지는 그래프 커뮤니티에서 생성되는 파생물 (R-VIS-3).
 * 지시 39 H7: 목업의 '위키 전체 재생성' 자리에 다시 생성 버튼을 단다.
 */

import { useEffect, useRef, useState } from 'react';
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
import {
  SCREEN09_MOCK_TREE_GROUPS,
  SCREEN09_MOCK_GENERATED_NOTE,
  SCREEN09_MOCK_BREADCRUMB,
  SCREEN09_MOCK_CONFIDENCE,
  SCREEN09_MOCK_RELATED,
  SCREEN09_MOCK_DECISIONS,
  SCREEN09_MOCK_SOURCE,
  SCREEN09_MOCK_OPEN_NOTE,
  SCREEN09_MOCK_VIEW_GRAPH,
} from '@/src/lib/mock/screen-09';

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
  // 지시 296 (나): 커뮤니티 수 — 목록 응답의 communityId (지시 292) 기준 실제 값.
  const communityCount = new Set(items.map((item) => item.communityId).filter((id): id is string => Boolean(id))).size;

  function handleExport() {
    if (!selected) return;
    const url = URL.createObjectURL(new Blob([selected.bodyMarkdown], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `${selected.slug}.md`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }
  const router = useRouter();

  const autoOpenedRef = useRef(false);
  useEffect(() => {
    wiki
      .listPages()
      .then((res) => { setItems(res.items); if (!autoOpenedRef.current && res.items.length > 0) { autoOpenedRef.current = true; void openPage(res.items[0].slug); } })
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
                {filterPages(items, query).map((item) => (<Button key={item.id} label={item.title} aria-current={selected?.slug === item.slug ? 'true' : 'false'} isDisabled={selected?.slug === item.slug} style={{ height: '26px', padding: '0 12px', borderRadius: '6px', background: selected?.slug === item.slug ? '#eff6ff' : '#ffffff', color: selected?.slug === item.slug ? '#1d4ed8' : '#374151', fontSize: '12px', fontWeight: selected?.slug === item.slug ? 600 : 400, justifyContent: 'flex-start', textAlign: 'left', width: '100%' }} clickAction={() => openPage(item.slug)} />))}
              </Stack>
            )}
            {/* 지시 296 (다): 목업 예시 트리 — 실제 페이지 목록이 화면에 없을 때만
                (규칙 6, 지시 294 화면 27과 같은 꼴). 첫 그룹 첫 행이 목업의 선택 행. */}
            {items.length === 0 && (
              <div data-mock="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--spacing-2)' }}>
                {SCREEN09_MOCK_TREE_GROUPS.map((group) => (
                  <div key={group.heading} style={{ display: 'flex', flexDirection: 'column', gap: '2px', ...(group.divider ? { borderTop: '1px solid #e5e7eb', paddingTop: 'var(--spacing-2)' } : {}) }}>
                    <span style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>{group.heading}</span>
                    {group.pages.map((page, i) => {
                      const isSelected = group.heading === SCREEN09_MOCK_TREE_GROUPS[0].heading && i === 0;
                      return (
                        <span key={page} data-mock="true" style={{ color: isSelected ? '#1d4ed8' : '#374151', fontSize: '11px', fontWeight: isSelected ? 600 : 400, paddingLeft: '12px', paddingRight: '4px', paddingTop: '3px', paddingBottom: '3px', ...(isSelected ? { background: '#eff6ff', borderRadius: '6px' } : {}) }}>{page}</span>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
            {/* 지시 296 (나): 목업 «페이지 12 · 커뮤니티 4개» — 페이지 수는 기존 글,
                커뮤니티 수는 목록 응답의 communityId (지시 292) 로 세는 실제 값. */}
            <div style={{ display: 'flex', gap: '4px', alignItems: 'baseline' }}>
              <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{query.trim() ? `페이지 ${filterPages(items, query).length} / ${items.length}` : `페이지 ${items.length}`}</Text>
              <Text style={{ color: '#9ca3af', fontSize: '11px' }}>· 커뮤니티 {communityCount}개</Text>
            </div>
            {/* 지시 296 (다): 목업 «생성: 그래프 → 위키 변환» — 고정 안내 문구, 평시. */}
            <span data-mock="true" style={{ color: '#9ca3af', fontSize: '10px' }}>{SCREEN09_MOCK_GENERATED_NOTE}</span>
          </Stack>
        </Card>
        <Card padding={5} style={{ flex: '1 1 auto', minWidth: 0, background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px' }}>
          {bodyLoading ? (<Text color="secondary">본문 불러오는 중…</Text>) : !selected ? (<Text style={{ color: '#9ca3af', fontSize: '13px' }}>왼쪽에서 페이지를 고르세요.</Text>) : (
            <Stack gap={2}>
              {/* 지시 296 (다): 목업 브레드크럼 — 실제 그룹 값이 없어 목업 그대로. */}
              <span data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN09_MOCK_BREADCRUMB}</span>
              <Text style={{ color: '#111827', fontSize: '20px', fontWeight: 700 }}>{selected.title}</Text>
              <Stack direction="horizontal" gap={2} style={{ flexWrap: 'wrap' }}>
                {/* 지시 296 (다): 목업 신뢰도 알약 — 위키 페이지에 신뢰도 태그 값이
                    없어 목업 그대로 (86×20 rx10 · #ecfdf5/#047857). */}
                <span
                  data-mock="true"
                  style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: '86px', height: '20px', borderRadius: '10px', background: SCREEN09_MOCK_CONFIDENCE.fill, color: SCREEN09_MOCK_CONFIDENCE.color, fontSize: '10px' }}
                >
                  {SCREEN09_MOCK_CONFIDENCE.label}
                </span>
                <Badge label={selected.slug} style={{ background: '#f3f4f6', color: '#6b7280', fontSize: '11px', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} />
                <Text style={{ color: '#6b7280', fontSize: '11px', whiteSpace: 'nowrap' }}>위키 생성: 그래프 변환 · 편집은 원본 노트에서</Text>
              </Stack>
              <Stack style={{ borderTop: '1px solid #e5e7eb' }} />
              <Text style={{ whiteSpace: 'pre-wrap', fontFamily: 'var(--font-mono, monospace)', fontSize: '13px', lineHeight: '1.7', color: '#374151' }}>{selected.bodyMarkdown}</Text>
              <Text style={{ color: '#9ca3af', fontSize: '11px' }}>갱신: {formatDateTime(selected.updatedAt)}</Text>
              {/* 지시 296 (다): 목업 «관련 개념»·«이 페이지를 만든 결정» — 서버 본문
                  빌더에 없는 블록, 실제 값도 없어 목업 그대로 (본문 아래 추가 구조). */}
              <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700, marginTop: 'var(--spacing-2)' }} data-mock="true">{SCREEN09_MOCK_RELATED.title}</Text>
              {SCREEN09_MOCK_RELATED.links.map((link) => (
                <span key={link} data-mock="true" style={{ color: '#2563eb', fontSize: '13px' }}>{link}</span>
              ))}
              <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700, marginTop: 'var(--spacing-2)' }} data-mock="true">{SCREEN09_MOCK_DECISIONS.title}</Text>
              {SCREEN09_MOCK_DECISIONS.links.map((link) => (
                <span key={link} data-mock="true" style={{ color: '#2563eb', fontSize: '13px' }}>{link}</span>
              ))}
              <Stack style={{ borderTop: '1px solid #e5e7eb', marginTop: 'var(--spacing-2)' }} />
              {/* 지시 296 (다): 목업 «이 페이지의 그래프 근거 (출처)» 박스. */}
              <div
                data-mock="true"
                style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '8px', padding: 'var(--spacing-3)', display: 'flex', flexDirection: 'column', gap: 'var(--spacing-1)' }}
              >
                <span style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>{SCREEN09_MOCK_SOURCE.title}</span>
                {SCREEN09_MOCK_SOURCE.lines.map((line) => (
                  <span key={line} style={{ color: '#374151', fontSize: '11px', fontFamily: 'monospace' }}>{line}</span>
                ))}
                <span style={{ color: '#9ca3af', fontSize: '10px' }}>{SCREEN09_MOCK_SOURCE.note}</span>
              </div>
              {/* 지시 296 (다): 목업 단추 2개 — 값·동작 없어 눌러도 아무 일도 하지
                  않는 목 자료 단추 (지시 296 지목). 같은 가로 줄, 목업 순서. */}
              <Stack direction="horizontal" gap={2}>
                <button
                  type="button"
                  data-mock="true"
                  style={{ width: '130px', height: '30px', borderRadius: '6px', background: '#2563eb', border: 'none', color: '#ffffff', fontSize: '12px', cursor: 'pointer' }}
                >
                  {SCREEN09_MOCK_OPEN_NOTE}
                </button>
                <button
                  type="button"
                  data-mock="true"
                  style={{ width: '130px', height: '30px', borderRadius: '6px', background: '#ffffff', border: '1px solid #d1d5db', color: '#374151', fontSize: '12px', cursor: 'pointer' }}
                >
                  {SCREEN09_MOCK_VIEW_GRAPH}
                </button>
              </Stack>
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
