'use client';

/**
 * 그래프 탐색기 화면 (화면 08) — 버킷 노드 목록 탐색.
 * 규격: 목업 SCREEN-08-GRAPH-EXPLORER, API 명세 §4.4 GET /graph/explore.
 * 시각적 에디터는 보류(부록 C.3) — 목록 뷰로 시작, 노드 생성/수정 없음.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text } from '@astryxdesign/core';
import { graph, GraphNode, CommunityItem, ApiError } from '@/src/lib/api';
import { formatNodeLabel } from '@/src/lib/node-label';
import { userMessage } from '@/src/lib/user-message';

const CONFIDENCE_OPTIONS = [
  { value: 'all', label: '전체' },
  { value: 'exclude-ambiguous', label: '모호 제외' },
];

export default function GraphExplorerPage() {
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [communities, setCommunities] = useState<CommunityItem[]>([]);
  const [meta, setMeta] = useState<{
    storesQueried: number;
    nodeCount: number;
    edgeCount?: number;
  } | null>(null);
  const [confidence, setConfidence] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    async function load() {
      try {
        const res = await graph.explore(undefined, 200, confidence);
        setNodes(res.nodes);
        setMeta(res.meta);
        // 커뮤니티 목록 로드 (화면 08 범례 — SDD §2.5)
        const commRes = await graph.communities();
        setCommunities(commRes.items);
      } catch (err) {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '그래프를 불러오지 못했습니다.'));
        }
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [confidence, router]);

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Heading level={1}>그래프 탐색기</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 신뢰도 필터 */}
      <Stack direction="horizontal" gap={2}>
        {CONFIDENCE_OPTIONS.map((opt) => (
          <Button
            key={opt.value}
            label={opt.label}
            isDisabled={confidence === opt.value}
            clickAction={() => {
              if (opt.value !== confidence) {
                setLoading(true);
                setError(null);
                setConfidence(opt.value);
              }
            }}
          />
        ))}
      </Stack>

      {loading ? (
        <Text color="secondary">불러오는 중…</Text>
      ) : (
        <>
          {meta && (
            <Text color="secondary">
              노드 {meta.nodeCount}개
              {/* 지시 157 가: 서버가 주는데 화면이 안 쓰던 간선 수. 값이 없으면 싣지 않는다. */}
              {meta.edgeCount !== undefined && <> · 간선 {meta.edgeCount}개</>}
              {` · 스토어 ${meta.storesQueried}개 조회`}
            </Text>
          )}

          {/* 커뮤니티 범례 (화면 08 — SDD §2.5 커뮤니티 색상·크기 범례) */}
          {communities.length > 0 && (
            <Stack gap={1}>
              <Heading level={3}>커뮤니티</Heading>
              <Stack direction="horizontal" gap={2} style={{ flexWrap: 'wrap' }}>
                {communities.map((c) => (
                  <Stack key={c.id} direction="horizontal" gap={1}>
                    <span
                      style={{
                        display: 'inline-block',
                        width: '12px',
                        height: '12px',
                        borderRadius: 'var(--radius-full)',
                        backgroundColor: c.color,
                      }}
                    />
                    <Text size="xsm">{formatNodeLabel(c.label)} ({c.size})</Text>
                  </Stack>
                ))}
              </Stack>
            </Stack>
          )}

          {nodes.length === 0 ? (
            <Text color="secondary">
              노드가 없습니다. 인제스트 후 그래프가 채워집니다.
            </Text>
          ) : (
            <Stack gap={2}>
              {nodes.map((node) => (
                <Stack key={node.gid} gap={1}>
                  <Stack direction="horizontal" gap={2} hAlign="end">
                    <Text weight="medium">{formatNodeLabel(node.label)}</Text>
                    <Badge label={node.type} />
                    <Badge label={node.confidenceTag} />
                    <Badge label={node.bucketName} />
                    {node.communityId && <Badge label={node.communityId} />}
                  </Stack>
                  <Text color="secondary" size="xsm">
                    {node.gid}
                  </Text>
                </Stack>
              ))}
            </Stack>
          )}
        </>
      )}
    </Stack>
  );
}