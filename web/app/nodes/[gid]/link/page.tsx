'use client';

/**
 * 수동 링크 생성 화면 (화면 23) — 시작 노드·관계 타입·대상 노드·메모.
 * 규격: 목업 SCREEN-23-LINK-CREATE, API 명세 §4.4 POST /nodes/{gid}/links (Q5).
 * 진입: 노드 상세(17) 상단 버튼 (NAV-MODEL).
 * 지시 35: 대상 노드 선택은 검색 제안(GET /search/suggest)이 라벨만 반환해
 * gid를 못 만드므로 통합 검색(GET /search)으로 해소한다 (보고).
 * 유형 목록은 서버가 허용하는 값 — 서버는 유형을 검증하지 않으므로 스키마 §5.5 목록을 쓴다 (보고).
 */

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text, TextInput } from '@astryxdesign/core';
import { search, graph, ApiError, NodeDetail, NodeLinkItem, SearchItem } from '@/src/lib/api';
import { formatNodeLabel } from '@/src/lib/node-label';
import { userMessage } from '@/src/lib/user-message';
import { nodePath, decodeGid } from '@/src/lib/gid';
import {
  SCREEN23_MOCK_SOURCE_HINT_SUFFIX,
  SCREEN23_MOCK_SOURCE_SEARCH_HINT,
  SCREEN23_MOCK_TARGET_ROW,
} from '@/src/lib/mock/screen-23';

// 이 화면은 라우트 파라미터 gid로 동작한다 — 정적 프리렌더 금지.
export const dynamic = 'force-dynamic';

/** 사용 가능 관계 (스키마 §5.5) — 서버가 허용하는 값. 서버는 유형을 검증하지 않는다 (보고). */
const LINK_TYPES = [
  'USES',
  'DECIDES',
  'DOCUMENTS',
  'ABOUT',
  'OWNED_BY',
  'IMPLEMENTS',
  'CALLS',
  'IMPORTS',
  'REFERENCES',
  'SIMILAR_TO',
] as const;

