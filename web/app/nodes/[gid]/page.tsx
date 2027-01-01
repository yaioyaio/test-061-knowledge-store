'use client';

/**
 * 노드 상세 화면 (화면 17) — 노드 카드 + 연결 노드(링크·역링크).
 * 규격: 목업 SCREEN-17-NODE-DETAIL, API 명세 §4.4.
 * 진입: 통합 검색(07)·검수 큐(06) 결과 클릭 (요구사항 348행, NAV-MODEL).
 * 지시 35: gid는 콜론을 포함 — 라우트 매개변수는 디코딩하고 API 경로에는 인코딩한다.
 * 지시 166: 목업 배치 — 제목 줄은 공용 ScreenHeader, 두 칸(왼쪽 노드 카드 460 ·
 * 오른쪽 연결 노드 496, 간격 32, 위쪽 맞춤), 신뢰도 알약은 confidence-pill 도우미.
 */

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text } from '@astryxdesign/core';
import {
  graph,
  ApiError,
  NodeDetail,
  NodeLinkItem,
} from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';
import { formatNodeLabel } from '@/src/lib/node-label';
import { useBucketNames } from '@/src/lib/use-bucket-names';
import { nodePath, decodeGid, codeGraphPath } from '@/src/lib/gid';
import { ScreenHeader } from '@/src/components/bucket-screen';
import { confidencePillStyle } from '@/src/lib/confidence-pill';
import { MockNote } from '@/src/components/mock-note';
import {
  SCREEN17_MOCK_EXCERPT_LINES,
} from '@/src/lib/mock/screen-17';

// 이 화면은 라우트 파라미터 gid로 조회한다 — 정적 프리렌더 금지.
export const dynamic = 'force-dynamic';

/** 알려진 신뢰도 태그 셋 (P7 스키마). 이 셋 가운데 하나일 때만 색 알약을 그린다. */
const KNOWN_CONFIDENCE_TAGS = ['EXTRACTED', 'INFERRED', 'AMBIGUOUS'] as const;

/**
 * 신뢰도 알약 (지시 166·168): 응답 태그가 알려진 셋(EXTRACTED·INFERRED·AMBIGUOUS)
 * 가운데 하나면 confidence-pill 도우미 색, 그 밖의 값·빈 값이면 회색 알약
 * (바탕 #f3f4f6 · 글자 #6b7280)에 받은 글자 그대로 — 없으면 «—».
 */
function ConfidencePill({ tag, testId }: { tag?: string; testId?: string }) {
  const known = tag != null && (KNOWN_CONFIDENCE_TAGS as readonly string[]).includes(tag);
  const style = known
    ? confidencePillStyle(tag as string)
    : {
        background: '#f3f4f6',
        color: '#6b7280',
        fontSize: '10px',
        height: '20px',
        borderRadius: '10px',
        padding: '0 12px',
        lineHeight: '20px',
        textAlign: 'center',
        display: 'inline-block',
      };
  return (
    <Text data-testid={testId} style={style}>
      {tag || '—'}
    </Text>
  );
}

/** 노드 카드 필드 (지시 166): 라벨 11·700·#6b7280 아래 값 12 — 값이 없으면 «—». */
function Field({
  label,
  value,
  mono,
  valueColor,
}: {
  label: string;
  value?: string;
  mono?: boolean;
  valueColor?: string;
}) {
  return (
    <Stack style={{ gap: '4px' }}>
      <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>{label}</Text>
      <Text
        style={{
          color: valueColor ?? '#111827',
          fontSize: '12px',
          ...(mono ? { fontFamily: 'var(--font-mono, monospace)' } : {}),
        }}
      >
        {value || '—'}
      </Text>
    </Stack>
  );
}

/**
 * 연결 카드 — 나가는 링크(→) 또는 역링크(←). 지시 37: 크로스 버킷 대상·dangling 표시.
 * 지시 166: 목업 세 줄(① 대상 라벨 ② 알약+수치·식별자 ③ 관계) — 지금 보여 주는 값을
 * 하나도 빼지 않고 자리만 맞춘다. AMBIGUOUS 면 점선 테두리(#e5e7eb)와 흐린 글자(#9ca3af),
 * data-testid="link-card-ambiguous" 로 구분한다.
 */
