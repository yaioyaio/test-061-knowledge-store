'use client';

/**
 * 위키 뷰 화면 (화면 09) — 위키 페이지 목록 + 본문 조회.
 * 규격: 목업 SCREEN-09-WIKI-VIEW, API 명세 §4.4.
 * 위키 페이지는 그래프 커뮤니티에서 생성되는 파생물 (R-VIS-3).
 * 지시 39 H7: 목업의 '위키 전체 재생성' 자리에 다시 생성 버튼을 단다.
 */

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Stack, Text } from '@astryxdesign/core';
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
import { MockNote } from '@/src/components/mock-note';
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

/** 지시 340 항목 6: 본문 인라인 — «**…**»는 굵게, 백틱은 벗기고 고정폭 12px. */
function renderInline(line: string): React.ReactNode[] {
  return line
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
    .filter((t) => t !== '')
    .map((token, i) => {
      if (token.startsWith('**') && token.endsWith('**')) {
        return <span key={i} style={{ fontWeight: 700 }}>{token.slice(2, -2)}</span>;
      }
      if (token.startsWith('`') && token.endsWith('`')) {
        return <span key={i} style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: '12px' }}>{token.slice(1, -1)}</span>;
      }
      return <span key={i}>{token}</span>;
    });
}

/** 지시 340 항목 6: 본문 줄 단위 그리기 — 마크다운 원문 대신 목업 모양.
 *  «# » 첫 줄은 버린다(카드 제목과 겹침), «## »는 15px 700, «- »는 «· »로
 *  바꾼 13px 줄, «> »는 11px #6b7280, 나머지는 13px #374151 (줄간격 22px).
 *  글꼴은 보통 글꼴, 긴 gid 는 break-all. */
