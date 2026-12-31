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
import { notifyShellRefresh } from '@/src/lib/shell-state';
import { ScreenHeader } from '@/src/components/bucket-screen';
import { MockNote } from '@/src/components/mock-note';
import {
  SCREEN22_MOCK_INFERRED_SENTENCE,
  SCREEN22_MOCK_RELATED_NODES,
  SCREEN22_MOCK_ORIGINAL_NOTE,
  SCREEN22_MOCK_RUBRIC,
  SCREEN22_MOCK_BULK_NOTE,
  SCREEN22_MOCK_AGENT_NOTE,
  SCREEN22_MOCK_SCORE_LINE,
  SCREEN22_MOCK_QUOTE_LINES,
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
  // 지시 403 (나): 판정 성공·409 뒤 단추 비활성, 실패 문구는 단추 줄 아래.
  const [judged, setJudged] = useState(false);
  const [judgeError, setJudgeError] = useState<string | null>(null);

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

  /** 검수 판정 — 승인/거부 (목업 헤더 버튼). 검수 큐 API를 그대로 쓴다.
   *  지시 403 (나): 성공하면 판정 결과 문구를 단추 줄 아래에 보여 주고
   *  단추를 비활성으로 둔다(judged). 실패하면 오류 문구를 단추 줄 아래에
   *  보여 준다. 409(이미 판정된 항목)는 «이미 판정된 항목입니다» + 비활성. */
  async function judge(action: 'approve' | 'reject') {
    setJudging(true);
    setJudgeMessage(null);
    setJudgeError(null);
    try {
      if (action === 'approve') {
        await review.approve(gid);
        setConfidenceTag('EXTRACTED'); // 지시 475: 승인하면 EXTRACTED 로 승격 — 알약도 따라 바꾼다
        setJudgeMessage('승인했습니다. EXTRACTED로 승격되어 기본 그래프에 포함됩니다 (F6).');
      } else {
        await review.reject(gid);
        setJudgeMessage('거부했습니다. 큐에서 제외되며 원본 데이터는 보존됩니다 (F6).');
      }
      // 지시 403 (나): 성공 — 판정 결과를 보여 주고 단추를 비활성으로 둔다.
      setJudged(true);
      // 지시 438: 성공 뒤 셸 갱신 — 사이드바 «검수 큐» 배지가 다시 조회된다.
      notifyShellRefresh();
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 409) {
        // 지시 403 (나): 이미 판정된 항목 — 문구 + 비활성.
        setJudgeError('이미 판정된 항목입니다.');
        setJudged(true);
      } else if (err instanceof ApiError && err.problem.status === 404) {
        setJudgeError('검수 큐에 없는 노드입니다.');
      } else {
        setJudgeError(userMessage(err, '판정에 실패했습니다.'));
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
    // 지시 340 항목 3: 목업 본문은 폭 988 (x=252~1240), 첫 줄 y=72 — 최상위
    // 패딩 8px 16px 16px 로 맞춘다. 제목·부제는 공용 ScreenHeader(20px 700 /
    // 13px #6b7280) 로 그린다. 지시 349 화면 22 항목 1: maxWidth 1020px — 좌우
    // 여백 16px 을 포함해 안쪽 폭이 988px 이 되어 머리 상자가 아래 두 카드
    // (1240)와 같은 끝에 닿는다 (화면 17 에서 고친 것과 같은 원인).
    <Stack gap={4} style={{ padding: '8px 16px 16px', maxWidth: '1020px' }}>
      <ScreenHeader
        title="노드 맥락 뷰 — 검수 컨텍스트"
        subtitle="검수 판정(N5)을 위한 원문 맥락 + 추정 근거 표시 — &quot;왜 INFERRED로 추정됐는가&quot;"
      />

      {/* 검수 대상 머리 상자 — 지시 340 항목 4: 목업 붉은 머리 상자 (배경
          #fef2f2 · 테두리 #fecaca · 반지름 10 · 988×64). 검수 큐 항목 컨텍스트가
          없어 첫 줄은 노드 기준 «노드: {gid}» (지시 35 결정 유지). 승인·거부
          단추 조건은 지시 229 결정(INFERRED일 때만 표시)을 유지한다. */}
      <Stack
        direction="horizontal"
        hAlign="between"
        style={{
          background: '#fef2f2',
          border: '1px solid #fecaca',
          borderRadius: '10px',
          // 지시 352 화면 22 항목 1: 오른쪽 여백 8px — «승인» «거부» 단추 오른쪽
          // 끝 x=1232 (목업).
          padding: '12px 8px 12px 24px',
          minHeight: '64px',
          alignItems: 'center',
        }}
      >
        {/* 지시 375 화면 22 항목 2: 묶음 간격 4→6px — 머리 카드 알약 줄을 목업
            위치(185~194)로 내림 (카드 +2, 아래 두 카드 +2). */}
        <Stack gap={0} style={{ gap: '6px' }}>
          <span
            style={{
              fontSize: '15px',
              fontWeight: 700,
              color: '#111827',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '760px',
            }}
          >
            노드: {context.gid}
          </span>
          <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
            {/* 신뢰도 알약 — confidenceTag 값, 96×20 (목업 모양). 태그를 못 읽었으면
                목업 예시 «AMBIGUOUS» (지시 340 항목 4 — 목업에 있는 것은 목 자료로). */}
            <span
              data-testid="confidence-pill"
              data-mock={confidenceTag == null ? 'true' : undefined}
              style={{
                width: '96px',
                height: '20px',
                borderRadius: '10px',
                background: '#fef2f2',
                color: '#b91c1c',
                fontSize: '10px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {confidenceTag ?? 'AMBIGUOUS'}
            </span>
            {confidenceTag === 'EXTRACTED' ? (
              // 지시 403 (다): 검수 큐가 아닌 항목 — «검수 대기 항목이 아닙니다».
              <span style={{ fontSize: '11px', color: '#6b7280' }}>검수 대기 항목이 아닙니다</span>
            ) : (
              // 점수 줄 — 실제 점수·출처 API가 없어 목업 글자 그대로 (data-mock).
              // 지시 403 (라): 고정 예시 자리 — «예시» 표시를 붙인다.
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span data-mock="true" style={{ fontSize: '11px', color: '#6b7280' }}>
                  {SCREEN22_MOCK_SCORE_LINE}
                </span>
                <MockNote />
              </span>
            )}
          </Stack>
        </Stack>
        {confidenceTag !== 'EXTRACTED' ? (
          <Stack direction="horizontal" gap={2} style={{ flex: '0 0 auto' }}>
            <Button
              label="승인"
              isDisabled={judging || judged}
              clickAction={() => void judge('approve')}
              style={{ width: '72px', height: '30px', borderRadius: '6px', fontSize: '12px', background: '#10b981', color: '#ffffff' }}
            />
            <Button
              label="거부"
              isDisabled={judging || judged}
              clickAction={() => void judge('reject')}
              style={{ width: '72px', height: '30px', borderRadius: '6px', fontSize: '12px', background: '#ffffff', border: '1px solid #d1d5db', color: '#374151' }}
            />
          </Stack>
        ) : (
          // 지시 403 (다): 검수 대기 항목이 아니면 단추 자리에 비활성 실제 단추
          // 2개를 둔다 (목업 모양 유지 — 지시 349·352의 목 조작부는 지시 403이
          // 대신한다: 눌러도 아무 일 하지 않는 조작부 대신 비활성 단추).
          <Stack direction="horizontal" gap={2} style={{ flex: '0 0 auto' }}>
            <Button
              label="승인"
              isDisabled
              style={{ width: '72px', height: '30px', borderRadius: '6px', fontSize: '12px', background: '#10b981', color: '#ffffff' }}
            />
            <Button
              label="거부"
              isDisabled
              style={{ width: '72px', height: '30px', borderRadius: '6px', fontSize: '12px', background: '#ffffff', border: '1px solid #d1d5db', color: '#374151' }}
            />
          </Stack>
        )}
      </Stack>

      {/* 지시 403 (나): 판정 결과 문구(성공·실패 모두)는 머리 카드 안이 아니라
          카드 아래 전체 폭 줄에 둔다 — 판정 결과가 단추와 함께 읽힌다. */}
      {judgeMessage && (
        <Text style={{ fontSize: '12px', color: '#374151', width: '988px' }}>{judgeMessage}</Text>
      )}
      {judgeError && (
        <Text color="accent" role="alert" style={{ fontSize: '12px', width: '988px' }}>{judgeError}</Text>
      )}

      {/* 지시 340 항목 1·2: 두 카드(원문 맥락 560 + 추정 근거 408) 좌우 배치 —
          사이 20px, 흰 바탕, 반지름 10, 패딩 24. 검수 체크리스트는 추정 근거
          카드 안 목업 위치(체크리스트 섹션)를 유지한다. */}
      <Stack direction="horizontal" gap={2} style={{ gap: '20px', alignItems: 'stretch' }}>
        {/* 좌측: 원문 맥락 (목업 x=252~812, 560×440) */}
        <Stack
          gap={2}
          style={{
            flex: '0 0 560px',
            width: '560px',
            minHeight: '440px',
            background: '#ffffff',
            border: '1px solid #d1d5db',
            borderRadius: '10px',
            padding: '24px',
          }}
        >
          {/* 지시 340 항목 5: 제목 14px 700 #111827, 출처 11px #9ca3af, 가로줄.
              지시 370 화면 22 항목 1: 안내 글은 세로 흐름에서 빼고 출처 글자와
              같은 줄 오른쪽에 둔다 — 인용 상자가 한 줄 내려가지 않게. */}
          <Text style={{ fontSize: '14px', fontWeight: 700, color: '#111827' }}>원문 맥락 (출처 문서)</Text>
          <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
            <Text style={{ fontSize: '11px', color: '#9ca3af' }}>{context.source}</Text>
            {!context.contextAvailable && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <Text color="secondary" size="xsm" role="status">
                  {context.reason || '원문 맥락을 사용할 수 없습니다.'}
                </Text>
                {/* 지시 403 (가): 원문 맥락 사용 불가 분기의 인용 상자는 목 자료다 —
                    «예시» 표시를 붙인다. 안내 글 옆(출처 줄과 같은 줄). */}
                <MockNote />
              </span>
            )}
          </Stack>
          <Stack style={{ borderTop: '1px solid #e5e7eb' }} />

          {context.contextAvailable ? (
            // 지시 340 항목 6: 값이 있을 때의 상자도 목업 모양 — #f9fafb 바탕,
            // 반지름 6, 패딩 16, 글자 12px.
            <Stack
              gap={1}
              style={{
                backgroundColor: '#f9fafb',
                borderRadius: '6px',
                padding: '16px',
              }}
            >
              {/* 앞 문맥 — 잘렸으면 '…' 표시. 원문은 텍스트로만 렌더링한다 (지시 44 D-37). */}
              <Text style={{ fontSize: '12px', fontFamily: 'var(--font-mono, monospace)', whiteSpace: 'pre-wrap' }}>
                {context.truncatedBefore ? '…' : ''}
                {context.before}
              </Text>
              {/* 발췌 — 강조 */}
              <Text style={{ fontSize: '12px', fontWeight: 600, whiteSpace: 'pre-wrap' }}>
                {context.excerpt}
              </Text>
              <Text style={{ fontSize: '12px', fontFamily: 'var(--font-mono, monospace)', whiteSpace: 'pre-wrap' }}>
                {context.after}
                {context.truncatedAfter ? '…' : ''}
              </Text>
            </Stack>
          ) : (
            <>
              {/* 지시 340 항목 6: 원문을 읽지 못하면 목업 인용 상자(512×88, #f9fafb,
                  반지름 6, 글자 12px #374151 세 줄 — «파사드»·«재정렬» 파랑 굵게)를
                  목 자료로 그린다.
                  지시 370 화면 22 항목 1: 안내 글은 위 출처 줄 옆으로 옮겼다 —
                  상자 윗변이 목업 위치(308)가 된다. 인용 상자는 목업대로 높이 88,
                  패딩 «15px 16px», 줄 간격 20 (줄 간격 2 + 줄간격 18). */}
              <div
                data-mock="true"
                style={{
                  background: '#f9fafb',
                  borderRadius: '6px',
                  padding: '15px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  width: '512px',
                  minHeight: '88px',
                }}
              >
                {SCREEN22_MOCK_QUOTE_LINES.map((line, li) => (
                  <div key={li} style={{ fontSize: '12px', color: '#374151', lineHeight: '18px' }}>
                    {line.map((seg, si) =>
                      seg.strong ? (
                        <span key={si} style={{ color: '#2563eb', fontWeight: 700 }}>{seg.text}</span>
                      ) : (
                        <span key={si}>{seg.text}</span>
                      ),
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
          {/* 지시 303 (다): 목업 «추정 관계가 발견된 문장…» 2줄 — 추정 문장 식별은
              API에 없어 목업 그대로. 지시 375 화면 22 항목 1: 위 여백 10px —
              인용 상자 아랫변(396)과 첫 줄(415) 사이를 목업 19px 로.
              지시 403 (가): 줄 전체가 예시 — 마지막 줄 뒤에 «예시» 표시. */}
          <div data-mock="true" style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginTop: '10px' }}>
            {SCREEN22_MOCK_INFERRED_SENTENCE.map((line, li) => (
              <span key={line} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ color: '#6b7280', fontSize: '11px' }}>{line}</span>
                {li === SCREEN22_MOCK_INFERRED_SENTENCE.length - 1 && <MockNote />}
              </span>
            ))}
          </div>
          {/* 지시 303 (다): 목업 «관련 원문 노드» 행 2개 — 관련 노드 목록 API가 없어
              목업 그대로 (목록 행이 아니라 카드 안 정적 섹션이라 평시 표시).
              지시 370 화면 22 항목 1: 위 변경으로 17px 올라간 자리 보정 — 위 여백 14px.
              지시 403 (가): 제목 뒤에 «예시» 표시. */}
          <span style={{ display: 'flex', alignItems: 'center', gap: '4px', marginTop: '14px' }}>
            <span data-mock="true" style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>{SCREEN22_MOCK_RELATED_NODES.heading}</span>
            <MockNote />
          </span>
          {SCREEN22_MOCK_RELATED_NODES.nodes.map((n) => (
            <div
              key={n.title}
              data-mock="true"
              style={{
                border: '1px solid #e5e7eb',
                borderRadius: '6px',
                background: '#ffffff',
                // 지시 340 항목 7: 목업 행 512×44 — 패딩 6px 16px, 높이 44 중앙 정렬.
                padding: '6px 16px',
                minHeight: '44px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: '2px',
              }}
            >
              <span style={{ color: '#111827', fontSize: '12px' }}>{n.title}</span>
              <span style={{ color: '#9ca3af', fontSize: '10px' }}>{n.meta}</span>
            </div>
          ))}
          {/* 지시 303 (다): 목업 카드 하단 안내 줄. 지시 403 (가): 예시 표시. */}
          <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <span data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN22_MOCK_ORIGINAL_NOTE}</span>
            <MockNote />
          </span>
        </Stack>

        {/* 우측: 추정 근거 — 목업 문구 (정적 설명). 지시 303: 신뢰도 루브릭 바도
            API 데이터가 없어 목업 모양 그대로 목 자료로 그린다 (기존 «미표시» 방침은
            새 방침이 대신한다). 지시 340 항목 1: 목업 x=832~1240, 408×440. */}
        <Stack
          gap={2}
          style={{
            flex: '0 0 408px',
            width: '408px',
            minHeight: '440px',
            background: '#ffffff',
            border: '1px solid #d1d5db',
            borderRadius: '10px',
            padding: '24px',
          }}
        >
          {/* 지시 340 항목 8·9: 제목 14px 700 아래 가로줄. */}
          <Text style={{ fontSize: '14px', fontWeight: 700, color: '#111827' }}>추정 근거 (왜 INFERRED인가)</Text>
          <Stack style={{ borderTop: '1px solid #e5e7eb', margin: '4px 0' }} />
          {/* 지시 303 (다): 목업 «신뢰도 루브릭 (Graphify)» — 바·값·스케일 목업 그대로.
              지시 403 (가): 제목 뒤에 «예시» 표시. */}
          <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <span data-mock="true" style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>{SCREEN22_MOCK_RUBRIC.title}</span>
            <MockNote />
          </span>
          <div
            data-mock="true"
            style={{ width: '100%', maxWidth: '360px', height: '8px', borderRadius: '4px', background: '#e5e7eb' }}
          >
            <div style={{ width: SCREEN22_MOCK_RUBRIC.fillPercent, height: '8px', borderRadius: '4px', background: '#ef4444' }} />
          </div>
          <span data-mock="true" style={{ color: '#b91c1c', fontSize: '12px' }}>{SCREEN22_MOCK_RUBRIC.value}</span>
          {/* 지시 349 화면 22 항목 3: 눈금 설명 두 줄 간격 16px (목업 355/371) —
              두 줄을 한 묶음으로 감싸고 줄간격 16px 을 준다. */}
          <div data-mock="true" style={{ display: 'flex', flexDirection: 'column' }}>
            {SCREEN22_MOCK_RUBRIC.scale.map((line) => (
              <span key={line} data-mock="true" style={{ color: '#6b7280', fontSize: '11px', lineHeight: '16px' }}>{line}</span>
            ))}
          </div>
          {/* 지시 340 항목 9: «검수 체크리스트» 11px 700 #6b7280.
              지시 424: 체크 상태(체크 2·빈 1)가 목업 고정값이라 «예시» 표시를 붙인다. */}
          <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <Text style={{ fontSize: '11px', fontWeight: 700, color: '#6b7280' }}>검수 체크리스트</Text>
            <MockNote />
          </span>
          {/* 지시 303 (다): 목업 체크 상자 3개 — 글자는 기존 화면 그대로(가), 상자 모양만
              목 자료. 지시 424 (나): 체크 상태를 주는 API 가 없어 자리·크기·색 유지 +
              비활성 + title «준비 중인 기능입니다». 체크된 2개는 목업 모양. */}
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              disabled
              aria-disabled="true"
              title="준비 중인 기능입니다"
              data-mock="true"
              aria-label="두 개념이 실제로 관련 있는가?"
              style={{ width: '14px', height: '14px', borderRadius: '3px', background: '#2563eb', border: 'none', padding: 0, cursor: 'default', flex: '0 0 14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                <path d="M3 7 l3 3 l6 -7" stroke="#ffffff" strokeWidth="2" fill="none" />
              </svg>
            </button>
            {/* 지시 340 항목 9: 체크 줄 12px #374151. */}
            <Text style={{ fontSize: '12px', color: '#374151' }}>두 개념이 실제로 관련 있는가?</Text>
          </span>
          {/* 지시 356 화면 22 항목 1: 둘째·셋째 체크 줄 위 여백 3px — 체크 줄 간격
              25 → 28 (목업 간격). */}
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px' }}>
            <button
              type="button"
              disabled
              aria-disabled="true"
              title="준비 중인 기능입니다"
              data-mock="true"
              aria-label="관계 방향이 맞는가? (A→B vs B→A)"
              style={{ width: '14px', height: '14px', borderRadius: '3px', background: '#2563eb', border: 'none', padding: 0, cursor: 'default', flex: '0 0 14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                <path d="M3 7 l3 3 l6 -7" stroke="#ffffff" strokeWidth="2" fill="none" />
              </svg>
            </button>
            <Text style={{ fontSize: '12px', color: '#374151' }}>관계 방향이 맞는가? (A→B vs B→A)</Text>
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px' }}>
            <button
              type="button"
              disabled
              aria-disabled="true"
              title="준비 중인 기능입니다"
              data-mock="true"
              aria-label="관계 타입이 적절한가? (REFERENCES 외)"
              style={{ width: '14px', height: '14px', borderRadius: '3px', background: '#ffffff', border: '1px solid #9ca3af', padding: 0, cursor: 'default', flex: '0 0 14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            />
            <Text style={{ fontSize: '12px', color: '#374151' }}>관계 타입이 적절한가? (REFERENCES 외)</Text>
          </span>
          {/* 지시 340 항목 8: 체크리스트와 판정 결과 사이 가로줄. 지시 356 항목 1:
              위 12px 아래 8px (목업 체크 줄 485 → 가로줄 512 → «판정 결과» 535). */}
          <Stack style={{ borderTop: '1px solid #e5e7eb', margin: '12px 0 8px' }} />
          {/* 지시 340 항목 9: «판정 결과» 11px 700 #6b7280, 승인 줄 #047857, 거부 줄 #b91c1c. */}
          <Text style={{ fontSize: '11px', fontWeight: 700, color: '#6b7280' }}>판정 결과</Text>
          <Text style={{ fontSize: '12px', color: '#047857' }}>승인 → EXTRACTED로 승격, 기본 그래프 포함 (F6)</Text>
          {/* 지시 356 항목 1: 거부 줄 위 여백 -6px — 승인·거부 간격 26 → 20. */}
          <Text style={{ marginTop: '-6px', fontSize: '12px', color: '#b91c1c' }}>거부 → 큐 제외, 원본 데이터는 보존 (F6)</Text>
          {/* 지시 303 (다): 목업 카드 아래 주석 2줄. 지시 356 항목 1: 첫 주석 위
              여백 8px (목업 주석 611). 지시 403 (가): 첫 주석 뒤에 «예시» 표시. */}
          <span style={{ marginTop: '8px', display: 'flex', alignItems: 'center', gap: '4px' }}>
            <span data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN22_MOCK_BULK_NOTE}</span>
            <MockNote />
          </span>
          <span data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN22_MOCK_AGENT_NOTE}</span>
        </Stack>
      </Stack>

      {/* 지시 340 항목 10: 맨 아래 «검수 큐로»·«노드 상세로» 단추 2개는 목업에
          없으나 실제 이동 기능이라 남긴다 (목업에 없는 단추 2개 — 보고 기록). */}
      <Stack direction="horizontal" gap={2}>
        <Button label="검수 큐로" clickAction={() => router.push('/review')} />
        <Button label="노드 상세로" clickAction={() => router.push(nodePath(gid))} />
      </Stack>
    </Stack>
  );
}
