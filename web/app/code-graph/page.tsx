'use client';

/**
 * 코드 그래프 뷰 화면 (화면 28) — 심볼 · 호출 · 영향 범위.
 * 규격: 목업 SCREEN-28-CODE-GRAPH, API 명세 §4.4.
 * 지시 36 (B): 대응 API — GET /code/symbols/{gid}/calls (호출자·피호출),
 * GET /code/symbols/{gid}/impact (영향 범위). 목업 요소 중 크로스레포 계약·테스트·
 * 경로 뷰·소스 보기·해소 방식 메타는 API가 없어 비활성+보고.
 * 진입: 쿼리 파라미터 ?gid= 로 심볼을 지정한다 — 노드 상세의 '코드 그래프 보기'
 * 버튼이 그 경로로 보낸다 (지시 38 G6). 유형 판정 기준은 없어 유형 조건 없이 링크한다.
 */

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Badge,
  Button,
  Card,
  Heading,
  Stack,
  Tab,
  TabList,
  Text,
} from '@astryxdesign/core';
import {
  graph,
  SymbolCallsResponse,
  SymbolImpactResponse,
  ApiError,
} from '@/src/lib/api';
import { formatNodeLabel } from '@/src/lib/node-label';
import { userMessage } from '@/src/lib/user-message';
import {
  SCREEN28_MOCK_SOURCE_META,
  SCREEN28_MOCK_CONFIDENCE,
  SCREEN28_MOCK_CONTRACT_COUNT,
  SCREEN28_MOCK_CALLER_ROWS,
  SCREEN28_MOCK_CALL_CHAIN,
  SCREEN28_MOCK_RESOLVE_NOTE,
  SCREEN28_MOCK_STATS,
  SCREEN28_MOCK_CONTRACT,
  SCREEN28_MOCK_PREVIEWS,
  SCREEN28_MOCK_PATH_TITLE,
  SCREEN28_MOCK_PATH_GRAPH,
  SCREEN28_MOCK_PATH_SUMMARY,
} from '@/src/lib/mock/screen-28';

type TabKey = 'callers' | 'callees' | 'impact' | 'path' | 'tests' | 'contracts';

const TAB_LABELS: Record<TabKey, string> = {
  callers: '호출자',
  callees: '피호출',
  impact: '영향 범위',
  path: '경로',
  tests: '테스트',
  contracts: '계약',
};

