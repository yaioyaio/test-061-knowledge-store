'use client';

/**
 * 노드 상세 화면 (화면 17) — 노드 카드 + 연결 노드(링크·역링크).
 * 규격: 목업 SCREEN-17-NODE-DETAIL, API 명세 §4.4.
 * 진입: 통합 검색(07)·검수 큐(06) 결과 클릭 (요구사항 348행, NAV-MODEL).
 * 지시 35: gid는 콜론을 포함 — 라우트 매개변수는 디코딩하고 API 경로에는 인코딩한다.
 */

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text } from '@astryxdesign/core';
import {
  graph,
  buckets,
  ApiError,
  NodeDetail,
  NodeLinkItem,
} from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';
import { nodePath, decodeGid, codeGraphPath } from '@/src/lib/gid';

// 이 화면은 라우트 파라미터 gid로 조회한다 — 정적 프리렌더 금지.
export const dynamic = 'force-dynamic';

/** 신뢰도 태그 배지 variant (목업 색상 규칙). */
function tagVariant(tag: string): 'success' | 'warning' | 'error' | 'neutral' {
  if (tag === 'EXTRACTED') return 'success';
  if (tag === 'INFERRED') return 'warning';
  if (tag === 'AMBIGUOUS') return 'error';
  return 'neutral';
}

