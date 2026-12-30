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
  SCREEN10_MOCK_NODE_NOTE,
  SCREEN10_MOCK_ORPHAN_NOTE,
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
        <Stack gap={3}>
          <Stack direction="horizontal" gap={3}>
            {/* 지시 313: 목업 통계 카드 각주 (SCREEN-10 :54·58·66) — 신뢰도·결정/추론·출처 분해는
                주는 API 가 없어 목업 글자 그대로 목 자료로 그린다. «자동 클러스터링 결과»(:62)는 기존 각주(가). */}
            {stat('노드', data.meta.nodeTotal, { note: SCREEN10_MOCK_NODE_NOTE, noteMock: true })}
            {stat('엣지', data.meta.edgeTotal, { note: SCREEN10_MOCK_EDGE_NOTE, noteMock: true })}
            {stat('커뮤니티 (서브시스템)', data.meta.communityCount, { note: '자동 클러스터링 결과' })}
            {stat('고아 노드', data.meta.orphanCount, { note: SCREEN10_MOCK_ORPHAN_NOTE, noteMock: true, warn: true })}
          </Stack>
          <Text data-testid="report-sub-stats" style={{ color: '#6b7280', fontSize: '12px' }}>활성 버킷 {data.meta.bucketCount} · 위키 페이지 {data.meta.wikiCount}</Text>
          <Stack gap={3}>
            <Stack direction="horizontal" gap={3}>
              <Card width={600} padding={6} style={{ minHeight: '196px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
                <Stack gap={2}>
                  <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>핵심 개념</Text>
                  {data.keyConcepts.length === 0 ? (<Text style={{ color: '#9ca3af', fontSize: '12px' }}>데이터 없음</Text>) : (<Stack gap={2}>{data.keyConcepts.map((c, i) => (<Text key={i} style={{ color: '#111827', fontSize: '13px', lineHeight: '32px' }}>{c}</Text>))}</Stack>)}
                </Stack>
              </Card>
              <Card width={376} padding={6} style={{ minHeight: '196px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
                <Stack gap={2}>
                  <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>서브시스템 (커뮤니티)</Text>
                  {data.subsystems.length === 0 ? (<Text style={{ color: '#9ca3af', fontSize: '12px' }}>데이터 없음</Text>) : (<Stack gap={2}>{data.subsystems.map((sys, i) => (<Stack key={i} direction="horizontal" gap={2} style={{ alignItems: 'center', lineHeight: '32px' }}><Stack style={{ width: '10px', height: '10px', borderRadius: '50%', background: ['#2563eb', '#10b981', '#8b5cf6', '#f59e0b'][i % 4], flex: '0 0 10px' }} /><Text style={{ color: '#111827', fontSize: '13px' }}>{sys}</Text></Stack>))}</Stack>)}
                </Stack>
              </Card>
            </Stack>
            <Stack direction="horizontal" gap={3}>
              <Card width={600} padding={6} style={{ minHeight: '196px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
                <Stack gap={2}>
                  <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>놀라운 연결 — 예상 밖의 크로스 링크</Text>
                  {data.surprisingLinks.length === 0 ? (<Text style={{ color: '#9ca3af', fontSize: '12px' }}>데이터 없음</Text>) : (<Stack gap={2}>{data.surprisingLinks.map((l, i) => (<Text key={i} style={{ color: '#111827', fontSize: '13px', lineHeight: '32px' }}>{l}</Text>))}</Stack>)}
                </Stack>
              </Card>
              <Card width={376} padding={6} style={{ minHeight: '196px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
                <Stack gap={2}>
                  <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>추천 질문</Text>
                  <Text style={{ color: '#9ca3af', fontSize: '11px' }}>이 그래프가 답할 수 있는 질의</Text>
                  {data.questions.length === 0 ? (<Text style={{ color: '#9ca3af', fontSize: '12px' }}>추천 질문은 아직 지원하지 않습니다</Text>) : (<Stack gap={2}>{data.questions.map((q, i) => (<Text key={i} style={{ color: '#2563eb', fontSize: '13px' }}>· {q}</Text>))}</Stack>)}
                </Stack>
              </Card>
            </Stack>
          </Stack>
          <Card width={988} padding={6} style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '16px 24px' }}>
            <Stack direction="horizontal" gap={3} hAlign="between" style={{ alignItems: 'center' }}>
              <Stack gap={1}>
                <Text style={{ color: '#1d4ed8', fontSize: '12px', fontWeight: 600 }}>리포트는 그래프의 파생물입니다 — 그래프 갱신 시 자동 재생성되며 편집하지 않습니다 (P1)</Text>
                {data.meta.note && (<Text style={{ color: '#1e40af', fontSize: '11px' }}>{data.meta.note}</Text>)}
                {/* 지시 313 (다): 목업 안내 카드 줄2 (SCREEN-10 :136) — 정적 문구, 목업 글자 그대로. */}
                <Text data-mock="true" style={{ color: '#1e40af', fontSize: '11px' }}>{SCREEN10_MOCK_EXPORT_NOTE}</Text>
              </Stack>
              <Button label="GRAPH_REPORT.md 내보내기" style={{ height: '30px', background: '#2563eb', color: '#ffffff', fontSize: '12px', borderRadius: '6px', border: 'none', padding: '0 16px', whiteSpace: 'nowrap' }} clickAction={handleExport} />
            </Stack>
          </Card>
        </Stack>
      )}
    </Stack>
  );
}