function CodeGraphContent() {
  const searchParams = useSearchParams();
  const gid = searchParams.get('gid') ?? '';

  const [calls, setCalls] = useState<SymbolCallsResponse | null>(null);
  const [impact, setImpact] = useState<SymbolImpactResponse | null>(null);
  const [tab, setTab] = useState<TabKey>('callers');
  const [loadedGid, setLoadedGid] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  // 로딩은 파생 상태 — gid가 바뀐 직후 응답이 오기 전까지 true (동기 setState 금지).
  const loading = gid !== '' && loadedGid !== gid;

  useEffect(() => {
    if (!gid) return;
    let cancelled = false;
    Promise.all([graph.symbolCalls(gid), graph.symbolImpact(gid)])
      .then(([callsRes, impactRes]) => {
        if (cancelled) return;
        setCalls(callsRes);
        setImpact(impactRes);
        setLoadedGid(gid);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.problem.status === 401) {
          setError('세션이 만료되었습니다.');
        } else {
          setError(userMessage(err, '코드 심볼 정보를 불러오지 못했습니다.'));
        }
        setLoadedGid(gid);
      });
    return () => {
      cancelled = true;
    };
  }, [gid]);

  if (!gid) {
    return (
      <Stack gap={4} style={{ padding: '8px 4px', background: '#eef1f5' }}>
        <Card padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
          <Stack gap={2}>
            <Heading level={1}>코드 그래프 뷰</Heading>
            <Text color="secondary">
              심볼이 지정되지 않았습니다. 검색 결과에서 코드 심볼을 선택하면 이 화면으로
              이동합니다.
            </Text>
          </Stack>
        </Card>
      </Stack>
    );
  }

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: '8px 4px' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  return (
    <Stack gap={4} style={{ padding: '8px 4px' }}>
      {/* 심볼 헤더 (목업 그대로) */}
      <Card>
        <Stack gap={1}>
          <Stack direction="horizontal" gap={2} hAlign="end">
            <Text weight="bold" style={{ fontFamily: "var(--font-mono, monospace)" }}>
              {calls?.gid ?? gid}
            </Text>
            <Text color="secondary" size="xsm">
              Symbol · 코드 / 프로젝트 버킷
            </Text>
          </Stack>
          {/* 지시 298 (다): 목업 소스 메타줄 — 파일 위치·인덱스·갱신 시각은 API에 없다. */}
          <span data-mock="true" style={{ color: '#6b7280', fontSize: '12px', fontFamily: 'var(--font-mono, monospace)' }}>
            {SCREEN28_MOCK_SOURCE_META}
          </span>
          <Stack direction="horizontal" gap={2} hAlign="end">
            <Text color="secondary" size="xsm">
              호출자 {calls?.callers.length ?? 0} · 피호출 {calls?.callees.length ?? 0}
            </Text>
            {/* 지시 298 (다): 목업 신뢰도 알약 + 크로스레포 계약 수 — 심볼 응답에 없다. */}
            <span
              data-mock="true"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                minWidth: '86px',
                height: '20px',
                borderRadius: '10px',
                background: SCREEN28_MOCK_CONFIDENCE.fill,
                color: SCREEN28_MOCK_CONFIDENCE.color,
                fontSize: '10px',
              }}
            >
              {SCREEN28_MOCK_CONFIDENCE.label}
            </span>
            <span data-mock="true" style={{ color: '#6b7280', fontSize: '11px' }}>
              {SCREEN28_MOCK_CONTRACT_COUNT}
            </span>
          </Stack>
          <Stack direction="horizontal" gap={2} hAlign="end">
            {/* 소스 보기 — 소스 코드 조회 API가 없어 비활성 (목업 요소, API 없음). */}
            <Button label="소스 보기" isDisabled />
            {/* 지시 298 (나): «영향 분석» — 영향 범위 API가 이미 있어 영향 범위 탭으로
                전환하는 실제 동작 (목업 모양: #2563eb 흰 글자 12자). */}
            <Button
              label="영향 분석"
              clickAction={() => setTab('impact')}
              style={{ height: '30px', background: '#2563eb', border: 'none', borderRadius: '6px', color: '#ffffff', fontSize: '12px' }}
            />
          </Stack>
        </Stack>
      </Card>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 탭 (목업 그대로) — 경로·테스트·계약은 API가 없어 비활성.
          Tab의 비활성 판정은 aria-disabled 속성 기반이므로 속성으로 전달한다. */}
      <TabList value={tab} onChange={(v) => setTab(v as TabKey)}>
        {(Object.keys(TAB_LABELS) as TabKey[]).map((key) => {
          const disabled = key === 'path' || key === 'tests' || key === 'contracts';
          return (
            <Tab
              key={key}
              value={key}
              label={`${TAB_LABELS[key]} ${countFor(tab, key, calls, impact)}`}
                            aria-disabled={disabled || undefined}
            />
          );
        })}
      </TabList>

      {/* 본문 — 탭별 내용. */}
      {tab === 'callers' && (
        <Stack gap={2}>
          <Heading level={2}>호출자 — 이 심볼을 사용하는 곳</Heading>
          {(calls?.callers.length ?? 0) === 0 ? (
            <Text color="secondary">호출자가 없습니다.</Text>
          ) : (
            <Stack gap={2}>
              {calls?.callers.map((c) => (
                <Stack key={c.gid} gap={1}>
                  <Stack direction="horizontal" gap={2} hAlign="end">
                    <Text weight="medium" style={{ fontFamily: "var(--font-mono, monospace)" }}>
                      {formatNodeLabel(c.label)}
                    </Text>
                    <Badge label={c.confidenceTag ?? '—'} />
                  </Stack>
                  {/* 해소 방식(tree-sitter/LSP/계약 매칭) 메타는 서버에 없음 — 비활성+보고. */}
                </Stack>
              ))}
            </Stack>
          )}
          {/* 지시 296·298 규칙 6: 목업 예시 행은 실제 목록이 한 건도 없을 때만 (빈 상태). */}
          {(calls?.callers.length ?? 0) === 0 && (
            <div data-mock="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--spacing-2)' }}>
              {SCREEN28_MOCK_CALLER_ROWS.map((row) => (
                <div
                  key={row.name}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    background: '#f9fafb',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    padding: 'var(--spacing-2) var(--spacing-3)',
                  }}
                >
                  <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <span style={{ color: '#111827', fontSize: '12px', fontFamily: 'var(--font-mono, monospace)' }}>{row.name}</span>
                    <span style={{ color: '#6b7280', fontSize: '11px', fontFamily: 'var(--font-mono, monospace)' }}>{row.meta}</span>
                  </span>
                  <span
                    data-mock="true"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      minWidth: '80px',
                      height: '18px',
                      borderRadius: '9px',
                      background: row.confidence.fill,
                      color: row.confidence.color,
                      fontSize: '9px',
                    }}
                  >
                    {row.confidence.label}
                  </span>
                </div>
              ))}
            </div>
          )}
          {/* 지시 298 (다): 목업 목록 아래 주석 2줄 — 해소 방식 메타가 서버에 없어 항상 목업 그대로. */}
          <span data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN28_MOCK_CALL_CHAIN}</span>
          <span data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN28_MOCK_RESOLVE_NOTE}</span>
        </Stack>
      )}

      {tab === 'callees' && (
        <Stack gap={2}>
          <Heading level={2}>피호출 — 이 심볼이 부르는 곳</Heading>
          {(calls?.callees.length ?? 0) === 0 ? (
            <Text color="secondary">피호출이 없습니다.</Text>
          ) : (
            <Stack gap={2}>
              {calls?.callees.map((c) => (
                <Stack key={c.gid} gap={1}>
                  <Stack direction="horizontal" gap={2} hAlign="end">
                    <Text weight="medium" style={{ fontFamily: "var(--font-mono, monospace)" }}>
                      {formatNodeLabel(c.label)}
                    </Text>
                    <Badge label={c.confidenceTag ?? '—'} />
                  </Stack>
                </Stack>
              ))}
            </Stack>
          )}
        </Stack>
      )}

      {tab === 'impact' && (
        <Stack gap={2}>
          <Heading level={2}>영향 범위 (Blast Radius) — 시그니처 변경 시</Heading>
          {/* 지시 298 (다): 목업 통계 카드 2개 — 깨지는 호출자·영향받는 테스트 수는
              응답에 없어 목업 그대로 (목록 행이 아닌 추가 구조라 평시 표시). */}
          <div style={{ display: 'flex', gap: 'var(--spacing-2)' }}>
            {SCREEN28_MOCK_STATS.map((s) => (
              <div
                key={s.label}
                data-mock="true"
                style={{
                  flex: '1 1 0',
                  background: s.fill,
                  border: `1px solid ${s.border}`,
                  borderRadius: '8px',
                  padding: 'var(--spacing-3)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
              >
                <span style={{ color: s.valueColor, fontSize: '22px', fontWeight: 700 }}>{s.value}</span>
                <span style={{ color: '#92400e', fontSize: '11px' }}>{s.label}</span>
                <span style={{ color: '#9ca3af', fontSize: '10px' }}>{s.note}</span>
              </div>
            ))}
          </div>
          {(impact?.impacted.length ?? 0) === 0 ? (
            <Text color="secondary">영향받는 심볼이 없습니다.</Text>
          ) : (
            <Stack gap={2}>
              {impact?.impacted.map((i) => (
                <Stack key={i.gid} gap={1}>
                  <Stack direction="horizontal" gap={2} hAlign="end">
                    <Text weight="medium" style={{ fontFamily: "var(--font-mono, monospace)" }}>
                      {formatNodeLabel(i.label)}
                    </Text>
                    <Badge label={`깊이 ${i.depth}`} />
                  </Stack>
                </Stack>
              ))}
            </Stack>
          )}
          {/* 지시 298 (다): 목업 크로스레포 계약 줄 — 계약 매칭 API가 없어 목업 그대로. */}
          <div
            data-mock="true"
            style={{
              background: '#f9fafb',
              border: '1px solid #e5e7eb',
              borderRadius: '8px',
              padding: 'var(--spacing-2) var(--spacing-3)',
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
            }}
          >
            <span style={{ color: '#111827', fontSize: '12px', fontWeight: 600 }}>{SCREEN28_MOCK_CONTRACT.title}</span>
            <span style={{ color: '#6b7280', fontSize: '11px' }}>{SCREEN28_MOCK_CONTRACT.meta}</span>
          </div>
          {/* 지시 298 (다): 목업 «변경 Previews (디스크 미변경)» 블록. */}
          <div data-mock="true" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <span style={{ color: '#6b7280', fontSize: '12px', fontWeight: 700 }}>{SCREEN28_MOCK_PREVIEWS.title}</span>
            {SCREEN28_MOCK_PREVIEWS.lines.map((line) => (
              <span key={line} style={{ color: '#374151', fontSize: '11px' }}>{line}</span>
            ))}
          </div>
        </Stack>
      )}

      {/* 경로·테스트·계약 탭은 선택 불가 — 선택해도 본문 안내만 표시. */}
      {(tab === 'path' || tab === 'tests' || tab === 'contracts') && (
        <Text color="secondary">
          이 탭은 아직 API가 없어 사용할 수 없습니다 (경로 뷰·테스트·계약 매칭은 후속).
        </Text>
      )}

      {/* 지시 298 (다): 목업 하단 «경로 뷰» 카드 — 경로 API가 없어 항상 목업 그대로.
          그래프 그림은 화면에 없어 목업의 원·선을 같은 viewBox 의 svg 한 개로 옮긴다
          (좌표는 목업 값에서 카드 배경 rect 의 x·y(20, 566) 를 뺀 값 — screen-28.ts). */}
      <Card data-testid="path-view-card">
        <Stack gap={2}>
          <span data-mock="true" style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>{SCREEN28_MOCK_PATH_TITLE}</span>
          <div style={{ display: 'flex', gap: 'var(--spacing-3)', alignItems: 'center' }}>
            <svg
              data-mock="true"
              viewBox={SCREEN28_MOCK_PATH_GRAPH.viewBox}
              style={{ flex: '1 1 auto', width: '100%', maxHeight: '176px' }}
              aria-label="경로 뷰 그래프 (목 자료)"
              role="img"
            >
              {SCREEN28_MOCK_PATH_GRAPH.edges.map((e) => (
                <g key={`${e.x1}-${e.label}`}>
                  <line
                    x1={e.x1}
                    y1={e.y}
                    x2={e.x2}
                    y2={e.y}
                    stroke={e.stroke}
                    strokeWidth={2}
                    strokeDasharray={e.dash}
                  />
                  <text x={(e.x1 + e.x2) / 2} y={e.y - 10} fill={e.labelColor} fontSize={9} textAnchor="middle">{e.label}</text>
                </g>
              ))}
              {SCREEN28_MOCK_PATH_GRAPH.nodes.map((n) => (
                <g key={n.cx}>
                  <circle cx={n.cx} cy={n.cy} r={n.r} fill={n.fill} />
                  {n.lines.map((line, i) => (
                    <text key={line} x={n.cx} y={n.cy - 4 + i * 10} fill="#ffffff" fontSize={n.fontSize} textAnchor="middle">{line}</text>
                  ))}
                  <text x={n.cx} y={n.cy + 38} fill="#6b7280" fontSize={10} textAnchor="middle">{n.label}</text>
                </g>
              ))}
            </svg>
            <div data-mock="true" style={{ flex: '0 0 300px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
              {SCREEN28_MOCK_PATH_SUMMARY.map((line, i) => (
                <span
                  key={line}
                  style={{
                    color: i === 0 ? '#111827' : i === 3 ? '#9ca3af' : '#6b7280',
                    fontSize: i === 0 ? '12px' : i === 3 ? '10px' : '11px',
                    fontWeight: i === 0 ? 600 : 400,
                  }}
                >
                  {line}
                </span>
              ))}
            </div>
          </div>
        </Stack>
      </Card>
    </Stack>
  );
}

/** 탭 라벨의 건수 — 호출자·피호출·영향 범위는 응답에서, 나머지는 0. */
function countFor(
  tab: TabKey,
  key: TabKey,
  calls: SymbolCallsResponse | null,
  impact: SymbolImpactResponse | null,
): string {
  void tab;
  if (key === 'callers') return String(calls?.callers.length ?? 0);
  if (key === 'callees') return String(calls?.callees.length ?? 0);
  if (key === 'impact') return String(impact?.count ?? 0);
  return '0';
}

export default function CodeGraphPage() {
  return (
    <Suspense
      fallback={
        <Stack gap={4} style={{ padding: '8px 4px' }}>
          <Text color="secondary">불러오는 중…</Text>
        </Stack>
      }
    >
      <CodeGraphContent />
    </Suspense>
  );
}
