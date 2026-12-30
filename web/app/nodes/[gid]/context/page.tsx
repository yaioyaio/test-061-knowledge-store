'use client';

/**
 * 노드 맥락 뷰 화면 (화면 22) — 검수 컨텍스트: 원문 맥락 + 추정 근거.
 * 규격: 목업 SCREEN-22-NODE-CONTEXT, API 명세 §4.4 GET /nodes/{gid}/context.
 * 진입: 검수 큐(06) 행 클릭 (요구사항 348행, NAV-MODEL).
 * 지시 35: 검수 대상 헤더는 검수 큐 항목 컨텍스트(엣지 제목·score)가 없어 노드 기준으로 표시하고 보고한다.
 */

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Button, Heading, Stack, Text } from '@astryxdesign/core';
import { graph, review, ApiError, NodeContextResponse } from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';
import { nodePath, decodeGid } from '@/src/lib/gid';
import {
  SCREEN22_MOCK_INFERRED_SENTENCE,
  SCREEN22_MOCK_RELATED_NODES,
  SCREEN22_MOCK_ORIGINAL_NOTE,
  SCREEN22_MOCK_RUBRIC,
  SCREEN22_MOCK_BULK_NOTE,
  SCREEN22_MOCK_AGENT_NOTE,
} from '@/src/lib/mock/screen-22';

// 이 화면은 라우트 파라미터 gid로 조회한다 — 정적 프리렌더 금지.
export const dynamic = 'force-dynamic';

