'use client';

/**
 * 데이터 브라우저 화면 (화면 24) — 노드·엣지 테이블 + 쪽 이동 + CSV 내보내기 + 노드 상세 조회.
 * 규격: 목업 SCREEN-24-DATA-BROWSER, API 명세 §4.4 GET /graph/explore(커서).
 * 지시 247: 탭·테이블·CSV를 더하고, 기존 GID 조회 카드와 노드 상세 카드는 그대로 둔다.
 * GraphNode에는 source 칸이 있어 출처 열을 그린다(지시 248).
 */

import { Fragment, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text, TextInput } from '@astryxdesign/core';
import { Card } from '@astryxdesign/core/Card';
import { graph, NodeDetail, ApiError, GraphExploreResponse } from '@/src/lib/api';
import { nodePath } from '@/src/lib/gid';
import { buildBrowserCsv } from '@/src/lib/browser-csv';
import { formatNodeLabel } from '@/src/lib/node-label';
import { userMessage } from '@/src/lib/user-message';
import { useBucketNames } from '@/src/lib/use-bucket-names';
import { bucketsArg, sortBucketEntries } from '@/src/lib/browser-buckets';
import { MOCK_SCREEN_24_PANEL_LINES, MOCK_SCREEN_24_NODE_ROWS, MOCK_SCREEN_24_MORE_ROW, MOCK_SCREEN_24_CONSOLE_QUERY, MOCK_SCREEN_24_CONSOLE_ROWS, MOCK_SCREEN_24_CONSOLE_STATUS, MOCK_SCREEN_24_CONSOLE_NOTES } from '@/src/lib/mock/screen-24';
import { MockNote } from '@/src/components/mock-note';