export default function LinkCreatePage() {
  const router = useRouter();
  const params = useParams();
  const rawGid = typeof params.gid === 'string' ? params.gid : '';
  const gid = decodeGid(rawGid);

  const [linkType, setLinkType] = useState<string>('REFERENCES');
  const [targetQuery, setTargetQuery] = useState('');
  const [targets, setTargets] = useState<SearchItem[]>([]);
  const [target, setTarget] = useState<NodeLinkItem | null>(null);
  const [note, setNote] = useState('');
  const [searching, setSearching] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sourceNode, setSourceNode] = useState<NodeDetail | null>(null);

  useEffect(() => {
    let active = true;
    graph.getNode(gid).then((res) => { if (active) setSourceNode(res); }).catch(() => undefined);
    return () => { active = false; };
  }, [gid]);

  /** 대상 노드 검색 — 통합 검색으로 이름·gid 매칭 (목업 제안 목록 방식). */
  async function handleTargetSearch(value: string) {
    setTargetQuery(value);
    setTarget(null);
    if (value.trim().length === 0) {
      setTargets([]);
      return;
    }
    setSearching(true);
    try {
      const res = await search.query(value.trim(), 10);
      setTargets(res.items);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) {
        router.replace('/login');
      } else {
        setError(userMessage(err, '대상 노드 검색에 실패했습니다.'));
      }
      setTargets([]);
    } finally {
      setSearching(false);
    }
  }

  /** 링크 생성 — 자기 자신(422)·중복(409)은 서버 메시지를 그대로 보여 준다. */
  async function handleCreate() {
    if (!target) return;
    setCreating(true);
    setError(null);
    try {
      await graph.createLink(gid, {
        targetGid: target.gid,
        linkType,
        note: note.trim() || undefined,
      });
      // 성공 시 노드 상세로 — 목록은 상세 재조회로 갱신된다.
      router.push(nodePath(gid));
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.problem.status === 409) {
          setError(err.problem.detail ?? '이미 같은 링크(소스·대상·유형)가 기록돼 있습니다.');
        } else if (err.problem.status === 422) {
          setError(err.problem.detail ?? '자기 자신으로의 링크는 생성할 수 없습니다.');
        } else if (err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(err.problem.detail ?? '링크 생성에 실패했습니다.');
        }
      } else {
        setError(userMessage(err, '링크 생성에 실패했습니다.'));
      }
    } finally {
      setCreating(false);
    }
  }

  return (
    <Stack gap={4} padding={4}>
      <Heading level={1}>수동 링크 생성</Heading>
      <Text color="secondary" size="xsm">
        자동 추출 외 경로 (Q5 확정: 수동 생성 포함) · gid 참조로 버킷 간 링크 — 링크 스토어(F3)에 기록
      </Text>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 1단계: 시작 노드 — 현재 노드 표시 (변경 검색은 비활성 — 지시 범위, 보고) */}
      <Stack
        gap={1}
        style={{
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--spacing-3)',
        }}
      >
        <Stack direction="horizontal" gap={2}>
          <Badge label="1" />
          <Text weight="semibold">시작 노드</Text>
        </Stack>
        <Stack
          gap={1}
          style={{
            backgroundColor: 'var(--color-surface)',
            borderRadius: 'var(--radius-md)',
            padding: 'var(--spacing-2)',
          }}
        >
          {sourceNode ? (
            <>
              <Stack direction="horizontal" gap={2}>
                <Text weight="semibold">{formatNodeLabel(sourceNode.label)}</Text>
                <Badge label={sourceNode.type} />
              </Stack>
              <Text size="xsm" style={{ fontFamily: 'var(--font-mono, monospace)' }}>{gid}</Text>
              {/* 지시 326 (다): 목업 «현재 보고 있는 노드 — 클릭 변경으로 다른 노드
                  시작도 가능»(:59)의 뒷부분 — 시작 노드 변경 검색은 지시 35 범위에서
                  비활성이라 클릭 변경 동작이 없고 목업 글자만 목 자료로 붙인다. */}
              <Stack direction="horizontal" gap={1}>
                <Text color="secondary" size="xsm">현재 보고 있는 노드</Text>
                <Text color="secondary" size="xsm" data-mock="true">{SCREEN23_MOCK_SOURCE_HINT_SUFFIX}</Text>
              </Stack>
            </>
          ) : (
            <>
              <Text size="xsm" style={{ fontFamily: 'var(--font-mono, monospace)' }}>{gid}</Text>
              <Stack direction="horizontal" gap={1}>
                <Text color="secondary" size="xsm">현재 보고 있는 노드</Text>
                <Text color="secondary" size="xsm" data-mock="true">{SCREEN23_MOCK_SOURCE_HINT_SUFFIX}</Text>
              </Stack>
            </>
          )}
        </Stack>
        {/* 지시 326 (다): 목업 시작 노드 칸의 검색 안내(:60) — 시작 노드 변경
            검색이 없어 안내 글자만 목 자료로 그린다. */}
        <Text color="secondary" size="xsm" data-mock="true">{SCREEN23_MOCK_SOURCE_SEARCH_HINT}</Text>
      </Stack>

      {/* 2단계: 관계 타입 — 스키마 §5.5 목록 (서버는 유형 미검증 — 보고) */}
      <Stack
        gap={2}
        style={{
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--spacing-3)',
        }}
      >
        <Stack direction="horizontal" gap={2}>
          <Badge label="2" />
          <Text weight="semibold">관계 타입</Text>
        </Stack>
        <select
          aria-label="관계 타입"
          value={linkType}
          onChange={(e) => setLinkType(e.target.value)}
          style={{
            border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-md)',
            padding: 'var(--spacing-2)',
            backgroundColor: 'var(--color-surface)',
          }}
        >
          {LINK_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <Text color="secondary" size="xsm">방향: 단방향 →</Text>
        <Text color="secondary" size="xsm">사용 가능 관계 (스키마 §5.5)</Text>
        <Text size="xsm">USES · DECIDES · DOCUMENTS · ABOUT · OWNED_BY</Text>
        <Text size="xsm">IMPLEMENTS · CALLS · IMPORTS · REFERENCES · SIMILAR_TO</Text>
        <Text color="secondary" size="xsm">스키마 외 관계는 확장 시 정의 필요</Text>
      </Stack>

      {/* 3단계: 대상 노드 — 검색 제안 목록 (통합 검색으로 해소) */}
      <Stack
        gap={2}
        style={{
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--spacing-3)',
        }}
      >
        <Stack direction="horizontal" gap={2}>
          <Badge label="3" />
          <Text weight="semibold">대상 노드</Text>
        </Stack>
        <TextInput
          label="대상 노드 검색"
          value={targetQuery}
          onChange={(v) => void handleTargetSearch(v)}
          placeholder="대상 노드 검색… (이름 / gid)"
        />
        {searching && <Text color="secondary" size="xsm">검색 중…</Text>}
        {!searching && targetQuery.trim().length > 0 && targets.length === 0 && (
          <Text color="secondary" size="xsm">대상이 없습니다.</Text>
        )}
        {/* 지시 326 (다): 후보 목록이 비어 있는 상태(검색 전·결과 없음)에서만 목업
            «대상 노드» 검색 결과 예시 행(:82-84)을 목 자료로 그린다 (지시 6 — 실제
            후보 행이 있는 자리에는 섞지 않는다). 행 모양은 목업 그대로(높이 44·
            바탕 #eff6ff·테두리 #bfdbfe·반지름 6), 눌러도 아무 일도 하지 않는다. */}
        {!searching && targets.length === 0 && (
          <Stack
            gap={0}
            style={{
              minHeight: '44px',
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              borderRadius: '6px',
              padding: '6px 16px',
              justifyContent: 'center',
            }}
          >
            <Text data-mock="true" style={{ color: '#111827', fontSize: '13px', fontWeight: 600 }}>{SCREEN23_MOCK_TARGET_ROW.title}</Text>
            <Text data-mock="true" style={{ color: '#6b7280', fontSize: '10px', fontFamily: 'var(--font-mono, monospace)' }}>{SCREEN23_MOCK_TARGET_ROW.sub}</Text>
          </Stack>
        )}
        {targets.map((item) => (
          <Stack
            key={item.gid}
            gap={1}
            style={{
              border: target?.gid === item.gid
                ? '2px solid var(--color-accent)'
                : '1px solid var(--color-border)',
              borderRadius: 'var(--radius-md)',
              padding: 'var(--spacing-2)',
            }}
          >
            <Button
              label={formatNodeLabel(item.label)}
              clickAction={() => setTarget(item)}
            />
            <Text color="secondary" size="xsm" style={{ fontFamily: 'var(--font-mono, monospace)' }}>
              {item.bucketName ? `${item.gid} · ${item.bucketName}` : item.gid}
            </Text>
          </Stack>
        ))}
        {target && (
          <Text size="xsm">선택됨: {formatNodeLabel(target.label)}</Text>
        )}
        <Text color="secondary" size="xsm">크로스 버킷 대상 선택 가능 — gid로 해석되므로 버킷 위치 무관</Text>
      </Stack>

      {/* 4단계: 메모 + 확인 */}
      <Stack
        gap={2}
        style={{
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--spacing-3)',
        }}
      >
        <Stack direction="horizontal" gap={2}>
          <Badge label="4" />
          <Text weight="semibold">메모 + 확인</Text>
        </Stack>
        <TextInput
          label="링크 메모"
          value={note}
          onChange={setNote}
          placeholder="링크 메모 (선택) — 왜 이 관계인지 근거 기록"
        />
        <Text color="secondary" size="xsm" weight="semibold">미리보기</Text>
        <Text size="xsm">
          {target ? (
            <>
              {sourceNode ? formatNodeLabel(sourceNode.label) : gid} <Text color="accent" weight="bold">—{linkType}→</Text> {target.label ? formatNodeLabel(target.label) : target.gid}
            </>
          ) : (
            <Text color="secondary">대상을 선택하면 미리보기가 표시됩니다.</Text>
          )}
        </Text>
        <Text color="secondary" size="xsm">신뢰도: MANUAL 1.0 (사용자 직접 지정 — 추출 신뢰도와 분리)</Text>
      </Stack>

      {/* 안내 박스 + 취소/생성 */}
      <Stack
        gap={1}
        style={{
          border: '1px solid var(--color-accent-muted)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--spacing-3)',
        }}
      >
        <Text weight="semibold" size="xsm">수동 링크는 링크 스토어(F3)에 gid 참조로 기록됩니다</Text>
        <Text color="secondary" size="xsm">
          버킷 재배치·통합 모드 전환에도 생존하며, 역링크 뷰(N6)에 즉시 반영됩니다. 원본 데이터는 변경되지 않습니다.
        </Text>
      </Stack>

      <Stack direction="horizontal" gap={2} hAlign="end">
        <Button label="취소" clickAction={() => router.push(nodePath(gid))} />
        <Button
          label={creating ? '생성 중…' : '링크 생성'}
          isDisabled={!target || creating}
          clickAction={() => void handleCreate()}
        />
      </Stack>
    </Stack>
  );
}