export default function NodeContextPage() {
  const router = useRouter();
  const params = useParams();
  const rawGid = typeof params.gid === 'string' ? params.gid : '';
  const gid = decodeGid(rawGid);

  const [context, setContext] = useState<NodeContextResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [judging, setJudging] = useState(false);
  const [confidenceTag, setConfidenceTag] = useState<string | null>(null);
  const [judgeMessage, setJudgeMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function load() {
      if (!gid) {
        setLoading(false);
        setError('노드를 찾을 수 없습니다.');
        return;
      }
      try {
        const res = await graph.getContext(gid);
        if (!active) return;
        setContext(res);
        setError(null);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.problem.status === 404) {
          setError('노드를 찾을 수 없습니다.');
        } else if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '맥락을 불러오지 못했습니다.'));
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [gid, router]);

  // 노드 신뢰도 — best-effort: 실패해도 맥락 화면은 그대로 나온다.
  useEffect(() => {
    let active = true;
    if (!gid) return;
    graph.getNode(gid).then((res) => { if (active) setConfidenceTag(res.confidenceTag ?? null); }).catch(() => undefined);
    return () => { active = false; };
  }, [gid]);

  /** 검수 판정 — 승인/거부 (목업 헤더 버튼). 검수 큐 API를 그대로 쓴다. */
  async function judge(action: 'approve' | 'reject') {
    setJudging(true);
    setJudgeMessage(null);
    try {
      if (action === 'approve') {
        await review.approve(gid);
        setJudgeMessage('승인했습니다. EXTRACTED로 승격되어 기본 그래프에 포함됩니다 (F6).');
      } else {
        await review.reject(gid);
        setJudgeMessage('거부했습니다. 큐에서 제외되며 원본 데이터는 보존됩니다 (F6).');
      }
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 404) {
        setJudgeMessage('검수 큐에 없는 노드입니다.');
      } else {
        setJudgeMessage(userMessage(err, '판정에 실패했습니다.'));
      }
    } finally {
      setJudging(false);
    }
  }

  if (loading) {
    return (
      <Stack gap={4} padding={4}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  if (error || !context) {
    return (
      <Stack gap={4} padding={4}>
        <Heading level={1}>노드 맥락 뷰 — 검수 컨텍스트</Heading>
        <Text color="accent" role="alert">
          {error ?? '맥락을 불러오지 못했습니다.'}
        </Text>
        <Stack direction="horizontal" gap={2}>
          <Button label="검수 큐로" clickAction={() => router.push('/review')} />
        </Stack>
      </Stack>
    );
  }

  return (
    <Stack gap={4} padding={4}>
      <Heading level={1}>노드 맥락 뷰 — 검수 컨텍스트</Heading>
      <Text color="secondary" size="xsm">
        검수 판정(N5)을 위한 원문 맥락 + 추정 근거 표시 — &quot;왜 INFERRED로 추정됐는가&quot;
      </Text>

      {/* 검수 대상 헤더 — 목업은 엣지 제목·score를 쓰나 검수 큐 항목 데이터가 없어 노드 기준으로 표시 (보고) */}
      <Stack
        gap={1}
        style={{
          border: '1px solid var(--color-warning)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--spacing-3)',
        }}
      >
        {confidenceTag === 'EXTRACTED' ? (
          <>
            <Text weight="semibold">노드</Text>
            <Text size="xsm" style={{ fontFamily: 'var(--font-mono, monospace)' }}>{context.gid}</Text>
            <Text color="secondary" size="xsm">검수 대상이 아닙니다 (EXTRACTED)</Text>
          </>
        ) : (
          <>
            <Text weight="semibold">검수 대상 노드</Text>
            <Text size="xsm" style={{ fontFamily: 'var(--font-mono, monospace)' }}>{context.gid}</Text>
            <Stack direction="horizontal" gap={2}>
              <Button
                label="승인"
                isDisabled={judging}
                clickAction={() => void judge('approve')}
              />
              <Button
                label="거부"
                isDisabled={judging}
                clickAction={() => void judge('reject')}
              />
            </Stack>
          </>
        )}
        {judgeMessage && (
          <Text color="secondary" size="xsm">{judgeMessage}</Text>
        )}
      </Stack>

      {/* 좌측: 원문 맥락 */}
      <Stack
        gap={2}
        style={{
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--spacing-3)',
        }}
      >
        <Text weight="semibold">원문 맥락 (출처 문서)</Text>
        <Text color="secondary" size="xsm">{context.source}</Text>

        {context.contextAvailable ? (
          <Stack
            gap={1}
            style={{
              backgroundColor: 'var(--color-surface)',
              borderRadius: 'var(--radius-md)',
              padding: 'var(--spacing-3)',
            }}
          >
            {/* 앞 문맥 — 잘렸으면 '…' 표시. 원문은 텍스트로만 렌더링한다 (지시 44 D-37). */}
            <Text size="xsm" style={{ fontFamily: 'var(--font-mono, monospace)', whiteSpace: 'pre-wrap' }}>
              {context.truncatedBefore ? '…' : ''}
              {context.before}
            </Text>
            {/* 발췌 — 강조 */}
            <Text size="xsm" weight="semibold" style={{ whiteSpace: 'pre-wrap' }}>
              {context.excerpt}
            </Text>
            <Text size="xsm" style={{ fontFamily: 'var(--font-mono, monospace)', whiteSpace: 'pre-wrap' }}>
              {context.after}
              {context.truncatedAfter ? '…' : ''}
            </Text>
          </Stack>
        ) : (
          <Text color="secondary" size="xsm" role="status">
            {context.reason || '원문 맥락을 사용할 수 없습니다.'}
          </Text>
        )}
        {/* 지시 303 (다): 목업 «추정 관계가 발견된 문장…» 2줄 — 추정 문장 식별은
            API에 없어 목업 그대로. */}
        <div data-mock="true" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          {SCREEN22_MOCK_INFERRED_SENTENCE.map((line) => (
            <span key={line} style={{ color: '#6b7280', fontSize: '11px' }}>{line}</span>
          ))}
        </div>
        {/* 지시 303 (다): 목업 «관련 원문 노드» 행 2개 — 관련 노드 목록 API가 없어
            목업 그대로 (목록 행이 아니라 카드 안 정적 섹션이라 평시 표시). */}
        <span data-mock="true" style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>{SCREEN22_MOCK_RELATED_NODES.heading}</span>
        {SCREEN22_MOCK_RELATED_NODES.nodes.map((n) => (
          <div
            key={n.title}
            data-mock="true"
            style={{
              border: '1px solid #e5e7eb',
              borderRadius: '6px',
              background: '#ffffff',
              padding: 'var(--spacing-2) var(--spacing-3)',
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
            }}
          >
            <span style={{ color: '#111827', fontSize: '12px' }}>{n.title}</span>
            <span style={{ color: '#9ca3af', fontSize: '10px' }}>{n.meta}</span>
          </div>
        ))}
        {/* 지시 303 (다): 목업 카드 하단 안내 줄. */}
        <span data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN22_MOCK_ORIGINAL_NOTE}</span>
      </Stack>

      {/* 우측: 추정 근거 — 목업 문구 (정적 설명). 지시 303: 신뢰도 루브릭 바도
          API 데이터가 없어 목업 모양 그대로 목 자료로 그린다 (기존 «미표시» 방침은
          새 방침이 대신한다). */}
      <Stack
        gap={2}
        style={{
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--spacing-3)',
        }}
      >
        <Text weight="semibold">추정 근거 (왜 INFERRED인가)</Text>
        {/* 지시 303 (다): 목업 «신뢰도 루브릭 (Graphify)» — 바·값·스케일 목업 그대로. */}
        <span data-mock="true" style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>{SCREEN22_MOCK_RUBRIC.title}</span>
        <div
          data-mock="true"
          style={{ width: '100%', maxWidth: '360px', height: '8px', borderRadius: '4px', background: '#e5e7eb' }}
        >
          <div style={{ width: SCREEN22_MOCK_RUBRIC.fillPercent, height: '8px', borderRadius: '4px', background: '#ef4444' }} />
        </div>
        <span data-mock="true" style={{ color: '#b91c1c', fontSize: '12px' }}>{SCREEN22_MOCK_RUBRIC.value}</span>
        {SCREEN22_MOCK_RUBRIC.scale.map((line) => (
          <span key={line} data-mock="true" style={{ color: '#6b7280', fontSize: '11px' }}>{line}</span>
        ))}
        <Text color="secondary" size="xsm" weight="semibold">검수 체크리스트</Text>
        {/* 지시 303 (다): 목업 체크 상자 3개 — 글자는 기존 화면 그대로(가), 상자 모양만
            목 자료 (type="button", 눌러도 아무 일도 하지 않는다). 체크된 2개는 목업 모양. */}
        <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            data-mock="true"
            aria-label="두 개념이 실제로 관련 있는가?"
            style={{ width: '14px', height: '14px', borderRadius: '3px', background: '#2563eb', border: 'none', padding: 0, cursor: 'pointer', flex: '0 0 14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M3 7 l3 3 l6 -7" stroke="#ffffff" strokeWidth="2" fill="none" />
            </svg>
          </button>
          <Text size="xsm">두 개념이 실제로 관련 있는가?</Text>
        </span>
        <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            data-mock="true"
            aria-label="관계 방향이 맞는가? (A→B vs B→A)"
            style={{ width: '14px', height: '14px', borderRadius: '3px', background: '#2563eb', border: 'none', padding: 0, cursor: 'pointer', flex: '0 0 14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M3 7 l3 3 l6 -7" stroke="#ffffff" strokeWidth="2" fill="none" />
            </svg>
          </button>
          <Text size="xsm">관계 방향이 맞는가? (A→B vs B→A)</Text>
        </span>
        <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            data-mock="true"
            aria-label="관계 타입이 적절한가? (REFERENCES 외)"
            style={{ width: '14px', height: '14px', borderRadius: '3px', background: '#ffffff', border: '1px solid #9ca3af', padding: 0, cursor: 'pointer', flex: '0 0 14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
          />
          <Text size="xsm">관계 타입이 적절한가? (REFERENCES 외)</Text>
        </span>
        <Text color="secondary" size="xsm" weight="semibold">판정 결과</Text>
        <Text size="xsm">승인 → EXTRACTED로 승격, 기본 그래프 포함 (F6)</Text>
        <Text size="xsm">거부 → 큐 제외, 원본 데이터는 보존 (F6)</Text>
        {/* 지시 303 (다): 목업 카드 아래 주석 2줄. */}
        <span data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN22_MOCK_BULK_NOTE}</span>
        <span data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN22_MOCK_AGENT_NOTE}</span>
      </Stack>

      <Stack direction="horizontal" gap={2}>
        <Button label="검수 큐로" clickAction={() => router.push('/review')} />
        <Button label="노드 상세로" clickAction={() => router.push(nodePath(gid))} />
      </Stack>
    </Stack>
  );
}
