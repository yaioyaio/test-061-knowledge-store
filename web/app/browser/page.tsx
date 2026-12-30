'use client';

/**
 * 데이터 브라우저 화면 (화면 24) — 노드·엣지 테이블 + 쪽 이동 + CSV 내보내기 + 노드 상세 조회.
 * 규격: 목업 SCREEN-24-DATA-BROWSER, API 명세 §4.4 GET /graph/explore(커서).
 * 지시 247: 탭·테이블·CSV를 더하고, 기존 GID 조회 카드와 노드 상세 카드는 그대로 둔다.
 * GraphNode에는 source 칸이 있어 출처 열을 그린다(지시 248).
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Stack, Text, TextInput } from '@astryxdesign/core';
import { Card } from '@astryxdesign/core/Card';
import { ScreenHeader } from '@/src/components/bucket-screen';
import { graph, NodeDetail, ApiError, GraphExploreResponse } from '@/src/lib/api';
import { nodePath } from '@/src/lib/gid';
import { buildBrowserCsv } from '@/src/lib/browser-csv';
import { formatNodeLabel } from '@/src/lib/node-label';
import { userMessage } from '@/src/lib/user-message';
import { useBucketNames } from '@/src/lib/use-bucket-names';
import { bucketsArg, sortBucketEntries } from '@/src/lib/browser-buckets';
import { MOCK_SCREEN_24_PANEL_LINES, MOCK_SCREEN_24_NODE_ROWS, MOCK_SCREEN_24_MORE_ROW, MOCK_SCREEN_24_CONSOLE_QUERY, MOCK_SCREEN_24_CONSOLE_ROWS, MOCK_SCREEN_24_CONSOLE_STATUS, MOCK_SCREEN_24_CONSOLE_NOTES } from '@/src/lib/mock/screen-24';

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
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <ScreenHeader title="데이터 브라우저" subtitle="노드 / 엣지 원자 데이터 열람" />

      <Stack direction="horizontal" gap={5} style={{ alignItems: 'flex-start' }}>
        <Stack data-testid="browser-bucket-panel" gap={1} style={{ flex: '0 0 220px', width: '220px', maxHeight: '672px', overflowY: 'auto', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px' }}>
          <Text style={{ color: '#111827', fontSize: '13px', fontWeight: 700 }}>워크스페이스</Text>
          <Text style={{ color: '#9ca3af', fontSize: '10px' }}>버킷 {sortBucketEntries(bucketNames).length}개</Text>
          <div data-testid="browser-bucket-list" style={{ display: 'flex', flexDirection: 'column', gap: '2px', maxHeight: '200px', overflowY: 'auto', flex: '0 0 auto' }}>
          <button type="button" aria-pressed={bucketFilter === null} data-testid="browser-bucket-item" data-bucket-id="all" onClick={() => selectBucket(null)} title="전체 버킷" style={{ display: 'block', width: '100%', textAlign: 'left', background: bucketFilter === null ? '#eff6ff' : 'transparent', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '12px', color: bucketFilter === null ? '#1d4ed8' : '#374151', fontWeight: bucketFilter === null ? 600 : 400, cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '0 0 auto', minHeight: '24px', lineHeight: '16px' }}>전체 버킷</button>
          {sortBucketEntries(bucketNames).map((e) => (<button key={e.id} type="button" aria-pressed={bucketFilter === e.id} data-testid="browser-bucket-item" data-bucket-id={e.id} onClick={() => selectBucket(e.id)} title={e.name} style={{ display: 'block', width: '100%', textAlign: 'left', background: bucketFilter === e.id ? '#eff6ff' : 'transparent', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '12px', color: bucketFilter === e.id ? '#1d4ed8' : '#374151', fontWeight: bucketFilter === e.id ? 600 : 400, cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '0 0 auto', minHeight: '24px', lineHeight: '16px' }}>{e.name}</button>))}
          </div>
          {MOCK_SCREEN_24_PANEL_LINES.map((l) => (<Text key={l.label} data-mock="true" style={{ flex: '0 0 auto', color: l.color, fontSize: l.size, fontWeight: 'weight' in l ? l.weight : 400, marginLeft: l.label.startsWith('▾') || l.label.startsWith('▸') ? '16px' : l.label.includes('.rl') ? '32px' : '0px' }}>{l.label}</Text>))}
        </Stack>
        <Stack gap={4} style={{ flex: '1 1 0', minWidth: 0 }}>
      <Card padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
        <Stack gap={3}>
          <Stack direction="horizontal" gap={2} style={{ alignItems: 'center', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '8px', height: '40px', padding: '0 8px' }}>
            <Button label="노드" aria-pressed={tab === 'node'} isDisabled={false} style={{ height: '24px', borderRadius: '6px', background: tab === 'node' ? '#111827' : '#f9fafb', border: tab === 'node' ? 'none' : '1px solid #d1d5db', color: tab === 'node' ? '#ffffff' : '#374151', fontSize: '11px' }} clickAction={() => setTab('node')} />
            <Button label="엣지" aria-pressed={tab === 'edge'} isDisabled={false} style={{ height: '24px', borderRadius: '6px', background: tab === 'edge' ? '#111827' : '#f9fafb', border: tab === 'edge' ? 'none' : '1px solid #d1d5db', color: tab === 'edge' ? '#ffffff' : '#374151', fontSize: '11px' }} clickAction={() => setTab('edge')} />
            <button type="button" data-mock="true" style={{ height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px', padding: '0 12px' }}>가져오기</button>
            <span style={{ flex: 1 }} />
            <Button label="CSV 내보내기" isDisabled={!explore || (tab === 'node' ? explore.nodes.length === 0 : explore.edges.length === 0)} style={{ height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px' }} clickAction={handleCsv} />
          </Stack>
          {tableLoading && <Text style={{ color: '#6b7280', fontSize: '11px' }}>불러오는 중…</Text>}
          {tableError && <Text role="alert" color="accent">{tableError}</Text>}
          {explore && tab === 'node' && (explore.nodes.length === 0 ? (<Stack gap={2}><Text style={{ color: '#6b7280', fontSize: '11px' }}>노드가 없습니다.</Text><table aria-label="목업 노드 행" data-mock="true" style={{ borderCollapse: 'collapse', width: '100%' }}><tbody>{MOCK_SCREEN_24_NODE_ROWS.map((r) => (<tr key={r.gid} style={{ height: '36px', background: '#ffffff', border: '1px solid #e5e7eb' }}><td style={{ fontFamily: 'monospace', fontSize: '11px', color: '#111827', padding: '4px 8px' }}>{r.gid}</td><td style={{ fontSize: '11px', color: '#111827', padding: '4px 8px' }}>{r.label}</td><td style={{ fontSize: '11px', color: '#6b7280', padding: '8px' }}>{r.type}</td><td style={{ fontSize: '11px', color: '#6b7280', padding: '4px 8px' }}>{r.bucket}</td><td><span style={{ display: 'inline-block', height: '18px', borderRadius: '9px', padding: '0 8px', fontSize: '9px', background: r.tagBg, color: r.tagColor }}>{r.tag}</span></td><td style={{ fontSize: '10px', color: '#9ca3af', padding: '4px 8px' }}>{r.source}</td></tr>))}</tbody></table><Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{MOCK_SCREEN_24_MORE_ROW}</Text></Stack>) : (
            <div data-testid="browser-table-scroll" style={{ maxHeight: '260px', overflow: 'auto' }}><table aria-label="노드 목록" style={{ borderCollapse: 'collapse', width: '100%' }}>
              <thead><tr style={{ background: '#f3f4f6' }}>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>gid</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>라벨</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>유형</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>버킷</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '4px 8px' }}>신뢰도</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '4px 8px' }}>출처</th>
              </tr></thead>
              <tbody>{explore.nodes.map((n, i) => (
                <tr key={n.gid} style={{ height: '36px', background: i % 2 === 0 ? '#ffffff' : '#f9fafb', border: '1px solid #e5e7eb' }}>
                  <td style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: '11px', color: '#111827', padding: '4px 8px', maxWidth: '260px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}><button title={n.gid} style={{ display: 'inline-block', fontFamily: 'var(--font-mono, monospace)', fontSize: '11px', color: '#111827', background: 'none', border: 'none', cursor: 'pointer', padding: 0, maxWidth: '260px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }} onClick={() => router.push(nodePath(n.gid))}>{n.gid}</button></td>
                  <td style={{ fontSize: '11px', color: '#111827', padding: '4px 8px', maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{formatNodeLabel(n.label)}</td>
                  <td style={{ fontSize: '11px', color: '#6b7280', padding: '8px' }}>{n.type}</td>
                  <td style={{ fontSize: '11px', color: '#6b7280', padding: '4px 8px', maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{n.bucketName || n.bucketId}</td>
                  <td style={{ padding: '4px 8px' }}><span style={{ display: 'inline-block', height: '18px', borderRadius: '9px', padding: '0 8px', fontSize: '9px', background: n.confidenceTag === 'EXTRACTED' ? '#ecfdf5' : n.confidenceTag === 'INFERRED' ? '#fffbeb' : n.confidenceTag === 'AMBIGUOUS' ? '#fef2f2' : '#f3f4f6', color: n.confidenceTag === 'EXTRACTED' ? '#047857' : n.confidenceTag === 'INFERRED' ? '#b45309' : n.confidenceTag === 'AMBIGUOUS' ? '#b91c1c' : '#6b7280' }}>{n.confidenceTag}</span></td>
                  <td style={{ fontSize: '10px', color: '#9ca3af', padding: '4px 8px', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}><span title={n.source ?? ''} style={{ display: 'inline-block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.source ? n.source : '—'}</span></td>
                </tr>))}
              </tbody>
            </table></div>))}
          {explore && tab === 'edge' && (<>
            <Text style={{ color: '#9ca3af', fontSize: '10px' }}>{explore.edges.length === 0 ? '이 쪽의 노드 사이에 엣지가 없습니다.' : `이 쪽의 노드들 사이 엣지만 표시합니다 (${explore.edges.length}건)`}</Text>
            {explore.edges.length > 0 && <div data-testid="browser-table-scroll" style={{ maxHeight: '260px', overflow: 'auto' }}><table aria-label="엣지 목록" style={{ borderCollapse: 'collapse', width: '100%' }}>
              <thead><tr style={{ background: '#f3f4f6' }}>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>gid</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>시작</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>관계</th>
                <th scope="col" style={{ position: 'sticky', top: 0, background: '#f3f4f6', color: '#6b7280', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>대상</th>
              </tr></thead>
              <tbody>{explore.edges.map((e) => { const byGid = new Map(explore.nodes.map((n) => [n.gid, n])); return (
                <tr key={e.gid} style={{ height: '36px', background: '#ffffff', border: '1px solid #e5e7eb' }}>
                  <td style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: '11px', color: '#111827', padding: '4px 8px', maxWidth: '260px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{e.gid}</td>
                  <td style={{ fontSize: '11px', color: '#111827', padding: '4px 8px', maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{byGid.has(e.sourceGid) ? formatNodeLabel(byGid.get(e.sourceGid)!.label) : e.sourceGid}</td>
                  <td style={{ fontSize: '11px', color: '#6b7280', padding: '8px' }}>{e.type}</td>
                  <td style={{ fontSize: '11px', color: '#111827', padding: '4px 8px', maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{byGid.has(e.targetGid) ? formatNodeLabel(byGid.get(e.targetGid)!.label) : e.targetGid}</td>
                </tr>); })}
              </tbody>
            </table></div> }
          </>)}
          {explore && <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
            <Text style={{ color: '#6b7280', fontSize: '11px' }}>총 {String(explore.meta.totalNodes).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}노드 · 페이지 {pageNum} / {totalPages}</Text>
            <Button label="‹ 이전" isDisabled={cursors.length <= 1 || tableLoading} style={{ height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px' }} clickAction={goPrev} />
            <Button label="다음 ›" isDisabled={!explore.hasMore || tableLoading} style={{ height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px' }} clickAction={goNext} />
            <span style={{ flex: 1 }} />
            <select aria-label="쪽 크기" value={pageSize} onChange={(e) => changeSize(Number(e.target.value))} style={{ height: '24px', borderRadius: '6px', background: '#f9fafb', border: '1px solid #d1d5db', color: '#374151', fontSize: '11px' }}>
              <option value={50}>열 50행</option><option value={100}>열 100행</option><option value={200}>열 200행</option>
            </select>
          </Stack>}
        </Stack>
      </Card>
      <Card data-testid="browser-console" padding={6} style={{ background: '#111827', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
        <Stack gap={3}>
          <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '12px', fontWeight: 600 }}>Cypher 콘솔 — Relate 직접 쿼리 (읽기 전용 --read-only=live)</Text>
          <Stack gap={1}>
            {MOCK_SCREEN_24_CONSOLE_QUERY.map((q) => (<Text key={q} data-mock="true" style={{ color: '#6ee7b7', fontSize: '12px', fontFamily: 'monospace' }}>{q}</Text>))}
          </Stack>
          <button type="button" data-mock="true" style={{ height: '28px', borderRadius: '6px', background: '#2563eb', color: '#ffffff', fontSize: '12px', padding: '0 12px' }}>실행 ⌘↵</button>
          <table aria-label="콘솔 결과" data-mock="true" style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead><tr style={{ background: '#1f2937' }}><th style={{ color: '#9ca3af', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>결정</th><th style={{ color: '#9ca3af', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>개념</th><th style={{ color: '#9ca3af', fontSize: '10px', fontWeight: 700, textAlign: 'left', padding: '8px' }}>신뢰도</th></tr></thead>
            <tbody>{MOCK_SCREEN_24_CONSOLE_ROWS.map((r) => (<tr key={r.decision} style={{ height: '24px' }}><td style={{ fontFamily: 'monospace', fontSize: '11px', color: '#e5e7eb', padding: '4px 8px' }}>{r.decision}</td><td style={{ fontFamily: 'monospace', fontSize: '11px', color: '#e5e7eb', padding: '4px 8px' }}>{r.concept}</td><td style={{ fontFamily: 'monospace', fontSize: '11px', color: r.color, padding: '4px 8px' }}>{r.confidence}</td></tr>))}</tbody>
          </table>
          <Text data-mock="true" style={{ color: '#6b7280', fontSize: '11px', fontFamily: 'monospace' }}>{MOCK_SCREEN_24_CONSOLE_STATUS}</Text>
          {MOCK_SCREEN_24_CONSOLE_NOTES.map((n) => (<Text key={n} data-mock="true" style={{ color: '#4b5563', fontSize: '10px' }}>{n}</Text>))}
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