'use client';

/**
 * 리포트 화면 (화면 10) — 그래프 리포트 대시보드.
 * 규격: 목업 SCREEN-10-GRAPH-REPORT, API 명세 §4.4.
 * 핵심 개념·서브시스템·놀라운 연결·추천 질문 (R-VIS-5, 부록 C N18 선택).
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Stack, Text } from '@astryxdesign/core';
import { Card } from '@astryxdesign/core/Card';
import { ScreenHeader } from '@/src/components/bucket-screen';
import { report, ReportResponse, ApiError } from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';
import { buildReportMarkdown } from '@/src/lib/report-md';
import { formatCount } from '@/src/lib/bucket-graph-counts';
import {
  SCREEN10_MOCK_EDGE_NOTE,
  SCREEN10_MOCK_EXPORT_NOTE,
  SCREEN10_MOCK_KEY_BARS,
  SCREEN10_MOCK_KEY_CONCEPTS,
  SCREEN10_MOCK_KEY_COUNTS,
  SCREEN10_MOCK_LOW_CONF_NOTE,
  SCREEN10_MOCK_NODE_NOTE,
  SCREEN10_MOCK_ORPHAN_NOTE,
  SCREEN10_MOCK_QUESTIONS,
  SCREEN10_MOCK_SUBSYSTEMS,
  SCREEN10_MOCK_SURPRISES,
} from '@/src/lib/mock/screen-10';

export default function ReportPage() {
  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    report
      .get()
      .then((res) => {
        // 지시 52 — 응답이 객체가 아니면 빈 구조로 정규화돼 온다.
        // 칸이 하나도 없는 `{}` 는 '값이 없다'이므로 안내를 찍는다.
        if (!res) {
          setError('리포트를 불러오지 못했습니다.');
          return;
        }
        setData(res);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '리포트를 불러오지 못했습니다.'));
        }
      })
      .finally(() => setLoading(false));
  }, [router]);

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  const stat = (label: string, value: number | null | undefined, opts?: { note?: string; noteMock?: boolean; warn?: boolean }) => (
    <Card width={238} padding={5} style={{ height: '84px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '10px 20px' }}>
      <Stack gap={0}>
        <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, lineHeight: '16px' }}>{label}</Text>
        <Text style={{ color: opts?.warn && typeof value === 'number' && value > 0 ? '#b45309' : '#111827', fontSize: '24px', fontWeight: 700, lineHeight: '28px' }}>{typeof value === 'number' ? formatCount(value) : '—'}</Text>
        {/* 지시 313: 목업 통계 카드 각주 — «자동 클러스터링 결과»는 기존 실제 각주,
            노드·엣지·고아 노드 각주는 분해 값이 없어 목 자료다 (data-mock). */}
        {opts?.note && (<Text data-mock={opts.noteMock ? 'true' : undefined} style={{ color: '#9ca3af', fontSize: '10px', lineHeight: '14px' }}>{opts.note}</Text>)}
      </Stack>
    </Card>
  );
  function handleExport() { if (!data) return; const url = URL.createObjectURL(new Blob([buildReportMarkdown(data)], { type: 'text/markdown;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = 'GRAPH_REPORT.md'; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url); }
  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <ScreenHeader title="그래프 리포트 대시보드" subtitle="핵심 개념 · 서브시스템 · 놀라운 연결 · 추천 질문 (R-VIS-5) — 그래프가 실제로 무엇을 알게 됐는지 요약" />
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      {data && (
        <Stack style={{ gap: '16px' }}>
          <Stack direction="horizontal" gap={3}>
            {/* 지시 313: 목업 통계 카드 각주 (SCREEN-10 :54·58·66) — 신뢰도·결정/추론·출처 분해는
                주는 API 가 없어 목업 글자 그대로 목 자료로 그린다. «자동 클러스터링 결과»(:62)는 기존 각주(가). */}
            {stat('노드', data.meta.nodeTotal, { note: SCREEN10_MOCK_NODE_NOTE, noteMock: true })}
            {stat('엣지', data.meta.edgeTotal, { note: SCREEN10_MOCK_EDGE_NOTE, noteMock: true })}
            {stat('커뮤니티 (서브시스템)', data.meta.communityCount, { note: '자동 클러스터링 결과' })}
            {stat('고아 노드', data.meta.orphanCount, { note: SCREEN10_MOCK_ORPHAN_NOTE, noteMock: true, warn: true })}
          </Stack>
          {/* 지시 335 4: 목업에 없는 «활성 버킷 N · 위키 페이지 N» 줄은 내렸다 (아래를 34px 민다). */}
          <Stack style={{ gap: '16px' }}>
            <Stack direction="horizontal" style={{ gap: '16px' }}>
              {/* 지시 335 1: «핵심 개념 — 연결 수 상위» — 제목 줄에 «연결 수» 머리(x+308),
                  행은 이름(284) + 막대 200×8 + 수(오른쪽). 연결 수는 응답에 없어 목업 값
                  (38/31/27/19)을 목 자료로 붙인다. 빈 상태면 예시 행 4개를 목 자료로. */}
              <Card width={600} padding={6} style={{ minHeight: '196px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '11px 24px 24px' }}>
                <Stack gap={0}>
                  <Stack direction="horizontal" style={{ alignItems: 'center', minHeight: '32px' }}>
                    <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700, flex: '0 0 284px' }}>핵심 개념 — 연결 수 상위</Text>
                    <Text style={{ color: '#9ca3af', fontSize: '10px' }}>연결 수</Text>
                  </Stack>
                  {(data.keyConcepts.length === 0 ? SCREEN10_MOCK_KEY_CONCEPTS.map((c, i) => (
                    <Stack key={`mock-kc-${i}`} direction="horizontal" style={{ alignItems: 'center', minHeight: '32px' }}>
                      <Text data-mock="true" style={{ color: '#111827', fontSize: '13px', flex: '0 0 284px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</Text>
                      <Stack data-mock="true" style={{ width: '200px', height: '8px', borderRadius: '4px', background: '#e5e7eb', flex: '0 0 200px', position: 'relative' }}>
                        <Stack style={{ width: `${c.bar}px`, height: '8px', borderRadius: '4px', background: '#2563eb' }} />
                      </Stack>
                      <Text data-mock="true" style={{ color: '#374151', fontSize: '12px', marginLeft: 'auto' }}>{c.count}</Text>
                    </Stack>
                  )) : data.keyConcepts.slice(0, 4).map((c, i) => (
                    <Stack key={i} direction="horizontal" style={{ alignItems: 'center', minHeight: '32px' }}>
                      <Text data-ellipsis style={{ color: '#111827', fontSize: '13px', flex: '0 0 284px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c}</Text>
                      <Stack data-mock="true" style={{ width: '200px', height: '8px', borderRadius: '4px', background: '#e5e7eb', flex: '0 0 200px', position: 'relative' }}>
                        <Stack style={{ width: `${SCREEN10_MOCK_KEY_BARS[i % SCREEN10_MOCK_KEY_BARS.length]}px`, height: '8px', borderRadius: '4px', background: '#2563eb' }} />
                      </Stack>
                      <Text data-mock="true" style={{ color: '#374151', fontSize: '12px', marginLeft: 'auto' }}>{SCREEN10_MOCK_KEY_COUNTS[i % SCREEN10_MOCK_KEY_COUNTS.length]}</Text>
                    </Stack>
                  )))}
                </Stack>
              </Card>
              {/* 지시 335 2: «서브시스템 (커뮤니티)» — «노드»·«내부 엣지» 칸 머리, 행마다
                  색 점(12) + 이름 + 노드 수 + 내부 엣지 수. 수는 응답에 없어 목업 값을 목 자료로.
                  빈 상태면 예시 행 4개를 목 자료로. 지시 335 3: 폭 372. */}
              <Card width={372} padding={6} style={{ minHeight: '196px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '11px 24px 24px' }}>
                <Stack gap={0}>
                  <Stack direction="horizontal" style={{ alignItems: 'center', minHeight: '32px' }}>
                    <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700, flex: '1 1 auto', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>서브시스템 (커뮤니티)</Text>
                    <Text style={{ color: '#9ca3af', fontSize: '10px', flex: '0 0 90px' }}>노드</Text>
                    <Text style={{ color: '#9ca3af', fontSize: '10px', flex: '0 0 76px' }}>내부 엣지</Text>
                  </Stack>
                  {(data.subsystems.length === 0 ? SCREEN10_MOCK_SUBSYSTEMS.map((s, i) => (
                    <Stack key={`mock-sys-${i}`} direction="horizontal" style={{ alignItems: 'center', minHeight: '32px' }}>
                      <Stack data-mock="true" style={{ width: '12px', height: '12px', borderRadius: '50%', background: ['#2563eb', '#10b981', '#8b5cf6', '#f59e0b'][i % 4], flex: '0 0 12px', marginRight: '12px' }} />
                      <Text data-mock="true" style={{ color: '#374151', fontSize: '12px', flex: '1 1 auto', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</Text>
                      <Text data-mock="true" style={{ color: '#374151', fontSize: '12px', flex: '0 0 90px', paddingLeft: '8px' }}>{s.nodes}</Text>
                      <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px', flex: '0 0 76px', paddingLeft: '8px' }}>{s.edges}</Text>
                    </Stack>
                  )) : data.subsystems.map((sys, i) => (
                    <Stack key={i} direction="horizontal" style={{ alignItems: 'center', minHeight: '32px' }}>
                      <Stack style={{ width: '12px', height: '12px', borderRadius: '50%', background: ['#2563eb', '#10b981', '#8b5cf6', '#f59e0b'][i % 4], flex: '0 0 12px', marginRight: '12px' }} />
                      <Text data-ellipsis style={{ color: '#374151', fontSize: '12px', flex: '1 1 auto', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sys}</Text>
                      <Text data-mock="true" style={{ color: '#374151', fontSize: '12px', flex: '0 0 90px', paddingLeft: '8px' }}>{SCREEN10_MOCK_SUBSYSTEMS[i % SCREEN10_MOCK_SUBSYSTEMS.length].nodes}</Text>
                      <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px', flex: '0 0 76px', paddingLeft: '8px' }}>{SCREEN10_MOCK_SUBSYSTEMS[i % SCREEN10_MOCK_SUBSYSTEMS.length].edges}</Text>
                    </Stack>
                  )))}
                </Stack>
              </Card>
            </Stack>
            <Stack direction="horizontal" style={{ gap: '16px' }}>
              {/* 지시 335 6: «놀라운 연결» — 항목마다 두 줄(관계 12px + 설명 11px)과 오른쪽
                  점수 알약 76×20. 실제 항목은 관계 글자만 준다(설명·점수 없음). 빈 상태면
                  목업 예시 3건을 목 자료로 그린다 («데이터 없음»은 쓰지 않는다). */}
              <Card width={600} padding={6} style={{ minHeight: '194px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '12px 24px 8px' }}>
                <Stack gap={0}>
                  <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700, lineHeight: '30px' }}>놀라운 연결 — 예상 밖의 크로스 링크</Text>
                  {data.surprisingLinks.length === 0 ? SCREEN10_MOCK_SURPRISES.map((s, i) => (
                    <Stack key={`mock-sl-${i}`} direction="horizontal" style={{ alignItems: 'center', minHeight: '48px' }}>
                      <Stack gap={0} style={{ flex: '1 1 auto', minWidth: 0 }}>
                        <Text data-mock="true" style={{ color: '#111827', fontSize: '12px', lineHeight: '18px' }}>{s.rel}</Text>
                        <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px', lineHeight: '18px' }}>{s.desc}</Text>
                      </Stack>
                      <Text data-mock="true" style={{ width: '76px', height: '20px', background: '#fffbeb', color: '#b45309', fontSize: '10px', borderRadius: '10px', lineHeight: '20px', textAlign: 'center', flex: '0 0 76px' }}>{s.score}</Text>
                    </Stack>
                  )) : data.surprisingLinks.slice(0, 3).map((l, i) => (
                    <Stack key={i} direction="horizontal" style={{ alignItems: 'center', minHeight: '48px' }}>
                      <Stack gap={0} style={{ flex: '1 1 auto', minWidth: 0 }}>
                        <Text style={{ color: '#111827', fontSize: '12px', lineHeight: '18px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{l}</Text>
                        <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px', lineHeight: '18px' }}>{SCREEN10_MOCK_SURPRISES[i % SCREEN10_MOCK_SURPRISES.length].desc}</Text>
                      </Stack>
                      <Text data-mock="true" style={{ width: '76px', height: '20px', background: '#fffbeb', color: '#b45309', fontSize: '10px', borderRadius: '10px', lineHeight: '20px', textAlign: 'center', flex: '0 0 76px' }}>{SCREEN10_MOCK_SURPRISES[i % SCREEN10_MOCK_SURPRISES.length].score}</Text>
                    </Stack>
                  ))}
                </Stack>
              </Card>
              {/* 지시 335 7: «추천 질문» — 글자 12px·부제 10px(목업), 줄 간격 26px.
                  빈 상태면 목업 예시 4개를 목 자료로 그린다 («추천 질문은 아직…» 문구는 쓰지 않는다). */}
              <Card width={372} padding={6} style={{ minHeight: '194px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '17px 24px 24px' }}>
                <Stack gap={0}>
                  <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700, lineHeight: '20px' }}>추천 질문</Text>
                  <Text style={{ color: '#9ca3af', fontSize: '10px', lineHeight: '16px' }}>이 그래프가 답할 수 있는 질의</Text>
                  <Stack style={{ gap: '10px', marginTop: '12px' }}>
                    {(data.questions.length === 0 ? SCREEN10_MOCK_QUESTIONS.map((q, i) => (
                      <Text key={`mock-q-${i}`} data-mock="true" style={{ color: '#2563eb', fontSize: '12px', lineHeight: '16px', ...(i === 0 ? { maxWidth: '212px', wordBreak: 'keep-all', paddingLeft: '12px', textIndent: '-12px' } : {}) }}>· {q}</Text>
                    )) : data.questions.map((q, i) => (
                      <Text key={i} style={{ color: '#2563eb', fontSize: '12px', lineHeight: '16px' }}>· {q}</Text>
                    )))}
                  </Stack>
                </Stack>
              </Card>
            </Stack>
          </Stack>
          {/* 지시 335 8: 안내 상자 둘째 줄 — meta.note 가 없으면 목업 글자를 목 자료로. 단추 높이는 목업 32. */}
          <Card width={988} padding={6} style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '12px 24px 8px' }}>
            <Stack direction="horizontal" gap={3} hAlign="between" style={{ alignItems: 'center' }}>
              <Stack gap={1}>
                <Text style={{ color: '#1d4ed8', fontSize: '12px', fontWeight: 600 }}>리포트는 그래프의 파생물입니다 — 그래프 갱신 시 자동 재생성되며 편집하지 않습니다 (P1)</Text>
                {data.meta.note
                  ? (<Text style={{ color: '#1e40af', fontSize: '11px' }}>{data.meta.note}</Text>)
                  : (<Text data-mock="true" style={{ color: '#1e40af', fontSize: '11px' }}>{SCREEN10_MOCK_LOW_CONF_NOTE}</Text>)}
                {/* 지시 313 (다): 목업 안내 카드 줄3 (SCREEN-10 :136) — 정적 문구, 목업 글자 그대로. */}
                <Text data-mock="true" style={{ color: '#1e40af', fontSize: '11px' }}>{SCREEN10_MOCK_EXPORT_NOTE}</Text>
              </Stack>
              <Button label="GRAPH_REPORT.md 내보내기" style={{ height: '32px', background: '#2563eb', color: '#ffffff', fontSize: '12px', borderRadius: '6px', border: 'none', padding: '0 16px', whiteSpace: 'nowrap' }} clickAction={handleExport} />
            </Stack>
          </Card>
        </Stack>
      )}
    </Stack>
  );
}