/** 연결 카드 — 나가는 링크(→) 또는 역링크(←). 지시 37: 크로스 버킷 대상·dangling 표시. */
function LinkCard({ item, direction }: { item: NodeLinkItem; direction: 'out' | 'in' }) {
  const prefix = direction === 'out' ? '→' : '←';
  return (
    <Stack
      gap={1}
      style={{
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-lg)',
        padding: 'var(--spacing-3)',
      }}
    >
      <Stack direction="horizontal" gap={2}>
        <Text weight="medium">
          {prefix} {item.label || item.gid}
        </Text>
        {item.dangling ? (
          <Badge label="대상을 찾을 수 없음" variant="warning" />
        ) : (
          item.confidenceTag && (
            <Badge label={item.confidenceTag} variant={tagVariant(item.confidenceTag)} />
          )
        )}
        {item.confidence != null && item.confidence < 1 && (
          <Text color="secondary" size="xsm">confidence {item.confidence}</Text>
        )}
      </Stack>
      {item.edgeType && (
        <Text color="secondary" size="xsm">관계: {item.edgeType}</Text>
      )}
      {/* 지시 37 D-27: 타 버킷 노드 — 대상 버킷 ID를 라벨 아래 표시 */}
      {item.gid.includes(':') && !item.dangling && (
        <Text color="secondary" size="xsm" style={{ fontFamily: 'var(--font-mono, monospace)' }}>
          {item.gid}
        </Text>
      )}
      {item.dangling && (
        <Text color="secondary" size="xsm">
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
  const [bucketNames, setBucketNames] = useState<Record<string, string>>({});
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
        // 버킷 이름 매핑 — 버킷 목록 조회는 best-effort (실패해도 노드 표시는 계속).
        buckets
          .list()
          .then((res) => {
            if (!active) return;
            const names: Record<string, string> = {};
            for (const b of res.items) names[b.id] = b.name;
            setBucketNames(names);
          })
          .catch(() => undefined);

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
      <Stack gap={4} padding={4}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  if (error || !node) {
    return (
      <Stack gap={4} padding={4}>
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
  const bucketLabel = bucketNames[node.bucketId] || node.bucketId;

  return (
    <Stack gap={4} padding={4}>
      {/* 제목 + 수동 링크 생성 진입 버튼 (NAV-MODEL: 노드 상세 상단 버튼) */}
      <Stack direction="horizontal" gap={2}>
        <Stack gap={1}>
          <Heading level={1}>노드 상세 + 링크</Heading>
          <Text color="secondary" size="xsm">
            전역 gid로 링크 생존성 보장 (R-ID-1) · 신뢰도 태그 스키마 내장 (P7)
          </Text>
        </Stack>
        <Stack hAlign="end">
          <Button
            label="수동 링크 생성"
            clickAction={() => router.push(nodePath(gid, 'link'))}
          />
        </Stack>
      </Stack>

      {/* 좌측: 노드 카드 */}
      <Stack
        gap={2}
        style={{
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--spacing-3)',
        }}
      >
        <Heading level={2}>{node.label}</Heading>
        <Stack direction="horizontal" gap={2}>
          <Badge label={node.confidenceTag} variant={tagVariant(node.confidenceTag)} />
          <Text color="secondary" size="xsm">confidence {node.confidence.toFixed(1)}</Text>
        </Stack>

        <Stack gap={1}>
          <Text color="secondary" size="xsm" weight="semibold">gid</Text>
          <Text size="xsm" style={{ fontFamily: 'var(--font-mono, monospace)' }}>{node.gid}</Text>
        </Stack>

        <Stack gap={1}>
          <Text color="secondary" size="xsm" weight="semibold">버킷 / 스토어</Text>
          <Text size="xsm">{bucketLabel}</Text>
        </Stack>

        <Stack gap={1}>
          <Text color="secondary" size="xsm" weight="semibold">출처</Text>
          <Text size="xsm" color="accent">{node.source}</Text>
        </Stack>

        <Stack gap={1}>
          <Text color="secondary" size="xsm" weight="semibold">본문 요약</Text>
          <Text size="xsm">{node.excerpt}</Text>
        </Stack>

        {/* 원본 열기 — 원본 마크다운 연동 없음 (목업 요소, API 없음 — 비활성 + 보고) */}
        {/* 역링크 보기 — 화면 27로 이동 */}
        <Stack direction="horizontal" gap={2}>
          <Button label="원본 열기" isDisabled />
          <Button
            label="역링크 보기"
            clickAction={() => router.push(nodePath(gid, 'backlinks'))}
          />
          {/* 코드 그래프 뷰 (화면 28)로 이동 — 지시 38 G6.
              유형 판정 기준이 없어(노드 유형은 인제스트가 주는 자유 문자열)
              유형 조건 없이 링크 단다. */}
          <Button
            label="코드 그래프 보기"
            clickAction={() => router.push(codeGraphPath(gid))}
          />
        </Stack>
      </Stack>

      {/* 우측: 연결 노드 — 나가는 링크(→) + 역링크(←) */}
      <Stack gap={2}>
        <Stack direction="horizontal" gap={2}>
          <Text weight="semibold">연결 노드 ({linkedCount})</Text>
          <Text color="secondary" size="xsm">크로스 버킷 링크 — gid 참조로 해석</Text>
        </Stack>

        {outLinks.map((item) => (
          <LinkCard key={`out-${item.gid}-${item.edgeType ?? ''}`} item={item} direction="out" />
        ))}
        {backLinks.map((item) => (
          <LinkCard key={`in-${item.gid}-${item.edgeType ?? ''}`} item={item} direction="in" />
        ))}

        {linkedCount === 0 && (
          <Text color="secondary" size="xsm">연결된 노드가 없습니다.</Text>
        )}

        {/* 검수 안내 — 목업 문구. 카운트는 API가 없어 문구만 표시 (보고). */}
        <Stack
          gap={1}
          style={{
            border: '1px solid var(--color-warning)',
            borderRadius: 'var(--radius-lg)',
            padding: 'var(--spacing-3)',
          }}
        >
          <Text weight="semibold" size="xsm">검수 큐 대기</Text>
          <Text color="secondary" size="xsm">
            AMBIGUOUS 링크는 검수 승인 후 기본 그래프에 포함됩니다
          </Text>
        </Stack>
      </Stack>

      {/* 하단 상태바 — 목업 형식 (스토어 수는 API가 없어 gid만 표시 — 보고) */}
      <Text color="secondary" size="xsm">
        노드 {node.gid}
      </Text>
    </Stack>
  );
}
