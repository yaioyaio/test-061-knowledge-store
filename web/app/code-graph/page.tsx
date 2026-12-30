'use client';

/**
 * 코드 그래프 뷰 화면 (화면 28) — 심볼 · 호출 · 영향 범위.
 * 규격: 목업 SCREEN-28-CODE-GRAPH, API 명세 §4.4.
 * 지시 36 (B): 대응 API — GET /code/symbols/{gid}/calls (호출자·피호출),
 * GET /code/symbols/{gid}/impact (영향 범위).
 * 진입: 쿼리 파라미터 ?gid= 로 심볼을 지정한다 — 노드 상세의 '코드 그래프 보기'
 * 버튼이 그 경로로 보낸다 (지시 38 G6). 유형 판정 기준은 없어 유형 조건 없이 링크한다.
 * 지시 331: 배치 보정 — gid 없으면 목업 화면 전체를 목 자료로 그린다(서버 요청
 * 없음), 머리 카드는 목업 배치(왼쪽 이름·메타, 가운데 알약·건수, 오른쪽 단추),
 * 탭은 알약 단추 여섯, 본문은 호출자·영향 범위 두 카드 나란히, 경로 뷰 폭 통일.
 */

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Badge,
  Card,
  Stack,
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
  SCREEN28_MOCK_HEADER,
  SCREEN28_MOCK_TABS,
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

