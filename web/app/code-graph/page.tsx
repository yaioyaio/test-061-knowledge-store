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
      <Stack gap={4} style={{ padding: '20px', background: '#eef1f5', minHeight: '100vh' }}>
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
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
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
          <Text color="secondary" size="xsm">
            호출자 {calls?.callers.length ?? 0} · 피호출 {calls?.callees.length ?? 0}
          </Text>
          {/* 소스 보기 — 소스 코드 조회 API가 없어 비활성 (목업 요소, API 없음). */}
          <Button label="소스 보기" isDisabled />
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
        </Stack>
      )}

      {/* 경로·테스트·계약 탭은 선택 불가 — 선택해도 본문 안내만 표시. */}
      {(tab === 'path' || tab === 'tests' || tab === 'contracts') && (
        <Text color="secondary">
          이 탭은 아직 API가 없어 사용할 수 없습니다 (경로 뷰·테스트·계약 매칭은 후속).
        </Text>
      )}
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
        <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
          <Text color="secondary">불러오는 중…</Text>
        </Stack>
      }
    >
      <CodeGraphContent />
    </Suspense>
  );
}