function LinkCard({ item, direction, currentBucketId, bucketNames }: { item: NodeLinkItem; direction: 'out' | 'in'; currentBucketId?: string; bucketNames?: Record<string, string> }) {
  const prefix = direction === 'out' ? '→' : '←';
  const ambiguous = item.confidenceTag === 'AMBIGUOUS';
  // 지시 486: 상대 노드의 버킷 — 응답에 없으면 gid 둘째 마디. 이름은 버킷 목록에서, 없으면 식별자.
  const otherBucketId = item.bucketId ?? item.gid.split(':')[1] ?? '';
  const nameOf = (id: string) => bucketNames?.[id] ?? id;
  const scopeText = !currentBucketId || !otherBucketId || item.dangling
    ? ''
    : otherBucketId === currentBucketId
      ? `· ${nameOf(otherBucketId)} 내`
      : direction === 'out'
        ? `· 크로스 버킷 (${nameOf(currentBucketId)} → ${nameOf(otherBucketId)})`
        : `· 역방향 (${nameOf(otherBucketId)} → ${nameOf(currentBucketId)})`;
  return (
    // 지시 349 화면 17 항목 1: 카드 높이 82px (목업) — 패딩 «10px 24px», 줄간
    // 격 4px, 제목 줄간격 20px, 관계 글자 줄간격 16px.
    <Stack
      data-testid={ambiguous ? 'link-card-ambiguous' : 'link-card'}
      style={{
        width: '496px',
        background: '#ffffff',
        border: ambiguous ? '1px dashed #e5e7eb' : '1px solid #d1d5db',
        borderRadius: '10px',
        padding: '10px 24px',
        gap: '4px',
      }}
    >
      {/* ① 대상 라벨 */}
      <Text
        style={{
          color: ambiguous ? '#9ca3af' : '#111827',
          fontSize: '14px',
          fontWeight: 600,
          lineHeight: '20px',
        }}
      >
        {prefix} {item.type && !(item.label || '').startsWith(`${item.type}:`) ? `${item.type}: ` : ''}{item.label || item.gid}
      </Text>
      {/* ② 알약 + 수치·버킷·식별자 */}
      <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
        {item.dangling ? (
          <Badge label="대상을 찾을 수 없음" variant="warning" />
        ) : (
          item.confidenceTag && (
            <ConfidencePill testId="confidence-pill" tag={item.confidenceTag} />
          )
        )}
        {item.confidence != null && item.confidence < 1 && (
          <Text style={{ color: '#6b7280', fontSize: '11px' }}>confidence {item.confidence}</Text>
        )}
        {/* 지시 37 D-27: 타 버킷 노드 — 대상 식별자를 라벨 아래 표시 */}
        {item.gid.includes(':') && !item.dangling && (
          <>
            {otherBucketId && (
              <Text data-testid="link-bucket-name" style={{ color: '#6b7280', fontSize: '11px', whiteSpace: 'nowrap', flex: '0 0 auto' }}>{nameOf(otherBucketId)} ·</Text>
            )}
            <span
            title={item.gid}
            style={{
              color: '#6b7280',
              fontSize: '11px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              minWidth: 0,
              flex: '1 1 0',
            }}
          >
            {item.gid}
            </span>
          </>
        )}
      </Stack>
      {/* ③ 관계 — 지시 349 화면 17 항목 1: 줄간격 16px. */}
      {item.edgeType && (
        <Stack direction="horizontal" gap={1} style={{ alignItems: 'center' }}>
          <Text style={{ color: '#6b7280', fontSize: '11px', lineHeight: '16px' }}>관계: {item.edgeType}</Text>
          {scopeText && (<Text data-testid="link-scope" style={{ color: '#6b7280', fontSize: '11px', lineHeight: '16px' }}>{scopeText}</Text>)}
        </Stack>
      )}
      {item.dangling && (
        <Text style={{ color: '#6b7280', fontSize: '11px' }}>
          대상 버킷이 아카이브·삭제되어 정보를 읽을 수 없습니다 ({item.gid})
        </Text>
      )}
    </Stack>
  );
}

