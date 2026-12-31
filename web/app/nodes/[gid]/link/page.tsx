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
import { Button, Stack, Text } from '@astryxdesign/core';
import { search, graph, ApiError, NodeDetail, NodeLinkItem, SearchItem } from '@/src/lib/api';
import { formatNodeLabel } from '@/src/lib/node-label';
import { userMessage } from '@/src/lib/user-message';
import { nodePath, decodeGid } from '@/src/lib/gid';
import { ScreenHeader } from '@/src/components/bucket-screen';
import {
  SCREEN23_MOCK_SOURCE_HINT_SUFFIX,
  SCREEN23_MOCK_SOURCE_SEARCH_HINT,
  SCREEN23_MOCK_TARGET_ROW,
} from '@/src/lib/mock/screen-23';
import { MockNote } from '@/src/components/mock-note';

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

  // 지시 340 항목 1·2: 2×2 카드 격자 — 각 카드 484×200, 가로 간격 20, 세로 간격
  // 24, 흰 바탕, 테두리 #d1d5db, 반지름 10, 패딩 18px 24px.
  const cardStyle: React.CSSProperties = {
    background: '#ffffff',
    border: '1px solid #d1d5db',
    borderRadius: '10px',
    padding: '18px 24px',
    minHeight: '200px',
  };
  // 지시 340 항목 4: 단계 번호 동그라미 — 지름 28 파란 배경에 흰 숫자 12px 700.
  const stepBadgeStyle: React.CSSProperties = {
    display: 'inline-flex',
    width: '28px',
    height: '28px',
    borderRadius: '50%',
    background: '#2563eb',
    color: '#ffffff',
    fontSize: '12px',
    fontWeight: 700,
    alignItems: 'center',
    justifyContent: 'center',
    flex: '0 0 28px',
  };
  // 지시 340 항목 4: 단계 제목 15px 700 #111827.
  const stepTitleStyle: React.CSSProperties = { fontSize: '15px', fontWeight: 700, color: '#111827' };

  return (
    // 지시 340 항목 1·3: 본문 폭 988 (x=252~1240), 첫 줄 y=72 — 최상위 패딩
    // 8px 16px 16px. 제목·부제는 공용 ScreenHeader(20px 700 / 13px #6b7280).
    // 지시 349 화면 23 항목 1: maxWidth 1020px — 안내 상자와 아래 단추 2개가
    // 카드(1240)와 같은 오른쪽 끝에 닿는다 (화면 22 항목 1과 같은 원인).
    <Stack gap={4} style={{ padding: '8px 16px 16px', maxWidth: '1020px' }}>
      <ScreenHeader
        title="수동 링크 생성"
        subtitle="자동 추출 외 경로 (Q5 확정: 수동 생성 포함) · gid 참조로 버킷 간 링크 — 링크 스토어(F3)에 기록"
      />

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 지시 340 항목 1: 2×2 격자 — ①시작 노드 ②관계 타입 / ③대상 노드 ④메모 + 확인
          지시 352 화면 23 항목 1: 격자 위 여백 12px — 윗줄 카드 시작 y=143 (목업 145). */}
      <div style={{ display: 'grid', gridTemplateColumns: '484px 484px', columnGap: '20px', rowGap: '24px', marginTop: '12px' }}>
        {/* ① 시작 노드 — 현재 노드 표시 (변경 검색은 비활성 — 지시 35 범위, 보고) */}
        <Stack
          gap={1}
          style={cardStyle}
        >
          <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
            <span style={stepBadgeStyle}>1</span>
            <Text style={stepTitleStyle}>시작 노드</Text>
          </Stack>
          {/* 지시 340 항목 5: 고르기 상자 모양(436×36 · 바탕 #f9fafb · 테두리
              #d1d5db · 반지름 6) 안에 이름 13px #111827 + 오른쪽 «▾». 유형은
              이름 앞 글자(Badge 는 목업에 없음). 지시 349 화면 23 항목 2: 줄 간격 —
              제목 아래 6px, gid 아래 6px, 검색 안내까지 (목업 +55/+112/+137/+167). */}
          <Stack
            direction="horizontal"
            hAlign="between"
            style={{
              marginTop: '6px',
              height: '36px',
              background: '#f9fafb',
              border: '1px solid #d1d5db',
              borderRadius: '6px',
              padding: '0 16px',
              alignItems: 'center',
            }}
          >
            <Text style={{ fontSize: '13px', color: '#111827' }}>
              {sourceNode ? `${sourceNode.type}: ${formatNodeLabel(sourceNode.label)}` : formatNodeLabel(null)}
            </Text>
            {/* «▾» — 고르기 상자 모양 장식 (목업 그대로, data-mock). */}
            <span data-mock="true" style={{ color: '#9ca3af', fontSize: '12px' }}>▾</span>
          </Stack>
          {/* 지시 340 항목 5: gid 12px 모노 #6b7280 (긴 gid 는 …). 지시 349 항목 2:
              상자 아래 10px. */}
          <Text style={{ marginTop: '10px', fontSize: '12px', color: '#6b7280', fontFamily: 'var(--font-mono, monospace)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{gid}</Text>
          {/* 지시 326 (다): 목업 «현재 보고 있는 노드 — 클릭 변경으로 다른 노드
              시작도 가능»(:59)의 뒷부분 — 시작 노드 변경 검색은 지시 35 범위에서
              비활성이라 클릭 변경 동작이 없고 목업 글자만 목 자료로 붙인다.
              지시 349 화면 23 항목 2: 위 줄 아래 6px. */}
          <Stack direction="horizontal" gap={1} style={{ marginTop: '6px' }}>
            <Text style={{ fontSize: '11px', color: '#9ca3af' }}>현재 보고 있는 노드</Text>
            <Text style={{ fontSize: '11px', color: '#9ca3af' }} data-mock="true">{SCREEN23_MOCK_SOURCE_HINT_SUFFIX}</Text>
          </Stack>
          {/* 지시 326 (다): 목업 시작 노드 칸의 검색 안내(:60) — 시작 노드 변경
              검색이 없어 안내 글자만 목 자료로 그린다. 지시 349 항목 2: 위 줄
              아래 10px. */}
          <Text style={{ marginTop: '10px', fontSize: '11px', color: '#6b7280' }} data-mock="true">{SCREEN23_MOCK_SOURCE_SEARCH_HINT}</Text>
        </Stack>

        {/* ② 관계 타입 — 스키마 §5.5 목록 (서버는 유형 미검증 — 보고) */}
        <Stack
          gap={2}
          style={cardStyle}
        >
          <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
            <span style={stepBadgeStyle}>2</span>
            <Text style={stepTitleStyle}>관계 타입</Text>
          </Stack>
          {/* 지시 340 항목 6: 한 줄 — 관계 타입 고르기(200×36) · «방향» 글자 ·
              «단방향 →» 상자(176×36, 목 자료). */}
          <Stack direction="horizontal" gap={2} style={{ gap: '16px', alignItems: 'center' }}>
            <select
              aria-label="관계 타입"
              value={linkType}
              onChange={(e) => setLinkType(e.target.value)}
              style={{
                width: '200px',
                height: '36px',
                background: '#f9fafb',
                border: '1px solid #d1d5db',
                borderRadius: '6px',
                padding: '0 12px',
                fontSize: '13px',
                color: '#111827',
              }}
            >
              {LINK_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <Text style={{ fontSize: '12px', color: '#6b7280' }}>방향</Text>
            <span data-mock="true" style={{ display: 'inline-flex', alignItems: 'center', width: '176px', height: '36px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', padding: '0 16px', fontSize: '13px', color: '#111827' }}>단방향 →</span>
          </Stack>
          {/* 지시 340 항목 7: 머리글 11px 700 #6b7280, 관계 두 줄 12px #374151,
              마지막 줄 11px #9ca3af. 지시 349 화면 23 항목 5: 머리글 위 8px, 글자
              줄간격 16px. 지시 352 화면 23 항목 2: 관계 세 줄에 위 여백 -4px —
              카드 간격 8px 와 합쳐 줄 간격 20px (목업 261/283/303/325). */}
          <Text style={{ marginTop: '8px', fontSize: '11px', fontWeight: 700, color: '#6b7280', lineHeight: '16px' }}>사용 가능 관계 (스키마 §5.5)</Text>
          <Text style={{ marginTop: '-4px', fontSize: '12px', color: '#374151', lineHeight: '16px' }}>USES · DECIDES · DOCUMENTS · ABOUT · OWNED_BY</Text>
          <Text style={{ marginTop: '-4px', fontSize: '12px', color: '#374151', lineHeight: '16px' }}>IMPLEMENTS · CALLS · IMPORTS · REFERENCES · SIMILAR_TO</Text>
          <Text style={{ marginTop: '-4px', fontSize: '11px', color: '#9ca3af', lineHeight: '16px' }}>스키마 외 관계는 확장 시 정의 필요</Text>
        </Stack>

        {/* ③ 대상 노드 — 검색 제안 목록 (통합 검색으로 해소) */}
        <Stack
          gap={2}
          style={cardStyle}
        >
          <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
            <span style={stepBadgeStyle}>3</span>
            <Text style={stepTitleStyle}>대상 노드</Text>
          </Stack>
          {/* 지시 340 항목 8: 목업은 입력만(436×36 · #f9fafb · 안내 글자 13px) —
              입력 위 글자 없음 (라벨 숨김, 접근 이름은 유지). 지시 349 화면 23
              항목 3: TextInput 부품의 controlStyle fontSize 가 입력 글자에 안
              먹어(부품 내부 스타일) 문서대로 직접 input 으로 바꾼다 — 접근 이름
              은 aria-label 로 유지한다. 안내 글자 색은 전역 ::placeholder 규칙이
              없으면 브라우저 기본 회색(문서 지시). */}
          <input
            aria-label="대상 노드 검색"
            value={targetQuery}
            onChange={(e) => void handleTargetSearch(e.target.value)}
            placeholder="대상 노드 검색… (이름 / gid)"
            style={{ height: '36px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px', padding: '0 16px', color: '#111827' }}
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
              <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}><Text data-mock="true" style={{ color: '#111827', fontSize: '13px', fontWeight: 600 }}>{SCREEN23_MOCK_TARGET_ROW.title}</Text><MockNote /></Stack>
              <Text data-mock="true" style={{ color: '#6b7280', fontSize: '10px', fontFamily: 'var(--font-mono, monospace)' }}>{SCREEN23_MOCK_TARGET_ROW.sub}</Text>
            </Stack>
          )}
          {/* 지시 340 항목 12: 실제 후보 줄 — 고른 줄은 목업 행 모양(#eff6ff ·
              #bfdbfe), 안 고른 줄은 흰 바탕(#ffffff · #e5e7eb). 줄 전체를 눌러
              고르게 한다 (버튼도 그대로 동작). */}
          {targets.map((item) => (
            <Stack
              key={item.gid}
              gap={1}
              role="button"
              tabIndex={0}
              onClick={() => setTarget(item)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setTarget(item); }}
              style={{
                background: target?.gid === item.gid ? '#eff6ff' : '#ffffff',
                border: target?.gid === item.gid ? '1px solid #bfdbfe' : '1px solid #e5e7eb',
                borderRadius: '6px',
                padding: '6px 16px',
                minHeight: '44px',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <Button
                label={formatNodeLabel(item.label)}
                clickAction={() => setTarget(item)}
              />
              <Text style={{ fontSize: '10px', color: '#6b7280', fontFamily: 'var(--font-mono, monospace)' }}>
                {item.bucketName ? `${item.gid} · ${item.bucketName}` : item.gid}
              </Text>
            </Stack>
          ))}
          {target && (
            <Text style={{ fontSize: '12px', color: '#374151' }}>선택됨: {formatNodeLabel(target.label)}</Text>
          )}
          <Text style={{ fontSize: '11px', color: '#9ca3af' }}>크로스 버킷 대상 선택 가능 — gid로 해석되므로 버킷 위치 무관</Text>
        </Stack>

        {/* ④ 메모 + 확인 */}
        <Stack
          gap={2}
          style={cardStyle}
        >
          <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
            <span style={stepBadgeStyle}>4</span>
            <Text style={stepTitleStyle}>메모 + 확인</Text>
          </Stack>
          {/* 지시 340 항목 9: 메모 입력 436×56 (두 줄 높이) — 위에 글자 없음
              (라벨 숨김, 접근 이름은 유지). 지시 349 화면 23 항목 3: 메모는 두 줄
              상자가 필요해 직접 textarea 로 바꾼다 (TextInput 은 한 줄 input 만
              그리고 controlStyle fontSize 가 입력 글자에 안 먹음 — 위 ③과 같은
              이유). 안내 글자는 상자 위쪽에서 시작(resize 없음). */}
          <textarea
            aria-label="링크 메모"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="링크 메모 (선택) — 왜 이 관계인지 근거 기록"
            style={{ height: '56px', resize: 'none', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '12px', padding: '10px 16px', color: '#111827', fontFamily: 'inherit' }}
          />
          {/* 지시 340 항목 9: «미리보기» 12px 700 #6b7280, 미리보기 줄 13px
              #111827 (관계 부분 파랑 굵게), 신뢰도 줄 11px #9ca3af. 대상 선택
              전 미리보기 줄은 목업에 있으나 실제 대상이 없으면 실제 미리보기가
              불가능 — 기존 «대상을 선택하면…» 안내를 유지한다 (지휘자 판단:
              실제 기능 안내 글은 지우지 않는다 — 보고 ⑤). */}
          <Text style={{ fontSize: '12px', fontWeight: 700, color: '#6b7280' }}>미리보기</Text>
          <Text style={{ fontSize: '13px', color: '#111827' }}>
            {target ? (
              <>
                {sourceNode ? formatNodeLabel(sourceNode.label) : gid} <span style={{ color: '#2563eb', fontWeight: 700 }}>—{linkType}→</span> {target.label ? formatNodeLabel(target.label) : target.gid}
              </>
            ) : (
              // 지시 349 화면 23 항목 4: 미리보기 자리 안내 글자 13px (목업).
              <Text color="secondary" style={{ fontSize: '13px' }}>대상을 선택하면 미리보기가 표시됩니다.</Text>
            )}
          </Text>
          <Text style={{ fontSize: '11px', color: '#9ca3af' }}>신뢰도: MANUAL 1.0 (사용자 직접 지정 — 추출 신뢰도와 분리)</Text>
        </Stack>
      </div>

      {/* 지시 340 항목 10: 안내 상자 — 바탕 #eff6ff, 테두리 #bfdbfe, 반지름 10,
          첫 줄 12px 600 #1d4ed8, 둘째 줄 11px #1e40af. */}
      <Stack
        gap={1}
        style={{
          background: '#eff6ff',
          border: '1px solid #bfdbfe',
          borderRadius: '10px',
          padding: '16px 24px',
          minHeight: '72px',
        }}
      >
        <Text style={{ fontSize: '12px', fontWeight: 600, color: '#1d4ed8' }}>수동 링크는 링크 스토어(F3)에 gid 참조로 기록됩니다</Text>
        <Text style={{ fontSize: '11px', color: '#1e40af' }}>
          버킷 재배치·통합 모드 전환에도 생존하며, 역링크 뷰(N6)에 즉시 반영됩니다. 원본 데이터는 변경되지 않습니다.
        </Text>
      </Stack>

      {/* 지시 340 항목 11: 취소(84×34 흰 바탕) · 링크 생성(92×34 파랑) 단추. */}
      <Stack direction="horizontal" gap={2} hAlign="end" style={{ gap: '12px' }}>
        <Button
          label="취소"
          clickAction={() => router.push(nodePath(gid))}
          style={{ width: '84px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px' }}
        />
        <Button
          label={creating ? '생성 중…' : '링크 생성'}
          isDisabled={!target || creating}
          clickAction={() => void handleCreate()}
          style={{ width: '92px', height: '34px', background: '#2563eb', border: 'none', borderRadius: '6px', color: '#ffffff', fontSize: '13px' }}
        />
      </Stack>
    </Stack>
  );
}