function renderBodyLines(bodyMarkdown: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let key = 0;
  for (const raw of bodyMarkdown.split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (line.startsWith('# ')) continue;
    if (line.startsWith('## ')) {
      out.push(<Text key={key++} style={{ fontSize: '15px', fontWeight: 700, color: '#111827', wordBreak: 'break-all' }}>{renderInline(line.slice(3))}</Text>);
      continue;
    }
    if (line.startsWith('- ')) {
      out.push(<Text key={key++} style={{ fontSize: '13px', color: '#374151', lineHeight: '22px', wordBreak: 'break-all' }}>{['· ', ...renderInline(line.slice(2))]}</Text>);
      continue;
    }
    if (line.startsWith('> ')) {
      out.push(<Text key={key++} style={{ fontSize: '11px', color: '#6b7280', lineHeight: '22px', wordBreak: 'break-all' }}>{renderInline(line.slice(2))}</Text>);
      continue;
    }
    if (line.trim() === '') continue;
    out.push(<Text key={key++} style={{ fontSize: '13px', color: '#374151', lineHeight: '22px', wordBreak: 'break-all' }}>{renderInline(line)}</Text>);
  }
  return out;
}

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
      // 지시 340 항목 1: 본문은 y=72 시작 — 최상위 세로 패딩 8px.
      <Stack gap={4} style={{ padding: '8px 4px' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  return (
    // 지시 340 항목 1: 세 칸(왼쪽 240 · 가운데 500 · 오른쪽 240)이 목업
    // x=240~1260 에 놓이도록 가로 여백 4px, 세로 8px.
    <Stack gap={4} style={{ padding: '8px 4px' }}>
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      <Stack direction="horizontal" gap={5} style={{ alignItems: 'flex-start' }}>
        {/* 지시 340 항목 4: 왼쪽 카드 높이 672px 고정 — 목록만 스크롤되고 아래
            두 줄(페이지 수 · 생성 안내)은 카드 바닥에 붙는다. */}
        <Card data-testid="wiki-page-list" width={240} padding={5} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px 12px', flex: '0 0 240px', width: '240px', height: '672px' }}>
          <Stack gap={2} style={{ height: '100%' }}>
            <Text style={{ color: '#111827', fontSize: '13px', fontWeight: 700 }}>위키 페이지</Text>
            {/* 지시 340 항목 2: 검색 칸 — 216×26, 바탕 #f3f4f6, 테두리 없음,
                반지름 6, 안내 글자 11px. 지시 349 화면 09 항목 2: 부품 TextInput 의
                controlStyle fontSize 가 입력 글자에 먹지 않아 직접 input 으로 바꾼다
                (화면 27 과 같은 풀이). 안내 글자 색은 브라우저 기본 회색. */}
            <input aria-label="페이지 검색" placeholder="페이지 검색…" value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: '100%', height: '26px', fontSize: '11px', background: '#f3f4f6', border: 'none', borderRadius: '6px', padding: '0 12px', color: '#374151', flex: '0 0 26px' }} />
            {items.length === 0 ? (<Text style={{ color: '#9ca3af', fontSize: '12px' }}>위키 페이지가 없습니다. 그래프 커뮤니티에서 생성됩니다.</Text>) : filterPages(items, query).length === 0 ? (<Text style={{ color: '#9ca3af', fontSize: '12px' }}>일치하는 페이지가 없습니다</Text>) : (
              // 지시 340 항목 3: 커뮤니티별 묶음 — 묶음 머리글(11px 700 #6b7280)
              // 아래 페이지 줄(들여쓰기). 라벨이 목록 응답에 없어 묶음 이름은
              // communityId 를 쓴다 (문서 «확인 못 함» — 코드 확인 결과 라벨
              // 필드 없음, 지시 292 필드만 있음). 목록만 스크롤 (항목 4).
              <Stack gap={0} style={{ flex: '1 1 auto', overflowY: 'auto', minHeight: 0 }}>
                {(() => {
                  const groups = new Map<string, WikiPageListItem[]>();
                  for (const item of filterPages(items, query)) {
                    // 지시 349 화면 09 항목 1: 커뮤니티 페이지의 communityId 는 «c»+번호,
                    // 개념 페이지는 대표 노드 gid 다 (api.ts 주석, 서버 wikihandler). gid 꼴
                    // 이면 «개념 페이지» 한 묶음으로 모은다 — 긴 식별자가 머리글을 접지 않는다.
                    const key = item.communityId && /^c\d+$/.test(item.communityId) ? item.communityId : '개념 페이지';
                    const list = groups.get(key);
                    if (list) list.push(item); else groups.set(key, [item]);
                  }
                  return [...groups.entries()].map(([communityId, pages]) => (
                    <div key={communityId} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <span style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, marginTop: '8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{/^c\d+$/.test(communityId) ? `커뮤니티 ${communityId.slice(1)}` : communityId} ({pages.length})</span>
                      {pages.map((item) => (<Button key={item.id} label={item.title} aria-current={selected?.slug === item.slug ? 'true' : 'false'} isDisabled={selected?.slug === item.slug} style={{ height: '24px', /* 지시 352 화면 09 항목 1: 페이지 줄 4px 들여쓰기 (목업 글자 x=264) — 안쪽 여백 4px, 왼쪽 여백 0, 폭 100%. */ padding: '0 4px', borderRadius: '6px', background: selected?.slug === item.slug ? '#eff6ff' : '#ffffff', color: selected?.slug === item.slug ? '#1d4ed8' : '#374151', fontSize: '11px', fontWeight: selected?.slug === item.slug ? 600 : 400, justifyContent: 'flex-start', textAlign: 'left', marginLeft: 0, width: '100%' }} clickAction={() => openPage(item.slug)} />))}
                    </div>
                  ));
                })()}
                {/* 지시 378 화면 09: 목록 끝 «보조» 묶음 — 목업 가로줄(y=540) + «보조»
                    머리글(x=260, y=564) + «고아 노드 페이지»·«검수 대기 페이지» 행
                    (x=264, y=588/612). 두 페이지 자동 생성 기능은 아직 없어 목 자료로
                    그린다 (data-mock) — 누르는 동작 없음. 목록 스크롤 영역 안이라
                    바닥 글자(페이지 N · 커뮤니티 N개)와 겹치지 않는다. */}
                <div data-mock="true" style={{ display: 'flex', flexDirection: 'column', gap: '2px', borderTop: '1px solid #e5e7eb', paddingTop: 'var(--spacing-2)', marginTop: '8px' }}>
                  {/* 지시 424: «보조» 묶음은 목 상수로만 그려지는 예시 — «예시» 표시를 붙인다. */}
                  <Stack direction="horizontal" gap={1} style={{ alignItems: 'center' }}>
                    <span style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>보조</span>
                    <MockNote />
                  </Stack>
                  <span data-mock="true" style={{ color: '#374151', fontSize: '11px', paddingLeft: '12px', paddingRight: '4px', paddingTop: '3px', paddingBottom: '3px' }}>고아 노드 페이지</span>
                  <span data-mock="true" style={{ color: '#374151', fontSize: '11px', paddingLeft: '12px', paddingRight: '4px', paddingTop: '3px', paddingBottom: '3px' }}>검수 대기 페이지</span>
                </div>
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
                커뮤니티 수는 목록 응답의 communityId (지시 292) 로 세는 실제 값.
                지시 340 항목 4: 글자 10px (목업). 지시 352 화면 09 항목 2: 두 줄을
                한 묶음으로 — 줄 간격 16px (목업 y=648/664). */}
            <div data-testid="wiki-list-footer" style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
              <div style={{ display: 'flex', gap: '4px', alignItems: 'baseline' }}>
                <Text style={{ color: '#9ca3af', fontSize: '10px', lineHeight: '16px' }}>{query.trim() ? `페이지 ${filterPages(items, query).length} / ${items.length}` : `페이지 ${items.length}`}</Text>
                <Text style={{ color: '#9ca3af', fontSize: '10px', lineHeight: '16px' }}>· 커뮤니티 {communityCount}개</Text>
              </div>
              {/* 지시 296 (다): 목업 «생성: 그래프 → 위키 변환» — 고정 안내 문구, 평시. */}
              <span data-mock="true" style={{ color: '#9ca3af', fontSize: '10px', lineHeight: '16px' }}>{SCREEN09_MOCK_GENERATED_NOTE}</span>
            </div>
          </Stack>
        </Card>
        {/* 지시 340 항목 8: 가운데 카드 — 여백 24px 28px (글자 시작 x=528),
            높이 672px. 지시 349 화면 09 항목 3: 카드가 상태 줄 밑으로 넘치지
            않도록 높이를 고정하고 안쪽만 스크롤한다 (목업 y=72~744 고정). */}
        <Card padding={5} style={{ flex: '1 1 auto', minWidth: 0, background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px 28px', height: '672px', overflowY: 'auto' }}>
          {bodyLoading ? (<Text color="secondary">본문 불러오는 중…</Text>) : !selected ? (<Text style={{ color: '#9ca3af', fontSize: '13px' }}>왼쪽에서 페이지를 고르세요.</Text>) : (
            <Stack gap={2}>
              {/* 지시 296 (다): 목업 브레드크럼 — 실제 그룹 값이 없어 목업 그대로. */}
              <span data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN09_MOCK_BREADCRUMB}</span>
              <Text style={{ color: '#111827', fontSize: '20px', fontWeight: 700 }}>{selected.title}</Text>
              {/* 지시 340 항목 5: 식별자 알약(slug Badge) 제거 — 목업에 없다.
                  한 줄(알약 + 안내 글자), 줄바꿈 없음. */}
              <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                {/* 지시 296 (다): 목업 신뢰도 알약 — 위키 페이지에 신뢰도 태그 값이
                    없어 목업 그대로 (86×20 rx10 · #ecfdf5/#047857). */}
                <span
                  data-mock="true"
                  style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: '86px', height: '20px', borderRadius: '10px', background: SCREEN09_MOCK_CONFIDENCE.fill, color: SCREEN09_MOCK_CONFIDENCE.color, fontSize: '10px' }}
                >
                  {SCREEN09_MOCK_CONFIDENCE.label}
                </span>
                <Text style={{ color: '#6b7280', fontSize: '11px', whiteSpace: 'nowrap' }}>위키 생성: 그래프 변환 · 편집은 원본 노트에서</Text>
              </Stack>
              <Stack style={{ borderTop: '1px solid #e5e7eb' }} />
              {/* 지시 340 항목 6: 본문은 마크다운 원문 대신 줄 단위 그리기. */}
              {renderBodyLines(selected.bodyMarkdown)}
              {/* 지시 340 항목 7: «갱신: …» 줄 — 목업에 없으나 실제 값(수정 시각)
                  표시라 지우지 않고 그대로 둔다 (지휘자 판단 — 보고 ⑤). */}
              <Text style={{ color: '#9ca3af', fontSize: '11px' }}>갱신: {formatDateTime(selected.updatedAt)}</Text>
              {/* 지시 296 (다): 목업 «관련 개념»·«이 페이지를 만든 결정» — 서버 본문
                  빌더에 없는 블록, 실제 값도 없어 목업 그대로 (본문 아래 추가 구조).
                  지시 349 화면 09 항목 3: 제목 위 여백 4px, 링크 줄간격 16px. */}
              {/* 지시 424: «관련 개념»·«이 페이지를 만든 결정»·«그래프 근거» 묶음은
                  목 상수로만 그려지는 예시 — 제목 줄에 «예시» 표시를 붙인다. */}
              <Stack direction="horizontal" gap={1} style={{ alignItems: 'center', marginTop: '4px' }}>
                <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }} data-mock="true">{SCREEN09_MOCK_RELATED.title}</Text>
                <MockNote />
              </Stack>
              {SCREEN09_MOCK_RELATED.links.map((link) => (
                <span key={link} data-mock="true" style={{ color: '#2563eb', fontSize: '13px', lineHeight: '16px' }}>{link}</span>
              ))}
              <Stack direction="horizontal" gap={1} style={{ alignItems: 'center', marginTop: '4px' }}>
                <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }} data-mock="true">{SCREEN09_MOCK_DECISIONS.title}</Text>
                <MockNote />
              </Stack>
              {SCREEN09_MOCK_DECISIONS.links.map((link) => (
                <span key={link} data-mock="true" style={{ color: '#2563eb', fontSize: '13px', lineHeight: '16px' }}>{link}</span>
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
              {/* 지시 424 (나): 목업 단추 2개 — 원본 노트·그래프 소스 gid 를 주는 API 가
                  없어 자리·크기·색 유지 + 비활성 + title «준비 중인 기능입니다». */}
              <Stack direction="horizontal" gap={2}>
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title="준비 중인 기능입니다"
                  data-mock="true"
                  style={{ width: '130px', height: '30px', borderRadius: '6px', background: '#2563eb', border: 'none', color: '#ffffff', fontSize: '12px', cursor: 'default' }}
                >
                  {SCREEN09_MOCK_OPEN_NOTE}
                </button>
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title="준비 중인 기능입니다"
                  data-mock="true"
                  style={{ width: '130px', height: '30px', borderRadius: '6px', background: '#ffffff', border: '1px solid #d1d5db', color: '#374151', fontSize: '12px', cursor: 'default' }}
                >
                  {SCREEN09_MOCK_VIEW_GRAPH}
                </button>
              </Stack>
            </Stack>
          )}
        </Card>
        <Stack gap={5} style={{ width: '240px', flex: '0 0 240px' }}>
          {/* 지시 340 항목 9: «목차»와 «위키 작업»을 카드 한 장으로 합친다 —
              사이에 가로줄, 높이 300. */}
          <Card padding={5} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px', minHeight: '300px' }}>
            <Stack gap={2}>
              <Text style={{ color: '#111827', fontSize: '13px', fontWeight: 700 }}>목차</Text>
              {/* 지시 340 항목 10: 본문 머리글에서 뽑은 목차 뒤에 화면에 실제로
                  그리는 구역 3개(«관련 개념»·«이 페이지를 만든 결정»·«그래프
                  근거»)를 고정으로 덧붙인다. 첫 줄(지금 보는 곳)은 파랑. */}
              {!selected ? <Text style={{ color: '#9ca3af', fontSize: '11px' }}>페이지를 고르면 목차가 나옵니다</Text> : (
                <ul aria-label="목차" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  {(() => {
                    const toc = extractToc(selected.bodyMarkdown).map((h) => `· ${h.text}`);
                    const rows = [
                      ...toc,
                      `· 관련 개념 (${SCREEN09_MOCK_RELATED.links.length})`,
                      `· 이 페이지를 만든 결정 (${SCREEN09_MOCK_DECISIONS.links.length})`,
                      '· 그래프 근거',
                    ];
                    return rows.map((row, i) => (
                      <li key={row} style={{ height: '24px', paddingLeft: '0px' }}>
                        <Text style={{ color: i === 0 ? '#2563eb' : '#374151', fontSize: '12px' }}>{row}</Text>
                      </li>
                    ));
                  })()}
                </ul>
              )}
              {/* 지시 340 항목 9: 카드 합침 자리 — 가로줄.
                  지시 370 화면 09 항목 1: 위 여백을 줄인다 — 가로줄 232→220,
                  «위키 작업» 251→235, 단추 272·308→256·292 (목업 위치). */}
              <Stack style={{ borderTop: '1px solid #e5e7eb', margin: '-4px 0 4px' }} />
              {/* 지시 340 항목 9: «위키 작업» 11px 700 #6b7280, 단추 200×28. */}
              <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>위키 작업</Text>
              <Button label={generating ? '생성 중…' : '위키 전체 재생성'} isDisabled={generating} style={{ height: '28px', width: '200px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '11px' }} clickAction={handleGenerate} />
              <Button label="마크다운 내보내기" isDisabled={!selected} style={{ height: '28px', width: '200px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '11px' }} clickAction={handleExport} />
              {generatedCount != null && (<Text color="secondary" size="xsm">생성 {generatedCount}건</Text>)}
            </Stack>
          </Card>
          {/* 지시 340 항목 11: «위키 정책» 카드 — 제목 #b45309, 줄을 목업
              줄바꿈대로(둘째 줄 12px 들여쓰기), 높이 196. 지시 349 화면 09 항목 4:
              항목 안 줄간격 16px, 항목 사이 4px (목업 16/20), 카드 높이 194.
              지시 375 화면 09 항목 1: 위 여백 20→12, 아래 0 — 카드 아랫변을
              목업 588 에 묶는다 (안쪽 내용 183 + 위 12 = 195 → minHeight 196). */}
          <Card padding={5} style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '12px 20px 0', minHeight: '196px' }}>
            <Stack gap={0}>
              <Text style={{ color: '#b45309', fontSize: '12px', fontWeight: 700, marginBottom: '6px' }}>위키 정책</Text>
              <Text style={{ color: '#92400e', fontSize: '11px', whiteSpace: 'nowrap', lineHeight: '16px' }}>· 위키는 그래프의 파생물 —</Text>
              <Text style={{ color: '#92400e', fontSize: '11px', paddingLeft: '12px', whiteSpace: 'nowrap', lineHeight: '16px' }}>직접 편집하지 않음</Text>
              <Text style={{ color: '#92400e', fontSize: '11px', whiteSpace: 'nowrap', lineHeight: '16px', marginTop: '4px' }}>· 내용 수정은 원본 노트에서</Text>
              <Text style={{ color: '#92400e', fontSize: '11px', paddingLeft: '12px', whiteSpace: 'nowrap', lineHeight: '16px' }}>(P1 원칙)</Text>
              <Text style={{ color: '#92400e', fontSize: '11px', whiteSpace: 'nowrap', lineHeight: '16px', marginTop: '4px' }}>· 그래프 갱신 시 자동 재생성</Text>
              <Text style={{ color: '#92400e', fontSize: '11px', whiteSpace: 'nowrap', lineHeight: '16px', marginTop: '4px' }}>· LLM Wiki: 커뮤니티별 페이지</Text>
              <Text style={{ color: '#92400e', fontSize: '11px', paddingLeft: '12px', whiteSpace: 'nowrap', lineHeight: '16px' }}>+ 개념 페이지</Text>
              <Text style={{ color: '#92400e', fontSize: '11px', whiteSpace: 'nowrap', lineHeight: '16px', marginTop: '4px' }}>· 위키 링크는 gid 참조 —</Text>
              <Text style={{ color: '#92400e', fontSize: '11px', paddingLeft: '12px', whiteSpace: 'nowrap', lineHeight: '16px' }}>재배치에도 생존</Text>
            </Stack>
          </Card>
        </Stack>
      </Stack>
    </Stack>
  );
}