export default function DataBrowserPage() {
  const [gid, setGid] = useState('');
  const [node, setNode] = useState<NodeDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 버킷 이름 매핑 — 노드 상세 화면과 같은 방식 (목록 조회 실패해도 노드 표시는 계속).
  const bucketNames = useBucketNames();
  const router = useRouter();
  const [tab, setTab] = useState<'node' | 'edge'>('node');
  const [pageSize, setPageSize] = useState(100);
  const [explore, setExplore] = useState<GraphExploreResponse | null>(null);
  const [tableLoading, setTableLoading] = useState(false);
  const [tableError, setTableError] = useState<string | null>(null);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [bucketFilter, setBucketFilter] = useState<string | null>(null);

  async function loadExplore(cursor: string | undefined, size: number, bucket: string | null = bucketFilter) {
    setTableLoading(true); setTableError(null);
    try { setExplore(await graph.explore(bucketsArg(bucket), size, 'all', cursor)); }
    catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) setTableError('세션이 만료되었습니다.');
      else setTableError(userMessage(err, '목록 조회에 실패했습니다.'));
      setExplore(null);
    } finally { setTableLoading(false); }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { let active = true; (async () => { try { const res = await graph.explore(bucketsArg(bucketFilter), pageSize, 'all', undefined); if (active) setExplore(res); } catch (err) { if (active) setTableError(err instanceof ApiError && err.problem.status === 401 ? '세션이 만료되었습니다.' : userMessage(err, '목록 조회에 실패했습니다.')); } })(); return () => { active = false; }; }, []);
  const pageNum = cursors.length;
  const totalPages = explore ? Math.max(1, Math.ceil(explore.meta.totalNodes / pageSize)) : 1;
  function goNext() { if (!explore?.hasMore || tableLoading) return; const next = explore.nextCursor ?? undefined; setCursors((c) => [...c, next]); loadExplore(next, pageSize); }
  function goPrev() { if (cursors.length <= 1 || tableLoading) return; const prev = cursors[cursors.length - 2]; setCursors((c) => c.slice(0, -1)); loadExplore(prev, pageSize); }
  function changeSize(v: number) { setPageSize(v); setCursors([undefined]); loadExplore(undefined, v); }
  function selectBucket(id: string | null) { if (id === bucketFilter || tableLoading) return; setBucketFilter(id); setCursors([undefined]); loadExplore(undefined, pageSize, id); }
  function handleCsv() {
    if (!explore) return;
    const name = tab === 'node' ? 'nodes.csv' : 'edges.csv';
    const url = URL.createObjectURL(new Blob([buildBrowserCsv(tab, explore)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }

  async function handleLookup() {
    if (!gid.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const result = await graph.getNode(gid.trim());
      setNode(result);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.problem.status === 404) {
          setError('노드를 찾을 수 없습니다.');
        } else if (err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '노드 조회에 실패했습니다.'));
        }
      } else {
        setError(userMessage(err, '노드 조회에 실패했습니다.'));
      }
      setNode(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    // 지시 341 항목 2: 시작 좌표 — 왼쪽 패널 x=240, 오른쪽 x=480, y=72.
    <Stack gap={4} style={{ padding: '8px 4px' }}>
      {/* 지시 341 항목 1: 제목 줄은 목업 본문에 없다 — 화면 밖 숨김 제목. */}
      <Heading level={1} style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>데이터 브라우저</Heading>
      <Stack direction="horizontal" gap={5} style={{ alignItems: 'flex-start' }}>
        {/* 지시 341 항목 3: 왼쪽 패널 — 높이 672px(목업 y=72~744), 스크롤은 패널이
            맡는다. 실제 버킷이 1개 이상이면 목업 나무를 그리지 않고 실제 목록을
            목업 나무 모양으로 그린다. */}
        <Stack data-testid="browser-bucket-panel" gap={1} style={{ flex: '0 0 220px', width: '220px', height: '672px', overflowY: 'auto', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px' }}>
          <Text style={{ color: '#111827', fontSize: '13px', fontWeight: 700 }}>워크스페이스</Text>
          {sortBucketEntries(bucketNames).length === 0 ? (
            // 실제 버킷 0개 — 목업 나무 전체를 목 자료로 그린다.
            <>
              {/* 지시 395 화면 24 항목 1: «아카이브»·«링크 스토어» 구역 파일 줄은
                  목업대로 구역 제목(x=260)에서 16px (x=276, SVG :57/:60) —
                  버킷 아래 스토어 파일 줄(버킷 16px + 16 = 32px)과 다르다. */}
              {MOCK_SCREEN_24_PANEL_LINES.map((l) => (<Text key={l.label} data-mock="true" style={{ flex: '0 0 auto', color: l.color, fontSize: l.size, fontWeight: 'weight' in l ? l.weight : 400, marginLeft: l.label.startsWith('▾') || l.label.startsWith('▸') ? '16px' : l.label.includes('(아카이브)') || l.label.startsWith('links.rl') ? '16px' : l.label.includes('.rl') ? '32px' : '0px' }}>{l.label}</Text>))}
            </>
          ) : (
            <>
              {/* 첫 줄 «▾ 내 워크스페이스» — 누르면 전체 버킷. */}
              <button type="button" aria-pressed={bucketFilter === null} data-testid="browser-bucket-item" data-bucket-id="all" onClick={() => selectBucket(null)} title="전체 버킷" style={{ display: 'block', width: '100%', textAlign: 'left', background: 'transparent', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '12px', color: '#374151', fontWeight: 400, cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '0 0 auto', minHeight: '24px', lineHeight: '16px' }}>▾ 내 워크스페이스</button>
              {sortBucketEntries(bucketNames).map((e) => (
                <Fragment key={e.id}>
                  <button type="button" aria-pressed={bucketFilter === e.id} data-testid="browser-bucket-item" data-bucket-id={e.id} onClick={() => selectBucket(e.id)} title={e.name} style={{ display: 'block', width: '100%', textAlign: 'left', background: 'transparent', border: 'none', borderRadius: '6px', padding: '4px 8px', paddingLeft: '16px', fontSize: '12px', color: bucketFilter === e.id ? '#1d4ed8' : '#374151', fontWeight: bucketFilter === e.id ? 600 : 400, cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '0 0 auto', minHeight: '24px', lineHeight: '16px' }}>{bucketFilter === e.id ? '▾ ' : '▸ '}{e.name}</button>
                  {/* 지시 395 화면 24 항목 2: 버킷 줄 바로 아래 스토어 파일 줄
                      (목업 x=292 = 버킷 줄 x=276 에서 16px, 버킷 줄에서 약 24px
                      아래, 11px — SVG :50·:52·:54, 고른 버킷은 #6b7280·나머지
                      #9ca3af). 스토어 파일 이름·노드 수를 주는 자료가 이 화면이
                      이미 부르는 응답에도 없고(BucketItem/StoreItem 에 없음) 새
                      요청을 만들지 않으므로 목 자료로 «<버킷 id>.rl» — 버킷 줄
                      폭(24px) + 패널 간격(4px) + 글 줄이라 목업 24px와 수 px
                      안(추정 — jsdom 은 실측 불가). */}
                  <span data-mock="true" title={`${e.id}.rl`} style={{ flex: '0 0 auto', display: 'block', maxWidth: '148px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: '16px', color: bucketFilter === e.id ? '#6b7280' : '#9ca3af', fontSize: '11px', marginLeft: '32px' }}>{e.id}.rl</span>
                </Fragment>
              ))}
              {/* «아카이브» «링크 스토어» 구역은 목 자료로 남기되 구역 앞에 가로줄.
                  지시 395 화면 24 항목 1: 구역 파일 줄은 목업대로 제목에서 16px
                  (x=276, SVG :57/:60) — 기존 32px(≈293)에서 16px 로. */}
              {MOCK_SCREEN_24_PANEL_LINES.filter((l) => l.label === '아카이브' || l.label === '링크 스토어' || l.label.startsWith('code.rl (아카이브)') || l.label.startsWith('links.rl')).map((l) => (
                <Text key={l.label} data-mock="true" style={{ flex: '0 0 auto', color: l.color, fontSize: l.size, fontWeight: 'weight' in l ? l.weight : 400, marginLeft: l.label.includes('.rl') ? '16px' : '0px', ...(l.label === '아카이브' || l.label === '링크 스토어' ? { borderTop: '1px solid #e5e7eb', paddingTop: '12px', marginTop: '12px' } : {}) }}>{l.label}</Text>
              ))}
            </>
          )}
        </Stack>
        <Stack gap={4} style={{ flex: '1 1 0', minWidth: 0 }}>
      {/* 지시 341 항목 4: 도구 줄·표·쪽 줄을 감싸던 흰 카드는 목업에 없다 —
          투명·테두리 없음·패딩 0 (도구 줄 자체는 흰 상자 40px 유지). */}
      <Card padding={6} style={{ background: 'transparent', border: 'none', borderRadius: '10px', padding: 0 }}>
        <Stack gap={3}>
          <Stack direction="horizontal" gap={2} style={{ alignItems: 'center', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '8px', height: '40px', padding: '0 8px' }}>
            {/* 지시 349 화면 24 항목 3: 탭 단추 3개를 한 덩어리로 붙인다 — 목업
                「노드」 490~552 · 「엣지」 552~614 · 「가져오기」 614~702 (높이 24).
                경계는 테두리 겹침(marginLeft -1px)으로, 모서리는 양 끝만 둥글게. */}
            <span style={{ display: 'inline-flex' }}>
              <Button label="노드" aria-pressed={tab === 'node'} isDisabled={false} style={{ width: '62px', height: '24px', padding: 0, borderRadius: '6px 0 0 6px', background: tab === 'node' ? '#111827' : '#f9fafb', border: tab === 'node' ? 'none' : '1px solid #d1d5db', color: tab === 'node' ? '#ffffff' : '#374151', fontSize: '11px' }} clickAction={() => setTab('node')} />
              <Button label="엣지" aria-pressed={tab === 'edge'} isDisabled={false} style={{ width: '62px', height: '24px', padding: 0, marginLeft: '-1px', borderRadius: 0, background: tab === 'edge' ? '#111827' : '#f9fafb', border: tab === 'edge' ? 'none' : '1px solid #d1d5db', color: tab === 'edge' ? '#ffffff' : '#374151', fontSize: '11px' }} clickAction={() => setTab('edge')} />
              {/* 지시 424 (나): «가져오기» 탭 — 가져오기 API 가 없어 자리·크기·색
                  유지 + 비활성 + title «준비 중인 기능입니다». */}
              <button type="button" disabled aria-disabled="true" title="준비 중인 기능입니다" data-mock="true" style={{ width: '88px', height: '24px', padding: 0, marginLeft: '-1px', borderRadius: '0 6px 6px 0', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px', cursor: 'default' }}>가져오기</button>
            </span>
            <span style={{ flex: 1 }} />
            {/* 지시 378 화면 24: «CSV 내보내기» 단추 — 목업 x=1140~1244 (폭 104).
                도구 줄 내용 끝(1252)에서 marginRight 8 → 왼쪽 변 1140. 글자는
                목업처럼 중심 x=1207 (버튼 기준 +67) — 텍스트 폭 약 64(기존 자동
                폭 88 − 패딩 24)이 잘리지 않게 paddingLeft 35 · paddingRight 5
                (버튼은 중앙 정렬이라 텍스트 중심 = 35 + (104−40)/2 = +67). */}
            <Button label="CSV 내보내기" isDisabled={!explore || (tab === 'node' ? explore.nodes.length === 0 : explore.edges.length === 0)} style={{ width: '104px', marginRight: '8px', height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px', paddingLeft: '4px', paddingRight: '4px', whiteSpace: 'nowrap' }} clickAction={handleCsv} />
          </Stack>
          {tableLoading && <Text style={{ color: '#6b7280', fontSize: '11px' }}>불러오는 중…</Text>}
          {tableError && <Text role="alert" color="accent">{tableError}</Text>}
          {explore && tab === 'node' && (explore.nodes.length === 0 ? (<Stack gap={2}><Text style={{ color: '#6b7280', fontSize: '11px' }}>노드가 없습니다.</Text><table aria-label="목업 노드 행" data-mock="true" style={{ borderCollapse: 'collapse', width: '100%' }}><tbody>{MOCK_SCREEN_24_NODE_ROWS.map((r) => (<tr key={r.gid} style={{ height: '36px', background: '#ffffff', borderBottom: '1px solid #e5e7eb' }}><td style={{ border: 'none', fontFamily: 'monospace', fontSize: '11px', color: '#111827', padding: '4px 8px' }}>{r.gid}</td><td style={{ border: 'none', fontSize: '11px', color: '#111827', padding: '4px 8px' }}>{r.label}</td><td style={{ border: 'none', fontSize: '11px', color: '#6b7280', padding: '8px' }}>{r.type}</td><td style={{ border: 'none', fontSize: '11px', color: '#6b7280', padding: '4px 8px' }}>{r.bucket}</td><td style={{ border: 'none' }}><span style={{ display: 'inline-block', height: '18px', borderRadius: '9px', padding: '0 8px', fontSize: '9px', background: r.tagBg, color: r.tagColor }}>{r.tag}</span></td><td style={{ border: 'none', fontSize: '10px', color: '#9ca3af', padding: '4px 8px' }}>{r.source}</td></tr>))}</tbody></table><Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{MOCK_SCREEN_24_MORE_ROW}</Text></Stack>) : (
            <div data-testid="browser-table-scroll" style={{ maxHeight: '216px', overflow: 'auto' }}><table aria-label="노드 목록" style={{ borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed' }}>
              {/* 지시 341 항목 5: 여섯 칸이 780px 안에 다 보이도록 폭을 정한다
                  (목업 칸 시작 좌표의 차 — gid 222 · 라벨 156 · 유형 78 · 버킷 94 ·
                  신뢰도 86 · 출처 나머지). */}
              <colgroup><col style={{ width: '222px' }} /><col style={{ width: '156px' }} /><col style={{ width: '78px' }} /><col style={{ width: '94px' }} /><col style={{ width: '86px' }} /><col /></colgroup>
              <thead><tr style={{ background: '#f3f4f6' }}>
                {/* 지시 341 항목 6: 머리띠 반지름 6 — 첫·끝 칸만 모서리를 둥글게. */}
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px', borderRadius: '6px 0 0 6px' }}>gid</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>라벨</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>유형</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>버킷</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '4px 8px' }}>신뢰도</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '4px 8px', borderRadius: '0 6px 6px 0' }}>출처</th>
              </tr></thead>
              <tbody>{explore.nodes.map((n, i) => (
                <tr key={n.gid} style={{ height: '36px', background: i % 2 === 0 ? '#ffffff' : '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                  <td style={{ border: 'none', fontFamily: 'var(--font-mono, monospace)', fontSize: '11px', color: '#111827', padding: '4px 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}><button title={n.gid} style={{ display: 'block', maxWidth: '100%', fontFamily: 'var(--font-mono, monospace)', fontSize: '11px', color: '#111827', background: 'none', border: 'none', cursor: 'pointer', padding: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }} onClick={() => router.push(nodePath(n.gid))}>{n.gid}</button></td>
                  <td style={{ border: 'none', fontSize: '11px', color: '#111827', padding: '4px 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{formatNodeLabel(n.label)}</td>
                  <td style={{ border: 'none', fontSize: '11px', color: '#6b7280', padding: '8px' }}>{n.type}</td>
                  <td style={{ border: 'none', fontSize: '11px', color: '#6b7280', padding: '4px 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{n.bucketName || n.bucketId}</td>
                  <td style={{ border: 'none', padding: '4px 8px' }}><span style={{ display: 'inline-block', height: '18px', borderRadius: '9px', padding: '0 8px', fontSize: '9px', background: n.confidenceTag === 'EXTRACTED' ? '#ecfdf5' : n.confidenceTag === 'INFERRED' ? '#fffbeb' : n.confidenceTag === 'AMBIGUOUS' ? '#fef2f2' : '#f3f4f6', color: n.confidenceTag === 'EXTRACTED' ? '#047857' : n.confidenceTag === 'INFERRED' ? '#b45309' : n.confidenceTag === 'AMBIGUOUS' ? '#b91c1c' : '#6b7280' }}>{n.confidenceTag}</span></td>
                  <td style={{ border: 'none', fontSize: '10px', color: '#9ca3af', padding: '4px 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}><span title={n.source ?? ''} style={{ display: 'block', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.source ? n.source : '—'}</span></td>
                </tr>))}
              </tbody>
            </table></div>))}
          {explore && tab === 'edge' && (<>
            {/* 지시 356 화면 24: 엣지 안내 글자는 표 위 한 줄에서 쪽 줄 옆으로
                옮긴다 (안내 줄 때문에 콘솔 카드 아래 끝이 상태 줄 밑으로 들어갔던
                것 반영). */}
            {/* 지시 341 항목 11: 엣지 탭 표에도 항목 5의 고정 폭을 준다. */}
            {explore.edges.length > 0 && <div data-testid="browser-table-scroll" style={{ maxHeight: '216px', overflow: 'auto' }}><table aria-label="엣지 목록" style={{ borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed' }}>
              <colgroup><col style={{ width: '222px' }} /><col style={{ width: '156px' }} /><col style={{ width: '78px' }} /><col style={{ width: '156px' }} /></colgroup>
              <thead><tr style={{ background: '#f3f4f6' }}>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>gid</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>시작</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>관계</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>대상</th>
              </tr></thead>
              <tbody>{explore.edges.map((e) => { const byGid = new Map(explore.nodes.map((n) => [n.gid, n])); return (
                <tr key={e.gid} style={{ height: '36px', background: '#ffffff', borderBottom: '1px solid #e5e7eb' }}>
                  <td style={{ border: 'none', fontFamily: 'var(--font-mono, monospace)', fontSize: '11px', color: '#111827', padding: '4px 8px', maxWidth: '260px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{e.gid}</td>
                  <td style={{ border: 'none', fontSize: '11px', color: '#111827', padding: '4px 8px', maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{byGid.has(e.sourceGid) ? formatNodeLabel(byGid.get(e.sourceGid)!.label) : e.sourceGid}</td>
                  <td style={{ border: 'none', fontSize: '11px', color: '#6b7280', padding: '8px' }}>{e.type}</td>
                  <td style={{ border: 'none', fontSize: '11px', color: '#111827', padding: '4px 8px', maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{byGid.has(e.targetGid) ? formatNodeLabel(byGid.get(e.targetGid)!.label) : e.targetGid}</td>
                </tr>); })}
              </tbody>
            </table></div> }
          </>)}
          {explore && <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
            {/* 지시 388 화면 24: 엣지 탭에서는 쪽 줄 건수를 실제 엣지 건수
                (메타 edgeCount — 오픈API 지시 150)로 «총 N엣지»로 (그 화면의
                기존 글 형식 «총 N노드»에 맞춤). 노드 탭 글은 그대로. */}
            <Text style={{ color: '#6b7280', fontSize: '11px' }}>총 {String(tab === 'edge' ? explore.meta.edgeCount : explore.meta.totalNodes).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}{tab === 'edge' ? '엣지' : '노드'} · 페이지 {pageNum} / {totalPages}</Text>
            {/* 지시 356 화면 24: 엣지 탭 안내 글자 — 쪽 줄 옆, 같은 글자 크기
                (10px #9ca3af). 표 위 한 줄이던 것을 여기 옮긴다. */}
            {explore && tab === 'edge' && (
              <Text style={{ color: '#9ca3af', fontSize: '10px' }}>{explore.edges.length === 0 ? '이 쪽의 노드 사이에 엣지가 없습니다.' : `이 쪽의 노드들 사이 엣지만 표시합니다 (${explore.edges.length}건)`}</Text>
            )}
            {/* 지시 341 항목 7: 이전·다음 단추는 테두리를 빼 글자처럼, 쪽 크기
                상자는 폭 120 글자 가운데(목업 x=1140~1260, 120×24). */}
            <Button label="‹ 이전" isDisabled={cursors.length <= 1 || tableLoading} style={{ background: 'transparent', border: 'none', padding: '0 4px', color: '#6b7280', fontSize: '11px' }} clickAction={goPrev} />
            <Button label="다음 ›" isDisabled={!explore.hasMore || tableLoading} style={{ background: 'transparent', border: 'none', padding: '0 4px', color: '#6b7280', fontSize: '11px' }} clickAction={goNext} />
            <span style={{ flex: 1 }} />
            <select aria-label="쪽 크기" value={pageSize} onChange={(e) => changeSize(Number(e.target.value))} style={{ width: '120px', height: '24px', borderRadius: '6px', background: '#ffffff', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px', textAlign: 'center', padding: '0 8px', cursor: 'pointer' }}>
              <option value={50}>열 50행</option><option value={100}>열 100행</option><option value={200}>열 200행</option>
            </select>
          </Stack>}
        </Stack>
      </Card>
      {/* 지시 341 항목 9: 콘솔 카드 — 테두리 없음, 패딩 18, 높이 352(목업 y=392~744). */}
      <Card data-testid="browser-console" padding={6} style={{ background: '#111827', border: 'none', borderRadius: '10px', padding: '18px', minHeight: '352px' }}>
        <Stack gap={3}>
          {/* 지시 424: 콘솔 카드는 목 상수(쿼리·결과 표)로만 그려지는 예시 묶음 —
              제목 뒤에 «예시» 표시를 붙인다. */}
          <Stack direction="horizontal" gap={1} style={{ alignItems: 'center' }}>
            <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '12px', fontWeight: 600 }}>Cypher 콘솔 — Relate 직접 쿼리 (읽기 전용 --read-only=live)</Text>
            <MockNote />
          </Stack>
          {/* 지시 341 항목 8: «실행 ⌘↵» 단추를 쿼리 글자 줄 오른쪽 위에 둔다
              (목업 x=1140~1236, 96×28) — 가로로 꽉 차지 않게 96폭으로 줄인다.
              지시 424 (다): 예시 묶음 안 단추 — 비활성 + title «예시 화면의 단추입니다». */}
          <Stack direction="horizontal" hAlign="between" style={{ alignItems: 'flex-start' }}>
            <Stack gap={1}>
              {MOCK_SCREEN_24_CONSOLE_QUERY.map((q) => (<Text key={q} data-mock="true" style={{ color: '#6ee7b7', fontSize: '12px', fontFamily: 'monospace' }}>{q}</Text>))}
            </Stack>
            <button type="button" disabled aria-disabled="true" title="예시 화면의 단추입니다" data-mock="true" style={{ width: '96px', height: '28px', flex: '0 0 96px', borderRadius: '6px', background: '#2563eb', color: '#ffffff', fontSize: '12px', border: 'none', cursor: 'default', /* 지시 352 화면 24 항목 2: 위 여백 -3px — 목업 y=436 (쿼리 첫 줄보다 조금 위). */ marginTop: '-3px' }}>실행 ⌘↵</button>
          </Stack>
          {/* 지시 349 화면 24 항목 2: 콘솔 결과 표 칸 위치 — 고정 레이아웃과
              칸 폭 (목업 「결정」 x=508 · 「개념」 760 · 「신뢰도」 1010). */}
          <table aria-label="콘솔 결과" data-mock="true" style={{ borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed' }}>
            <colgroup><col style={{ width: '252px' }} /><col style={{ width: '250px' }} /><col /></colgroup>
            <thead><tr style={{ background: '#1f2937' }}><th style={{ color: '#9ca3af', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>결정</th><th style={{ color: '#9ca3af', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>개념</th><th style={{ color: '#9ca3af', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>신뢰도</th></tr></thead>
            {/* 지시 370 화면 24 항목 1: 결과 행 높이 24→22, 칸 패딩 «4px 8px»→«3px 8px»
                (목업 결과 행 간격 22px). */}
            <tbody>{MOCK_SCREEN_24_CONSOLE_ROWS.map((r) => (<tr key={r.decision} style={{ height: '22px' }}><td style={{ fontFamily: 'monospace', fontSize: '11px', color: '#e5e7eb', padding: '3px 8px' }}>{r.decision}</td><td style={{ fontFamily: 'monospace', fontSize: '11px', color: '#e5e7eb', padding: '3px 8px' }}>{r.concept}</td><td style={{ fontFamily: 'monospace', fontSize: '11px', color: r.color, padding: '3px 8px' }}>{r.confidence}</td></tr>))}</tbody>
          </table>
          <Text data-mock="true" style={{ color: '#6b7280', fontSize: '11px', fontFamily: 'monospace' }}>{MOCK_SCREEN_24_CONSOLE_STATUS}</Text>
          {/* 지시 370 화면 24 항목 1: 안내 줄 둘째 항목(«콘솔 쿼리는…» 줄)만 위 여백
              30px — 맨 아래 줄을 주의 줄에서 60px 아래(목업 y=724)로 내린다. */}
          {MOCK_SCREEN_24_CONSOLE_NOTES.map((n, i) => (<Text key={n} data-mock="true" style={{ color: '#4b5563', fontSize: '10px', marginTop: i === 1 ? '30px' : '0px' }}>{n}</Text>))}
        </Stack>
      </Card>
        </Stack>
      </Stack>
      <Card padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
        <Stack gap={2}>
          <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>노드 GID</Text>
          <Stack direction="horizontal" gap={2} style={{ alignItems: 'flex-end' }}>
            <TextInput label="GID" value={gid} onChange={setGid} placeholder="예: ws1:bucket-01:node-123" controlStyle={{ width: '420px' }} />
            <Button label={loading ? '조회 중…' : '조회'} isDisabled={loading || gid.trim().length === 0} style={{ height: '34px', background: '#2563eb', color: '#ffffff', fontSize: '13px', borderRadius: '6px' }} clickAction={handleLookup} />
          </Stack>
          {error && (<Text color="accent" role="alert">{error}</Text>)}
          <Text style={{ color: '#9ca3af', fontSize: '11px' }}>Cypher 콘솔은 화이트리스트 뷰 쿼리로 제한됩니다 (원시 중계 금지 — 확정 T-1).</Text>
        </Stack>
      </Card>

      {/* 노드 상세 */}
      {node && (
        <Card padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
        <Stack gap={3}>
          <Stack gap={2}>
            <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>{formatNodeLabel(node.label)}</Text>
            <Stack direction="horizontal" gap={2} hAlign="end">
              <Badge label={node.type} />
              <Badge label={node.confidenceTag} />
              {/* 노드 상세 응답에 버킷 이름은 없다 (GET /nodes/{gid}) — 버킷 목록 값으로 푼다.
                  목록에 없으면(조회 실패·아카이브) 식별자를 보여 준다. 노드 상세 화면과 같다. */}
              <Badge label={bucketNames[node.bucketId] || node.bucketId} />
            </Stack>
          </Stack>

          <Stack gap={2}>
            <Text weight="semibold">GID</Text>
            <Text color="secondary" size="xsm">
              {node.gid}
            </Text>
          </Stack>

          <Stack gap={2}>
            <Text weight="semibold">신뢰도</Text>
            <Text>{node.confidence.toFixed(2)}</Text>
          </Stack>

          <Stack gap={2}>
            <Text weight="semibold">소스</Text>
            <Text color="secondary" size="xsm">
              {node.source}
            </Text>
          </Stack>

          <Stack gap={2}>
            <Text weight="semibold">발췌</Text>
            <Text
              style={{
                whiteSpace: 'pre-wrap',
                fontFamily: 'var(--font-mono, monospace)',
              }}
            >
              {node.excerpt}
            </Text>
          </Stack>
        </Stack>
        </Card>
      )}


    </Stack>
  );
}