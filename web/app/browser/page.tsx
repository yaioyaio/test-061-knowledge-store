'use client';

/**
 * 데이터 브라우저 화면 (화면 24) — 노드 상세 조회.
 * 규격: 목업 SCREEN-24-DATA-BROWSER, API 명세 §4.4.
 * 노드 입력 → 상세 조회 (source·excerpt 포함). Cypher 콘솔은 별도 (화이트리스트 뷰 권장).
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Stack, Text, TextInput } from '@astryxdesign/core';
import { Card } from '@astryxdesign/core/Card';
import { ScreenHeader } from '@/src/components/bucket-screen';
import { graph, NodeDetail, ApiError } from '@/src/lib/api';
import { formatNodeLabel } from '@/src/lib/node-label';
import { userMessage } from '@/src/lib/user-message';
import { useBucketNames } from '@/src/lib/use-bucket-names';

export default function DataBrowserPage() {
  const [gid, setGid] = useState('');
  const [node, setNode] = useState<NodeDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 버킷 이름 매핑 — 노드 상세 화면과 같은 방식 (목록 조회 실패해도 노드 표시는 계속).
  const bucketNames = useBucketNames();
  const router = useRouter();

  async function handleLookup() {
    if (!gid.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const result = await graph.getNode(gid.trim());
      setNode(result);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.problem.status === 404) {
          setError('노드를 찾을 수 없습니다.');
        } else if (err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '노드 조회에 실패했습니다.'));
        }
      } else {
        setError(userMessage(err, '노드 조회에 실패했습니다.'));
      }
      setNode(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <ScreenHeader title="데이터 브라우저" subtitle="노드 / 엣지 원자 데이터 열람" />
      <Card padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
        <Stack gap={2}>
          <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>노드 GID</Text>
          <Stack direction="horizontal" gap={2} style={{ alignItems: 'flex-end' }}>
            <TextInput label="GID" value={gid} onChange={setGid} placeholder="예: ws1:bucket-01:node-123" controlStyle={{ width: '420px' }} />
            <Button label={loading ? '조회 중…' : '조회'} isDisabled={loading || gid.trim().length === 0} style={{ height: '34px', background: '#2563eb', color: '#ffffff', fontSize: '13px', borderRadius: '6px' }} clickAction={handleLookup} />
          </Stack>
          {error && (<Text color="accent" role="alert">{error}</Text>)}
          <Text style={{ color: '#9ca3af', fontSize: '11px' }}>Cypher 콘솔은 화이트리스트 뷰 쿼리로 제한됩니다 (원시 중계 금지 — 확정 T-1).</Text>
        </Stack>
      </Card>

      {/* 노드 상세 */}
      {node && (
        <Card padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
        <Stack gap={3}>
          <Stack gap={2}>
            <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>{formatNodeLabel(node.label)}</Text>
            <Stack direction="horizontal" gap={2} hAlign="end">
              <Badge label={node.type} />
              <Badge label={node.confidenceTag} />
              {/* 노드 상세 응답에 버킷 이름은 없다 (GET /nodes/{gid}) — 버킷 목록 값으로 푼다.
                  목록에 없으면(조회 실패·아카이브) 식별자를 보여 준다. 노드 상세 화면과 같다. */}
              <Badge label={bucketNames[node.bucketId] || node.bucketId} />
            </Stack>
          </Stack>

          <Stack gap={2}>
            <Text weight="semibold">GID</Text>
            <Text color="secondary" size="xsm">
              {node.gid}
            </Text>
          </Stack>

          <Stack gap={2}>
            <Text weight="semibold">신뢰도</Text>
            <Text>{node.confidence.toFixed(2)}</Text>
          </Stack>

          <Stack gap={2}>
            <Text weight="semibold">소스</Text>
            <Text color="secondary" size="xsm">
              {node.source}
            </Text>
          </Stack>

          <Stack gap={2}>
            <Text weight="semibold">발췌</Text>
            <Text
              style={{
                whiteSpace: 'pre-wrap',
                fontFamily: 'var(--font-mono, monospace)',
              }}
            >
              {node.excerpt}
            </Text>
          </Stack>
        </Stack>
        </Card>
      )}


    </Stack>
  );
}