export default function NodeDetailPage() {
  const router = useRouter();
  const params = useParams();
  // 라우트 매개변수는 인코딩된 세그먼트일 수 있다 — 디코딩해 원본 gid로 쓴다 (지시 35).
  const rawGid = typeof params.gid === 'string' ? params.gid : '';
  const gid = decodeGid(rawGid);

  const [node, setNode] = useState<NodeDetail | null>(null);
  const [outLinks, setOutLinks] = useState<NodeLinkItem[]>([]);
  const [backLinks, setBackLinks] = useState<NodeLinkItem[]>([]);
  // 버킷 이름 매핑 — 목록 조회는 best-effort (실패해도 노드 표시는 계속).
  const bucketNames = useBucketNames();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function load() {
      if (!gid) {
        setLoading(false);
        setError('노드를 찾을 수 없습니다.');
        return;
      }
      try {
        const [nodeRes, linksRes, backlinksRes] = await Promise.all([
          graph.getNode(gid),
          graph.getLinks(gid),
          graph.getBacklinks(gid),
        ]);
        if (!active) return;
        setNode(nodeRes);
        setOutLinks(linksRes.items);
        setBackLinks(backlinksRes.items);
        setError(null);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.problem.status === 404) {
          setError('노드를 찾을 수 없습니다.');
        } else if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '노드 조회에 실패했습니다.'));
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

  if (loading) {
    return (
      // 지시 370 화면 17 항목 2: 컨테이너 위 여백 15px (본문 컨테이너와 같은 값).
      <Stack gap={4} style={{ padding: '15px 16px 16px', maxWidth: '1020px' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  if (error || !node) {
    return (
      <Stack gap={4} style={{ padding: '15px 16px 16px', maxWidth: '1020px' }}>
        <Heading level={1}>노드 상세 + 링크</Heading>
        <Text color="accent" role="alert">
          {error ?? '노드를 찾을 수 없습니다.'}
        </Text>
        <Stack direction="horizontal" gap={2}>
          <Button label="검색으로" clickAction={() => router.push('/search')} />
        </Stack>
      </Stack>
    );
  }

  const linkedCount = outLinks.length + backLinks.length;
  // 버킷 이름은 노드 상세 응답에 없다 (GET /nodes/{gid}) — 버킷 목록 조회 값으로 대체한다.
  // 스토어 파일 이름은 응답에 없으니 만들지 않는다 (지시 166).
  const bucketLabel = bucketNames[node.bucketId] || node.bucketId;

  return (
    // 지시 370 화면 17 항목 2: 본문 컨테이너 위 여백 15px (목업 «수동 링크 생성»
    // 단추 y=106 — 아래 단추 marginTop 35px 과 함께 맞춤).
    <Stack gap={4} style={{ padding: '15px 16px 16px', maxWidth: '1020px' }}>
      {/* 제목 줄 (지시 166: 공용 ScreenHeader) + 수동 링크 생성 진입 버튼 (NAV-MODEL) */}
      <ScreenHeader
        title="노드 상세 + 링크"
        subtitle="전역 gid로 링크 생존성 보장 (R-ID-1) · 신뢰도 태그 스키마 내장 (P7)"
        right={
          <Button
            label="수동 링크 생성"
            style={{
              width: '110px',
              padding: 0,
              height: '26px',
              background: '#2563eb',
              borderRadius: '6px',
              color: '#ffffff',
              fontSize: '12px',
              // 지시 370 화면 17 항목 1: 단추 위 여백 26px → 35px (목업 단추
              // y=106~132 — 본문 컨테이너 위 여백 15px 과 합쳐 맞춤).
              marginTop: '35px',
            }}
            clickAction={() => router.push(nodePath(gid, 'link'))}
          />
        }
      />

      {/* 두 칸 (지시 166): 왼쪽 노드 카드 460 · 간격 32 · 오른쪽 연결 노드 496 — 위쪽 맞춤.
          지시 375 화면 17 항목 1: 위 여백 -8px — «수동 링크 생성» 단추(marginTop 35px)
          때문에 두 칸이 148에서 시작하던 것을 목업 카드 윗변(140)으로 올린다. */}
      <Stack direction="horizontal" style={{ gap: '32px', alignItems: 'flex-start', marginTop: '-8px' }}>
        {/* 왼쪽: 노드 카드 — 지시 375 화면 17 항목 1: 위 패딩 24→18 (목업 제목까지 21). */}
        <Stack
          style={{
            width: '460px',
            flex: '0 0 460px',
            background: '#ffffff',
            border: '1px solid #d1d5db',
            borderRadius: '10px',
            padding: '18px 24px 24px',
            gap: '12px',
            minHeight: '600px',
          }}
        >
          <Text style={{ color: '#111827', fontSize: '17px', fontWeight: 700 }}>
            {node.type && !node.label.startsWith(`${node.type}:`) ? `${node.type}: ` : ''}{formatNodeLabel(node.label)}
          </Text>

          <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
            <ConfidencePill testId="node-confidence-pill" tag={node.confidenceTag} />
            <Text style={{ color: '#6b7280', fontSize: '11px' }}>
              confidence {node.confidence.toFixed(1)}
            </Text>
          </Stack>

          <Stack style={{ height: '1px', background: '#e5e7eb' }} />

          <Field label="gid" value={node.gid} mono />
          <Stack style={{ gap: '4px' }}>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>버킷 / 스토어</Text>
            {/* 지시 304 (다): 스토어 파일 경로는 API에 없어 목업 한 줄 («개인 노트 ·
                ws-local/personal.rl»)의 스토어 부분을 목 자료로 붙인다. 버킷 이름은 실제 값. */}
            <Stack direction="horizontal" style={{ gap: '4px', alignItems: 'center' }}>
              <Text style={{ color: '#111827', fontSize: '12px' }}>{bucketLabel}</Text>
            </Stack>
          </Stack>
          <Field label="출처" value={node.source} valueColor="#2563eb" />
          {node.excerpt ? (<Field label="본문 요약" value={node.excerpt} valueColor="#374151" />) : (<Stack style={{ gap: '4px' }}><Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}><Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>본문 요약</Text><MockNote /></Stack><span data-mock="true" style={{ color: '#374151', fontSize: '12px', lineHeight: '14px' }}>{SCREEN17_MOCK_EXCERPT_LINES[0]}</span><span data-mock="true" style={{ color: '#374151', fontSize: '12px', lineHeight: '14px' }}>{SCREEN17_MOCK_EXCERPT_LINES[1]}</span></Stack>)}
          <Stack style={{ gap: '4px' }}>
            <Field label="속성" value={node.createdAt ? (/^\d{4}-\d{2}-\d{2}/.test(node.createdAt.slice(0, 10)) ? `created_at: ${node.createdAt.slice(0, 10)}` : node.createdAt) : undefined} mono valueColor="#374151" />
          </Stack>

          {/* 지시 304 (다): 원본 열기 — 원본 마크다운 연동 API가 없어 목업 모양 그대로.
              지시 425 (나): 자리·크기·색 유지 + 비활성(disabled + aria-disabled) +
              title «준비 중인 기능입니다». */}
          {/* 역링크 보기 — 화면 27로 이동 */}
          {/* 코드 그래프 뷰 (화면 28)로 이동 — 지시 38 G6. 유형 판정 기준이 없어
              유형 조건 없이 링크 단다. 목업에 없지만 지금 있는 기능이므로 남긴다 (지시 166). */}
          <Stack direction="horizontal" style={{ gap: '12px' }}>
            <button
              type="button"
              disabled
              aria-disabled="true"
              title="준비 중인 기능입니다"
              data-mock="true"
              style={{
                width: '120px',
                height: '30px',
                padding: 0,
                background: '#2563eb',
                borderRadius: '6px',
                color: '#ffffff',
                fontSize: '12px',
                border: 'none',
                cursor: 'default',
              }}
            >
              원본 열기
            </button>
            <Button
              label="역링크 보기"
              clickAction={() => router.push(nodePath(gid, 'backlinks'))}
              style={{
                width: '120px',
                height: '30px',
                padding: 0,
                background: '#ffffff',
                border: '1px solid #d1d5db',
                borderRadius: '6px',
                color: '#374151',
                fontSize: '12px',
              }}
            />
            <Button
              label="코드 그래프 보기"
              clickAction={() => router.push(codeGraphPath(gid))}
              style={{
                height: '30px',
                padding: '0 12px',
                background: '#ffffff',
                border: '1px solid #d1d5db',
                borderRadius: '6px',
                color: '#374151',
                fontSize: '12px',
              }}
            />
          </Stack>
        </Stack>

        {/* 오른쪽: 연결 노드 — 나가는 링크(→) + 역링크(←) */}
        <Stack style={{ width: '496px', flex: '0 0 496px', gap: '12px', paddingTop: '20px' }}>
          <Stack direction="horizontal" hAlign="between" style={{ alignItems: 'center' }}>
            <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>
              연결 노드 ({linkedCount})
            </Text>
            <Text style={{ color: '#9ca3af', fontSize: '11px' }}>
              크로스 버킷 링크 — gid 참조로 해석
            </Text>
          </Stack>

          {outLinks.map((item) => (
            <LinkCard key={`out-${item.gid}-${item.edgeType ?? ''}`} item={item} direction="out" currentBucketId={node.bucketId} bucketNames={bucketNames} />
          ))}
          {backLinks.map((item) => (
            <LinkCard key={`in-${item.gid}-${item.edgeType ?? ''}`} item={item} direction="in" currentBucketId={node.bucketId} bucketNames={bucketNames} />
          ))}

          {linkedCount === 0 && (
            <Text color="secondary" size="xsm">연결된 노드가 없습니다.</Text>
          )}

          {/* 검수 안내 — 목업 문구. 카운트는 API가 없어 목업 «검수 큐 대기 1건»의
              «1건»만 목 자료로 붙인다 (지시 304 (다)). */}
          <Stack
            style={{
              width: '496px',
              background: '#fffbeb',
              border: '1px solid #fde68a',
              borderRadius: '10px',
              padding: '12px 24px',
              gap: '4px',
            }}
          >
            <Text style={{ color: '#92400e', fontSize: '11px' }}>
              AMBIGUOUS 링크는 검수 승인 후 기본 그래프에 포함됩니다
            </Text>
          </Stack>
        </Stack>
      </Stack>

    </Stack>
  );
}