/** 본문 카드 공통 (목업: 흰 바탕 · 테두리 #d1d5db · 반지름 10). */
const PANEL_STYLE = {
  background: '#ffffff',
  border: '1px solid #d1d5db',
  borderRadius: '10px',
  padding: '24px',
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

  // 지시 331 1: gid 가 없으면 목업 화면 전체를 목 자료로 그린다 — 서버 요청 없음.
  // 지시 352 화면 28 항목 1·3: 지시 349 의 4·5·6 보정과 같은 값을 이 분기에도 넣는다
  // (비교 그림은 gid 없는 화면이 찍힘) — 카드 사이 18px, 머리 카드 «16px 24px».
  if (!gid) {
    return (
      <Stack gap={4} style={{ padding: '8px 4px', background: '#eef1f5', gap: '18px' }}>
        {/* 머리 카드 (목업 :10-20 — 흰 카드 1240×76 rx10). 지시 352 항목 1: 패딩
            «16px 24px» — 높이 73px (목업). 지시 356 항목 1: 세로 14px — 카드
            높이 73→목업 대로 (머리 카드 +4px 쌓인 것 반영). */}
        <div data-mock="true" style={{ ...PANEL_STYLE, padding: '14px 24px', display: 'flex', alignItems: 'center', gap: '16px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
            {/* 지시 352 화면 28 항목 3: 이름과 «Symbol · 코드 / 프로젝트 버킷» 사이
                36px (목업 «Symbol» x=240). */}
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '36px' }}>
              <span style={{ color: '#111827', fontSize: '17px', fontWeight: 700, fontFamily: 'var(--font-mono, monospace)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {SCREEN28_MOCK_HEADER.symbolName}
              </span>
              <span style={{ color: '#6b7280', fontSize: '12px', flexShrink: 0 }}>{SCREEN28_MOCK_HEADER.symbolKindBucket}</span>
            </div>
            <span style={{ color: '#6b7280', fontSize: '12px', fontFamily: 'var(--font-mono, monospace)' }}>{SCREEN28_MOCK_SOURCE_META}</span>
          </div>
          {/* 지시 352 화면 28 항목 3: 가운데 묶음 왼쪽 여백 16px — 목업 «EXTRACTED»
              알약 x=560 위치. 지시 356 항목 2: 간격 12px, 왼쪽 여백 26px (알약
              x=550→560). 지시 370 화면 28 항목 1: 묶음을 14px 내림 (알약·건수
              줄이 첫째·둘째 줄 사이 가운데가 아니라 둘째 줄 높이에 오게 — 목업
              알약 y=112). 심볼 분기(아래)도 같은 값. */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0, marginLeft: '26px', position: 'relative', top: '14px' }}>
            <span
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
            <span data-mock="true" style={{ color: '#6b7280', fontSize: '11px' }}>{SCREEN28_MOCK_HEADER.countLine}</span>
          </div>
          <div style={{ display: 'flex', gap: '8px', marginLeft: 'auto', flexShrink: 0 }}>
            <button type="button" style={{ width: '100px', height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', cursor: 'pointer' }}>소스 보기</button>
            <button type="button" style={{ width: '92px', height: '30px', background: '#2563eb', border: 'none', borderRadius: '6px', color: '#ffffff', fontSize: '12px', cursor: 'pointer' }}>영향 분석</button>
          </div>
        </div>
        {/* 탭 줄 (목업 :22-34 — 흰 카드 안 알약 단추 여섯, 고른 것 #111827 흰 글자). */}
        <div data-mock="true" style={{ ...PANEL_STYLE, padding: '8px 12px', display: 'flex', gap: '8px' }}>
          {SCREEN28_MOCK_TABS.map((t, i) => (
            <button
              key={t.label}
              type="button"
              style={{
                minWidth: t.width,
                height: '24px',
                borderRadius: '6px',
                fontSize: '11px',
                cursor: 'pointer',
                background: i === 0 ? '#111827' : '#f9fafb',
                border: i === 0 ? 'none' : '1px solid #d1d5db',
                color: i === 0 ? '#ffffff' : '#374151',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        {/* 본문 두 카드 (목업 :36-72 — 왼쪽 호출자 600, 오른쪽 영향 범위 620).
            지시 352 화면 28 항목 2: 두 카드를 같은 높이로 (stretch) — 목업 아래
            변 둘 다 y=548~549. */}
        <div style={{ display: 'flex', gap: '20px', alignItems: 'stretch' }}>
          {/* 지시 352 항목 2: 왼쪽 카드 — 지시 356 항목 1: 세로 패딩 «16px 24px
              12px» (카드 8px 낮아짐, 제목 4px 위로). */}
          <div data-mock="true" style={{ ...PANEL_STYLE, padding: '16px 24px 12px', flex: '0 0 600px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <span style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>호출자 — 이 심볼을 사용하는 곳</span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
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
                    // 지시 352 항목 2: 행 높이 64px, 글자 x=64 (목업).
                    padding: '13px 20px',
                  }}
                >
                  <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <span style={{ color: '#111827', fontSize: '12px', fontFamily: 'var(--font-mono, monospace)' }}>{row.name}</span>
                    <span style={{ color: '#6b7280', fontSize: '11px', fontFamily: 'var(--font-mono, monospace)' }}>{row.meta}</span>
                  </span>
                  <span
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
            {/* 지시 352 화면 28 항목 2: 주석 두 줄 위 여백 4px (목업 간격). 지시 361
                화면 28 항목 2: 첫 주석만 위 12px (목업 «호출 체인» y=504 — 셋째
                상자 아래 변 476 에서 28px), 둘째는 그대로. */}
            <span style={{ color: '#9ca3af', fontSize: '11px', marginTop: '12px' }}>{SCREEN28_MOCK_CALL_CHAIN}</span>
            <span style={{ color: '#9ca3af', fontSize: '11px', marginTop: '4px' }}>{SCREEN28_MOCK_RESOLVE_NOTE}</span>
          </div>
          {/* 지시 352 항목 2: 오른쪽 카드 — 간격 12px. 지시 361 항목 1: 패딩
              «16px 24px 12px» (제목이 왼쪽 카드와 같은 높이 — 목업 둘 다 247).
              지시 370 화면 28 항목 3: 오른쪽 여백 40px — 숫자 칸·계약 상자가
              카드 오른쪽 변(1260)에서 40px 안쪽(폭 556)에 오게. 심볼 분기도 같은 값. */}
          <div data-mock="true" style={{ ...PANEL_STYLE, padding: '16px 40px 12px 24px', flex: '1 1 auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <span style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>영향 범위 (Blast Radius) — 시그니처 변경 시</span>
            <div style={{ display: 'flex', gap: '16px' }}>
              {SCREEN28_MOCK_STATS.map((s) => (
                <div
                  key={s.label}
                  style={{
                    flex: '1 1 0',
                    background: s.fill,
                    border: `1px solid ${s.border}`,
                    borderRadius: '8px',
                    // 지시 361 화면 28 항목 1: 위 여백 4px (숫자가 상자 위 변에서
                    // 21px — 목업 19px±). 아래 12px.
                    padding: '4px 16px 12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '2px',
                  }}
                >
                  <span style={{ color: s.valueColor, fontSize: '22px', fontWeight: 700 }}>{s.value}</span>
                  <span style={{ color: '#92400e', fontSize: '11px' }}>{s.label}</span>
                  {/* 지시 361 항목 1: 주석 줄 위 여백 4px (상자 높이 86 — 목업 88±). */}
                  <span style={{ color: '#9ca3af', fontSize: '10px', marginTop: '4px' }}>{s.note}</span>
                </div>
              ))}
            </div>
            {/* 지시 352 화면 28 항목 2: 크로스레포 계약 상자 높이 64px (목업) —
                패딩 «14px 20px». */}
            <div
              style={{
                background: '#f9fafb',
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
                padding: '14px 20px',
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
              }}
            >
              <span style={{ color: '#111827', fontSize: '12px', fontWeight: 600 }}>{SCREEN28_MOCK_CONTRACT.title}</span>
              <span style={{ color: '#6b7280', fontSize: '11px' }}>{SCREEN28_MOCK_CONTRACT.meta}</span>
            </div>
            {/* 지시 361 화면 28 항목 1: 변경 Previews 묶음 — 간격 4px, 위 여백 8px
                (목업 제목 464, 세 줄 20px 간격). */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '8px' }}>
              <span style={{ color: '#6b7280', fontSize: '12px', fontWeight: 700 }}>{SCREEN28_MOCK_PREVIEWS.title}</span>
              {SCREEN28_MOCK_PREVIEWS.lines.map((line) => (
                <span key={line} style={{ color: '#374151', fontSize: '11px' }}>{line}</span>
              ))}
            </div>
          </div>
        </div>
        {/* 경로 뷰 카드 (지시 331 6 — 폭은 위 카드들과 맞추고 내용은 목업 그대로). */}
        <PathViewCard />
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

  // 머리 카드의 심볼 이름 — 실제 라벨이 있는 호출 응답은 없고 gid 뿐이라
  // (지시 331 2) 라벨을 못 얻으면 gid 의 마지막 마디를 쓴다. 긴 gid 는 카드 폭을
  // 넘기지 않게 생략 부호로 자른다.
  const headerName = gid.split(':').pop() || gid;

  return (
    // 지시 349 화면 28 항목 4: 카드 사이 18px (목업) — 기본 간격 20px 를 덮는다.
    <Stack gap={4} style={{ padding: '8px 4px', gap: '18px' }}>
      {/* 심볼 헤더 (지시 331 2 — 목업 :10-20 배치: 왼쪽 이름·메타, 가운데 알약·건수,
          오른쪽 단추 둘 세로 가운데). 지시 399 화면 28: 패딩 «14px 24px» — gid 없는
          갈래(:114)·목업 카드 높이 76 과 같은 값 (기존 «16px 24px» → 높이 80,
          비교 문서 «머리 카드 80 → 76»). */}
      <Card style={{ ...PANEL_STYLE, padding: '14px 24px' }}>
        <Stack direction="horizontal" gap={3} style={{ alignItems: 'center' }}>
          <Stack gap={1} style={{ minWidth: 0 }}>
            {/* 지시 349 화면 28 항목 6: 이름과 «Symbol · 코드 / 프로젝트 버킷» 사이
                36px — 목업 «Symbol» x=240 위치. */}
            <Stack direction="horizontal" style={{ alignItems: 'baseline', gap: '36px' }}>
              <Text
                style={{ color: '#111827', fontSize: '17px', fontWeight: 700, fontFamily: 'var(--font-mono, monospace)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {headerName}
              </Text>
              <Text style={{ color: '#6b7280', fontSize: '12px', flexShrink: 0 }}>
                Symbol · 코드 / 프로젝트 버킷
              </Text>
            </Stack>
            {/* 지시 298 (다): 목업 소스 메타줄 — 파일 위치·인덱스·갱신 시각은 API에 없다. */}
            <span data-mock="true" style={{ color: '#6b7280', fontSize: '12px', fontFamily: 'var(--font-mono, monospace)' }}>
              {SCREEN28_MOCK_SOURCE_META}
            </span>
          </Stack>
          {/* 지시 349 화면 28 항목 6: 가운데 묶음 왼쪽 여백 16px — 목업 «EXTRACTED»
              알약 x=560 위치. 지시 356 항목 2: 26px (머리 카드와 같은 값으로).
              지시 370 화면 28 항목 1: 목 자료 분기와 같은 내림 14px. 지시 399:
              머리 카드 패딩을 16→14 로 맞춰도 내림은 양 갈래 같은 14 유지
              (알약·건수 묶음의 카드 기준 위치는 지시 370 값 그대로). */}
          <Stack direction="horizontal" gap={2} style={{ alignItems: 'center', flexShrink: 0, marginLeft: '26px', position: 'relative', top: '14px' }}>
            {/* 지시 298 (다): 목업 신뢰도 알약 — 심볼 응답에 없다. */}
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
            <Text style={{ color: '#6b7280', fontSize: '11px', flexShrink: 0 }}>
              호출자 {calls?.callers.length ?? 0} · 피호출 {calls?.callees.length ?? 0}
            </Text>
            {/* 지시 298 (다): 목업 «· 크로스레포 계약 1» — 계약 수 API 없음. */}
            <span data-mock="true" style={{ color: '#6b7280', fontSize: '11px', flexShrink: 0 }}>
              {SCREEN28_MOCK_CONTRACT_COUNT}
            </span>
          </Stack>
          <Stack direction="horizontal" gap={2} style={{ marginLeft: 'auto', flexShrink: 0 }}>
            {/* 소스 보기 — 소스 코드 조회 API가 없어 비활성 (목업 요소, API 없음).
                지시 399 화면 28: gid 없는 갈래(:150)와 같은 크기·모양 (너비 100·
                높이 30·글 12px·테두리·둥근 6px) — 비활성이라 색만 흐리게
                (배경 #f9fafb·글 #9ca3af). 비교 문서 «너비 −24px, 모양 다름». */}
            <button type="button" disabled aria-disabled="true" style={{ width: '100px', height: '30px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', color: '#9ca3af', fontSize: '12px', cursor: 'not-allowed' }}>소스 보기</button>
            {/* 지시 298 (나): «영향 분석» — 영향 범위 API가 이미 있어 영향 범위 탭으로
                전환하는 실제 동작. 지시 399: gid 없는 갈래(:151)와 같은 크기·모양
                (너비 92·높이 30·글 12px·둥근 6px) — 기존 동작 그대로. */}
            <button type="button" onClick={() => setTab('impact')} style={{ width: '92px', height: '30px', background: '#2563eb', border: 'none', borderRadius: '6px', color: '#ffffff', fontSize: '12px', cursor: 'pointer' }}>영향 분석</button>
          </Stack>
        </Stack>
      </Card>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 탭 (지시 331 3 — 목업 :22-34 알약 단추 모양). 고르기·비활성 판정·aria 는
          기존 그대로, 모양과 글자 꼴(괄호 안 수)만 목업대로. 실제 값이 있는 탭은
          실제 수, 없는 탭(경로·테스트·계약)은 목업 수 (data-mock).
          지시 356 화면 28 항목 3: 부품의 «고른 탭 밑줄»이 알약 아래 검은 띠로
          삐져나와 보여 — 부품 속성으로 끌 수 없어 같은 모양의 직접 tablist 버튼으로
          그린다 (height 24, 폭은 목업 SCREEN28_MOCK_TABS 값). 탭 고르기·비활성
          판정·aria 는 그대로. 지시 399 화면 28: 탭 줄 자체 값은 gid 없는 갈래(:156
          «8px 12px», 단추 24)와 이미 같아 그대로 — 비교 문서 «탭 줄 +6» 은 머리
          카드가 4px taller 로 밀린 연쇄 효과라 머리 카드만 고쳐 해결된다. */}
      <div
        role="tablist"
        aria-label="심볼 탭"
        style={{ ...PANEL_STYLE, padding: '8px 12px', gap: '8px', display: 'flex' }}
      >
        {(Object.keys(TAB_LABELS) as TabKey[]).map((key) => {
          const disabled = key === 'path' || key === 'tests' || key === 'contracts';
          const count = countFor(key, calls, impact);
          const mockCount = count === null;
          const label = count === null
            ? SCREEN28_MOCK_TABS.find((t) => t.key === key)?.label ?? TAB_LABELS[key]
            : `${TAB_LABELS[key]} (${count})`;
          const width = SCREEN28_MOCK_TABS.find((t) => t.key === key)?.width;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              aria-disabled={disabled || undefined}
              data-mock={mockCount ? 'true' : undefined}
              disabled={disabled}
              onClick={() => { if (!disabled) setTab(key); }}
              style={
                tab === key
                  ? { minWidth: width, height: '24px', background: '#111827', color: '#ffffff', borderRadius: '6px', border: 'none', fontSize: '11px' }
                  : { minWidth: width, height: '24px', background: '#f9fafb', color: '#374151', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '11px' }
              }
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* 본문 — 지시 331 4: 호출자 탭(처음 상태)은 왼쪽 «호출자» 카드(600)와 오른쪽
          «영향 범위» 카드(620)가 나란히. 다른 탭은 기존 동작 유지 + 같은 왼쪽
          카드 자리에 그린다. */}
      {tab === 'callers' ? (
        /* 지시 349 화면 28 항목 5: 두 카드를 같은 높이로 (stretch) — 목업 둘 다 548. */
        <div style={{ display: 'flex', gap: '20px', alignItems: 'stretch' }}>
          {/* 왼쪽: 호출자 카드 (목업 :36-54). 지시 349 항목 5: 카드 안 간격 8px.
              지시 399 화면 28: 패딩 «16px 24px 12px» — gid 없는 갈래(:181)와 같은
              값 (제목이 카드 위에서 32px, 목업). 비교 문서 «안쪽 위 여백 35 → 32». */}
          <div style={{ ...PANEL_STYLE, padding: '16px 24px 12px', flex: '0 0 600px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <span style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>호출자 — 이 심볼을 사용하는 곳</span>
            {/* 지시 331 5: 예시 행을 그릴 때는 «호출자가 없습니다.» 를 그리지 않는다. */}
            {(calls?.callers.length ?? 0) > 0 && (
              <Stack gap={2}>
                {calls?.callers.map((c) => (
                  <Stack key={c.gid} gap={1}>
                    <Stack direction="horizontal" gap={2} style={{ alignItems: 'baseline' }}>
                      <Text weight="medium" style={{ fontFamily: 'var(--font-mono, monospace)' }}>
                        {formatNodeLabel(c.label)}
                      </Text>
                      <Badge label={c.confidenceTag ?? '—'} />
                    </Stack>
                    {/* 해소 방식(tree-sitter/LSP/계약 매칭) 메타는 서버에 없음 — 비활성+보고. */}
                  </Stack>
                ))}
              </Stack>
            )}
            {/* 지시 296·298·331 규칙 6: 목업 예시 행은 실제 목록이 한 건도 없을 때만
                (빈 상태) — 그땐 위 «호출자가 없습니다.» 도 그리지 않는다. */}
            {(calls?.callers.length ?? 0) === 0 && (
              <div data-mock="true" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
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
                      // 지시 349 화면 28 항목 5: 행 높이 64px, 글자 x=64 (목업).
                      padding: '13px 20px',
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
            {/* 지시 298 (다): 목업 목록 아래 주석 2줄 — 해소 방식 메타가 서버에 없어 항상 목업 그대로.
                지시 349 화면 28 항목 5: 주석 첫 줄 위 여백 12px (목업 간격 72px). */}
            <span data-mock="true" style={{ color: '#9ca3af', fontSize: '11px', marginTop: '12px' }}>{SCREEN28_MOCK_CALL_CHAIN}</span>
            <span data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN28_MOCK_RESOLVE_NOTE}</span>
          </div>
          {/* 오른쪽: 영향 범위 카드 (목업 :56-72) — 수치는 영향 범위 응답이 있으면
              실제, 없으면 목업 값 (data-mock). 지시 349 항목 5: 카드 안 간격 12px.
              지시 370 화면 28 항목 3: 목 자료 분기와 같은 여백 «16px 40px 12px 24px».
              지시 399: 카드 안 위 여백 «16px…» — 지시 370 값이 이미 같은 값이라
              그대로 (비교 문서 «안쪽 위 여백»은 호출자 카드만 가리킴). */}
          <div style={{ ...PANEL_STYLE, padding: '16px 40px 12px 24px', flex: '1 1 auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <span style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>영향 범위 (Blast Radius) — 시그니처 변경 시</span>
            <div style={{ display: 'flex', gap: '16px' }}>
              {SCREEN28_MOCK_STATS.map((s, i) => {
                // 깨지는 호출자 = 영향 범위 응답의 impacted 수, 영향받는 테스트 = 0인
                // 응답 필드가 없어 목업 값 유지 (지시 331 4).
                const realValue = i === 0 && impact ? String(impact.count) : null;
                return (
                  <div
                    key={s.label}
                    data-mock={realValue === null ? 'true' : undefined}
                    style={{
                      flex: '1 1 0',
                      background: s.fill,
                      border: `1px solid ${s.border}`,
                      borderRadius: '8px',
                      padding: '12px 16px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '2px',
                    }}
                  >
                    <span style={{ color: s.valueColor, fontSize: '22px', fontWeight: 700 }}>{realValue ?? s.value}</span>
                    <span style={{ color: '#92400e', fontSize: '11px' }}>{s.label}</span>
                    <span style={{ color: '#9ca3af', fontSize: '10px' }}>{s.note}</span>
                  </div>
                );
              })}
            </div>
            {/* 지시 298 (다): 목업 크로스레포 계약 줄 — 계약 매칭 API가 없어 목업 그대로.
                지시 349 화면 28 항목 5: 상자 높이 64px (목업) — 패딩 «14px 20px». */}
            <div
              data-mock="true"
              style={{
                background: '#f9fafb',
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
                padding: '14px 20px',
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
          </div>
        </div>
      ) : (
        /* 다른 탭 — 기존 동작 유지, 같은 왼쪽 카드 자리(600)에 그린다. */
        <div style={{ ...PANEL_STYLE, flex: '0 0 600px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {tab === 'callees' && (
            <>
              <span style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>피호출 — 이 심볼이 부르는 곳</span>
              {(calls?.callees.length ?? 0) === 0 ? (
                <Text color="secondary">피호출이 없습니다.</Text>
              ) : (
                <Stack gap={2}>
                  {calls?.callees.map((c) => (
                    <Stack key={c.gid} gap={1}>
                      <Stack direction="horizontal" gap={2} style={{ alignItems: 'baseline' }}>
                        <Text weight="medium" style={{ fontFamily: 'var(--font-mono, monospace)' }}>
                          {formatNodeLabel(c.label)}
                        </Text>
                        <Badge label={c.confidenceTag ?? '—'} />
                      </Stack>
                    </Stack>
                  ))}
                </Stack>
              )}
            </>
          )}
          {tab === 'impact' && (
            <>
              <span style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>영향 범위 (Blast Radius) — 시그니처 변경 시</span>
              <div style={{ display: 'flex', gap: '16px' }}>
                {SCREEN28_MOCK_STATS.map((s, i) => {
                  const realValue = i === 0 && impact ? String(impact.count) : null;
                  return (
                    <div
                      key={s.label}
                      data-mock={realValue === null ? 'true' : undefined}
                      style={{
                        flex: '1 1 0',
                        background: s.fill,
                        border: `1px solid ${s.border}`,
                        borderRadius: '8px',
                        padding: '12px 16px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '2px',
                      }}
                    >
                      <span style={{ color: s.valueColor, fontSize: '22px', fontWeight: 700 }}>{realValue ?? s.value}</span>
                      <span style={{ color: '#92400e', fontSize: '11px' }}>{s.label}</span>
                      <span style={{ color: '#9ca3af', fontSize: '10px' }}>{s.note}</span>
                    </div>
                  );
                })}
              </div>
              {(impact?.impacted.length ?? 0) === 0 ? (
                <Text color="secondary">영향받는 심볼이 없습니다.</Text>
              ) : (
                <Stack gap={2}>
                  {impact?.impacted.map((i) => (
                    <Stack key={i.gid} gap={1}>
                      <Stack direction="horizontal" gap={2} style={{ alignItems: 'baseline' }}>
                        <Text weight="medium" style={{ fontFamily: 'var(--font-mono, monospace)' }}>
                          {formatNodeLabel(i.label)}
                        </Text>
                        <Badge label={`깊이 ${i.depth}`} />
                      </Stack>
                    </Stack>
                  ))}
                </Stack>
              )}
              <div
                data-mock="true"
                style={{
                  background: '#f9fafb',
                  border: '1px solid #e5e7eb',
                  borderRadius: '8px',
                  padding: '8px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
              >
                <span style={{ color: '#111827', fontSize: '12px', fontWeight: 600 }}>{SCREEN28_MOCK_CONTRACT.title}</span>
                <span style={{ color: '#6b7280', fontSize: '11px' }}>{SCREEN28_MOCK_CONTRACT.meta}</span>
              </div>
              <div data-mock="true" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <span style={{ color: '#6b7280', fontSize: '12px', fontWeight: 700 }}>{SCREEN28_MOCK_PREVIEWS.title}</span>
                {SCREEN28_MOCK_PREVIEWS.lines.map((line) => (
                  <span key={line} style={{ color: '#374151', fontSize: '11px' }}>{line}</span>
                ))}
              </div>
            </>
          )}
          {/* 경로·테스트·계약 탭은 선택 불가 — 선택해도 본문 안내만 표시. */}
          {(tab === 'path' || tab === 'tests' || tab === 'contracts') && (
            <Text color="secondary">
              이 탭은 아직 API가 없어 사용할 수 없습니다 (경로 뷰·테스트·계약 매칭은 후속).
            </Text>
          )}
        </div>
      )}

      {/* 지시 298 (다)·331 6: 목업 하단 «경로 뷰» 카드 — 폭은 위 카드들과 Same. */}
      <PathViewCard />
    </Stack>
  );
}

/** 탭 라벨의 건수 — 호출자·피호출·영향 범위는 응답에서, 없는 탭은 null(목업 수). */
function countFor(
  key: TabKey,
  calls: SymbolCallsResponse | null,
  impact: SymbolImpactResponse | null,
): string | null {
  if (key === 'callers') return String(calls?.callers.length ?? 0);
  if (key === 'callees') return String(calls?.callees.length ?? 0);
  if (key === 'impact') return String(impact?.count ?? 0);
  return null;
}

/** 하단 «경로 뷰» 카드 (지시 298 (다) — 경로 API가 없어 항상 목업 그대로).
 * 그래프 그림은 화면에 없어 목업의 원·선을 같은 viewBox 의 svg 한 개로 옮긴다
 * (좌표는 목업 값에서 카드 배경 rect 의 x·y(20, 566) 를 뺀 값 — screen-28.ts). */
function PathViewCard() {
  // 지시 356 화면 28 항목 1: 위 여백 «16px 24px 32px» — 제목이 위 변에서 25px
  // (목업), 카드 높이는 그대로.
  return (
    <Card data-testid="path-view-card" style={{ ...PANEL_STYLE, padding: '16px 24px 32px' }}>
      <Stack gap={2}>
        <span data-mock="true" style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>{SCREEN28_MOCK_PATH_TITLE}</span>
        {/* 지시 349 화면 28 항목 1: 그림은 실제 크기(716×92)로 — viewBox 와 같은
            폭이라 줄어 들지 않는다. 요약 묶음과의 간격 0. */}
        <div style={{ display: 'flex', gap: 0, alignItems: 'center' }}>
          <svg
            data-mock="true"
            viewBox={SCREEN28_MOCK_PATH_GRAPH.viewBox}
            style={{ flex: '0 0 716px', width: '716px', height: '92px' }}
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
          {/* 지시 349 화면 28 항목 2: 요약 묶음 — 남은 폭을 쓰고 줄바꿈 없이 한 줄
              (넷째 줄 «…갱신 보장» 접힘 해제). 그림(716) 오른쪽 x=760 에서 시작.
              지시 370 화면 28 항목 2: 묶음 간격 5px + 넷째 줄만 위 여백 6px
              (넷째 줄 684→693 — 목업 y=697). 지시 375 화면 28 항목 1: 묶음을
              아래로 9px (position relative — 가운데 맞춤 때문에 marginTop 은
              절반만 움직여 쓰지 않는다). 양 분기共用 부품이라 같은 값. */}
          <div data-mock="true" style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '5px', position: 'relative', top: '9px' }}>
            {SCREEN28_MOCK_PATH_SUMMARY.map((line, i) => (
              <span
                key={line}
                style={{
                  color: i === 0 ? '#111827' : i === 3 ? '#9ca3af' : '#6b7280',
                  fontSize: i === 0 ? '12px' : i === 3 ? '10px' : '11px',
                  fontWeight: i === 0 ? 600 : 400,
                  whiteSpace: 'nowrap',
                  marginTop: i === 3 ? '6px' : '0px',
                }}
              >
                {line}
              </span>
            ))}
          </div>
        </div>
      </Stack>
    </Card>
  );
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
