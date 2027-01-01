'use client';

/**
 * 태그 화면 (화면 11) — 태그 정의 목록 + 생성 + 삭제.
 * 규격: 목업 SCREEN-11-TAG-MANAGE, API 명세 §4.9.
 * R-TAG-3: 태그 정의는 버킷 아카이브와 무관하게 보존.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Button,
  Stack,
  Text,
  TextInput,
} from '@astryxdesign/core';
import { Card } from '@astryxdesign/core/Card';
import { ScreenHeader } from '@/src/components/bucket-screen';
import { MockNote } from '@/src/components/mock-note';
import { tags, search, TagItem, TagRule, ApiError, SearchItem } from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';
import { tagOriginKind, tagOriginLabel } from '@/src/lib/tag-origin';
import {
  SCREEN11_MOCK_BUCKET_RELATION_HEADER,
  SCREEN11_MOCK_BUCKET_RELATION_LINES,
  SCREEN11_MOCK_POLICY_LINES,
  SCREEN11_MOCK_POLICY_TITLE,
  SCREEN11_MOCK_POLICY_WARN,
  SCREEN11_MOCK_RULE_LINES,
  SCREEN11_MOCK_RULE_NOTE,
  // 지시 413: 예시 태그 행(SCREEN11_MOCK_TAG_ROWS)·«적용 대상 버킷» 섹션
  // (SCREEN11_MOCK_APPLY_TARGET_HEADER·SCREEN11_MOCK_ALL_BUCKETS_CHIP)은 제거 —
  // 태그 목록은 실제 API 에서 오고 버킷별 적용 수는 주는 API 가 없다. 목 상수
  // 파일 상수는 삭제하지 않는다.
} from '@/src/lib/mock/screen-11';

function tagDotColor(color?: string): string { return color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#2563eb'; }

/** 수동/자동 부여 배지 (지시 312 (나)) — 행에서는 testId="tag-origin", 상세 머리에서는 testid 없이 그린다.
 *  지시 413: 카운트가 둘 다 없으면(kind === 'none') 부여 출처를 알 수 없는 태그다 —
 *  «수동» 배지를 지어내지 않고 배지 자리를 비운다 (값처럼 읽히는데 사실이 아닌 고정 글 — 규칙 (B)). */
function OriginBadge({ item, testId }: { item: TagItem; testId?: string }) {
  const kind = tagOriginKind(item.manualCount, item.autoCount);
  const label = tagOriginLabel(kind, item.manualCount, item.autoCount);
  if (kind === 'none') {
    return null;
  }
  const base: Record<string, string> = { height: '20px', lineHeight: '20px', borderRadius: '10px', fontSize: '10px', textAlign: 'center', padding: '0', width: '60px', flex: '0 0 auto', minWidth: '60px', alignSelf: 'flex-start' };
  const extra: Record<string, string> = kind === 'manual' ? { background: '#ecfdf5', color: '#047857' } : kind === 'auto' ? { background: '#ffffff', border: '1px solid #bfdbfe', color: '#1d4ed8' } : { background: '#f3f4f6', color: '#374151' };
  return <Text data-testid={testId} data-origin={kind} style={{ ...base, ...extra }}>{label}</Text>;
}

export default function TagsPage() {
  const [items, setItems] = useState<TagItem[]>([]);
  const [rules, setRules] = useState<TagRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [tagQuery, setTagQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 지시 438: 태그 삭제 중 상태 — 누른 행의 단추를 비활성으로 둔다.
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // 지시 335: 행 선택(상세 카드), «+ 태그 생성» 펼침, «규칙 편집» 펼침, 일괄 부여·해제 펼침.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [ruleEditOpen, setRuleEditOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  // 규칙 폼 상태 (지시 30).
  const [ruleName, setRuleName] = useState('');
  const [ruleExpression, setRuleExpression] = useState('');
  const [ruleTagId, setRuleTagId] = useState('');
  const [ruleError, setRuleError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    load();
  }, []);

  async function load() {
    try {
      const res = await tags.list();
      setItems(res.items);
      const rl = await tags.listRules();
      setRules(rl.rules);
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) {
        router.replace('/login');
      } else {
        setError(userMessage(err, '태그 목록을 불러오지 못했습니다.'));
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate() {
    if (!newName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      await tags.create(newName.trim());
      setNewName('');
      await load();
    } catch (err) {
      setError(userMessage(err, '태그 생성에 실패했습니다.'));
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(id: string) {
    const ok = window.confirm('이 태그를 삭제할까요? 노드에 붙은 이 태그와 자동 부여 규칙이 함께 사라집니다.');
    if (!ok) return;
    setDeletingId(id);
    try {
      await tags.remove(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError(userMessage(err, '태그 삭제에 실패했습니다.'));
    } finally {
      setDeletingId(null);
    }
  }

  async function handleSave(id: string) {
    const original = items.find((item) => item.id === id)?.name ?? '';
    const next = editName.trim();
    if (!next || next === original) {
      setEditingId(null);
      return;
    }
    setSaving(true);
    try {
      await tags.update(id, { name: next });
      setItems((prev) => prev.map((item) => (item.id === id ? { ...item, name: next } : item)));
      setEditingId(null);
    } catch (err) {
      setError(userMessage(err, '태그 이름 변경에 실패했습니다.'));
    } finally {
      setSaving(false);
    }
  }

  // 규칙 추가 (지시 30). 표현식 오류 등 문제 응답의 detail 을 표시한다.
  async function handleCreateRule() {
    if (!ruleName.trim() || !ruleExpression.trim() || !ruleTagId.trim()) return;
    setRuleError(null);
    try {
      await tags.createRule({
        name: ruleName.trim(),
        expression: ruleExpression.trim(),
        tagId: ruleTagId.trim(),
      });
      setRuleName('');
      setRuleExpression('');
      setRuleTagId('');
      const rl = await tags.listRules();
      setRules(rl.rules);
    } catch (err) {
      if (err instanceof ApiError) {
        setRuleError(err.problem.detail ?? '규칙 생성에 실패했습니다.');
      } else {
        setRuleError(userMessage(err, '규칙 생성에 실패했습니다.'));
      }
    }
  }

  // 규칙 켜기/끄기 — 성공 시 재계산이 백엔드에서 요청된다.
  async function handleToggleRule(rule: TagRule) {
    try {
      await tags.updateRule(rule.id, { enabled: !rule.enabled });
      const rl = await tags.listRules();
      setRules(rl.rules);
    } catch (err) {
      setRuleError(userMessage(err, '규칙 설정 변경에 실패했습니다.'));
    }
  }

  // 규칙 삭제 — auto 부여는 사라지고 manual 은 남는다 (확인 대화).
  async function handleDeleteRule(rule: TagRule) {
    const ok = window.confirm('규칙을 삭제할까요? 이 규칙의 자동 부여는 사라집니다.');
    if (!ok) return;
    try {
      await tags.deleteRule(rule.id);
      const rl = await tags.listRules();
      setRules(rl.rules);
    } catch (err) {
      setRuleError(userMessage(err, '규칙 삭제에 실패했습니다.'));
    }
  }

  // 자동 태그 재계산 (지시 39 H3) — 확인 없이 눌러도 되돌릴 수 있는 파생물 작업이지만
  // 규칙이 많으면 오래 걸려 결과를 바로 표시한다.
  const [recalcBusy, setRecalcBusy] = useState(false);
  const [recalcResult, setRecalcResult] = useState<string | null>(null);
  const [recalcError, setRecalcError] = useState<string | null>(null);

  async function handleRecalculate() {
    setRecalcBusy(true);
    setRecalcError(null);
    setRecalcResult(null);
    try {
      const res = await tags.recalculate();
      // 서버가 준 수만 표시한다 — 지어내지 않는다.
      const failed = res.results.filter((r) => r.error);
      const added = res.results.reduce((sum, r) => sum + r.added, 0);
      const removed = res.results.reduce((sum, r) => sum + r.removed, 0);
      setRecalcResult(
        `규칙 ${res.ruleCount}개 재계산 — 추가 ${added}건 · 제거 ${removed}건` +
          (failed.length > 0 ? ` (표현식 오류 ${failed.length}개)` : ''),
      );
      const rl = await tags.listRules();
      setRules(rl.rules);
    } catch (err) {
      if (err instanceof ApiError) {
        setRecalcError(err.problem.detail ?? err.problem.title ?? '재계산에 실패했습니다.');
      } else {
        setRecalcError('재계산에 실패했습니다.');
      }
    } finally {
      setRecalcBusy(false);
    }
  }

  // 태그 일괄 부여·해제 (지시 39 H3) — 대상 gid를 직접 받는다.
  // 목업 11에 '일괄 부여 · 해제' 칸이 있어 그 자리를 쓴다. 대상 노드 선택 위젯은
  // 없어 gid 목록을 붙여넣는 최소 형태다 — 서버 요청 필드(targetGids)와 1:1이다.
  const [bulkTagId, setBulkTagId] = useState('');
  const [bulkGids, setBulkGids] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState<string | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);
  // 지시 484: 대상 노드 검색 — 통합 검색(GET /search)으로 찾아 gid 를 「대상 gid」 칸에 넣는다.
  const [nodeQuery, setNodeQuery] = useState('');
  const [nodeResults, setNodeResults] = useState<SearchItem[] | null>(null);
  const [nodeSearching, setNodeSearching] = useState(false);
  const [nodeSearchError, setNodeSearchError] = useState<string | null>(null);

  /** 붙여넣은 gid 목록을 정규화한다 — 빈 줄·공백 제거. */
  function parseGids(raw: string): string[] {
    return raw
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  /** 지시 484: 노드 검색 — 결과는 8건까지만 보인다. 0건이면 빈 배열(「없음」 안내). */
  async function handleNodeSearch() {
    const q = nodeQuery.trim();
    if (!q || nodeSearching) return;
    setNodeSearching(true);
    setNodeSearchError(null);
    try {
      const res = await search.query(q, 8);
      setNodeResults(res.items ?? []);
    } catch (err) {
      setNodeResults(null);
      setNodeSearchError(userMessage(err, '노드 검색에 실패했습니다.'));
    } finally {
      setNodeSearching(false);
    }
  }

  /** 지시 484: 고른 노드의 gid 를 「대상 gid」 칸 끝에 더한다 — 이미 있으면 그대로 둔다. */
  function addTargetGid(gid: string) {
    const current = parseGids(bulkGids);
    if (current.includes(gid)) return;
    setBulkGids([...current, gid].join('\n'));
  }

  async function handleBulk(action: 'assign' | 'unassign') {
    const targetGids = parseGids(bulkGids);
    const tagId = bulkTagId.trim() || selected?.id || '';
    if (!tagId || targetGids.length === 0) {
      setBulkError('태그와 대상 gid를 모두 입력해야 합니다.');
      return;
    }
    // 되돌리기 번거로운 작업(해제 포함) — 대상 수를 먼저 확인한다 (R-TAG-5 dryRun).
    const verb = action === 'assign' ? '부여' : '해제';
    let confirmText = `노드 ${targetGids.length}개에 태그를 ${verb}할까요?`;
    try {
      const dry = await tags.bulk(
        { action, tagId, targetGids },
        true,
      );
      if (dry.targetCount != null) {
        confirmText = `노드 ${dry.targetCount}개에 태그를 ${verb}할까요?`;
      }
    } catch {
      // dryRun 실패가 실제 실행을 막지는 않는다 — 확인 문구는 일반 문구를 쓴다.
    }
    if (!window.confirm(confirmText)) return;

    setBulkBusy(true);
    setBulkError(null);
    setBulkResult(null);
    try {
      const res = await tags.bulk({ action, tagId, targetGids });
      setBulkResult(`${verb} 완료 — 반영 ${res.affected ?? 0}건`);
      // 사용 수 표시를 갱신한다.
      const list = await tags.list();
      setItems(list.items);
    } catch (err) {
      if (err instanceof ApiError) {
        setBulkError(err.problem.detail ?? err.problem.title ?? '일괄 작업에 실패했습니다.');
      } else {
        setBulkError(userMessage(err, '일괄 작업에 실패했습니다.'));
      }
    } finally {
      setBulkBusy(false);
    }
  }

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  // 지시 335 항목 6·7: 선택 태그 상세 — 선택 행이 없으면 첫 태그.
  const selected = selectedId ? items.find((t) => t.id === selectedId) ?? items[0] : items[0];
  const selectedRules = selected ? rules.filter((r) => r.tagId === selected.id) : [];

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      {/* 지시 335 항목 1: «+ 태그 생성» 단추를 제목 줄 오른쪽(160×34)으로. 이름 입력은 누르면 펼쳐진다. */}
      <ScreenHeader
        title="태그 관리"
        subtitle="태그는 버킷과 별개인 분류 축 — 버킷은 격리 단위(스토어), 태그는 조회·그룹 단위 (N12)"
        right={
          showCreate ? undefined : (
            <Button label="+ 태그 생성" style={{ width: '160px', height: '34px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '13px', padding: '0 16px', whiteSpace: 'nowrap' }} clickAction={() => setShowCreate(true)} />
          )
        }
      />
      {showCreate && (
        <Card width={988} padding={6} style={{ background: '#eff6ff', border: '1px solid #2563eb', borderRadius: '10px', padding: '12px 20px' }}>
          <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
            <TextInput label="새 태그 이름" isLabelHidden value={newName} onChange={setNewName} placeholder="예:.archived" controlStyle={{ width: '320px', height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '12px' }} />
            <Button label={creating ? '생성 중…' : '만들기'} isDisabled={creating || newName.trim().length === 0} style={{ height: '30px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '12px', padding: '0 16px' }} clickAction={handleCreate} />
            <Button label="취소" style={{ height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 16px' }} clickAction={() => { setShowCreate(false); setNewName(''); }} />
          </Stack>
        </Card>
      )}
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      <Stack direction="horizontal" gap={5}>
        <Card width={612} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px' }}>
          <Stack gap={2}>
            {/* 지시 335 항목 2: 검색 칸이 카드 첫 줄로 올라온다 (생성 줄이 헤더로 이동). */}
            <TextInput controlClassName="ks-search-control" label="태그 검색" isLabelHidden placeholder="태그 검색…" value={tagQuery} onChange={(v) => setTagQuery(v)} controlStyle={{ height: '30px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '12px', paddingLeft: '14px' }} />
            {/* 지시 335 항목 3: 표 머리 칸 폭 288/106/106/나머지, 네 칸 모두 줄바꿈 금지. */}
            <Stack direction="horizontal" style={{ borderBottom: '1px solid #e5e7eb', paddingBottom: '8px' }}>
              <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, width: '288px', flex: '0 0 auto', whiteSpace: 'nowrap' }}>태그</Text>
              <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, width: '106px', flex: '0 0 auto', whiteSpace: 'nowrap' }}>적용 노드</Text>
              {/* 지시 312 (나): 목업 «부여» 열 머리글 (SCREEN-11 :58) — 열 값은 기존 수동/자동 배지(실제 값). */}
              <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, width: '106px', flex: '0 0 auto', whiteSpace: 'nowrap' }}>부여</Text>
              <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, flex: '0 0 auto', whiteSpace: 'nowrap' }}>작업</Text>
            </Stack>
            {items.length === 0 ? (
              /* 지시 413: 태그 0건 빈 상태 — 목업 예시 행 5개를 그리지 않고 안내 문구로
                 대체한다 («+ 태그 생성» 단추는 실제 생성 단추라 그대로 안내에 인용).
                 지시 335 «빈 상태 «…없습니다» 글은 쓰지 않는다»는 지시 413 로 대체된다. */
              <Stack gap={1}>
                <Text style={{ color: '#6b7280', fontSize: '13px' }}>태그가 없습니다. «+ 태그 생성» 단추로 첫 태그를 만드세요.</Text>
              </Stack>
            ) : (() => { const q = tagQuery.trim().toLowerCase(); const shown = q ? items.filter((t) => t.name.toLowerCase().includes(q)) : items; return shown.length === 0 ? (<Text color="secondary">일치하는 태그가 없습니다</Text>) : (
              <Stack gap={1}>
                {shown.map((item) => {
                  const isSelected = selected?.id === item.id;
                  return (
                    /* 지시 335 항목 4·5·7: 행 칸 재배치(점 14+13, 이름·설명 세로 묶음 244, 숫자만 106, 알약 칸 106, 편집만) + 행 선택 상태. */
                    <Stack
                      key={item.id}
                      data-testid="tag-row"
                      direction="horizontal"
                      gap={0}
                      style={{ width: '572px', height: '52px', background: isSelected ? '#eff6ff' : '#ffffff', border: isSelected ? '2px solid #2563eb' : '1px solid #e5e7eb', borderRadius: '6px', padding: '0 16px', alignItems: 'center', boxShadow: isSelected ? 'inset 3px 0 0 #2563eb' : 'none', cursor: 'pointer' }}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <Stack data-testid="tag-dot" style={{ width: '14px', height: '14px', borderRadius: '50%', background: tagDotColor(item.color), flex: '0 0 14px', marginRight: '13px' }} />
                      <Stack style={{ flex: '0 0 244px', minWidth: 0 }}>
                        {editingId === item.id ? (
                          <TextInput label="태그 이름" isLabelHidden value={editName} onChange={(v) => setEditName(v)} containerStyle={{ width: '200px' }} />
                        ) : (
                          <Text data-ellipsis style={{ color: isSelected ? '#1d4ed8' : '#111827', fontSize: '13px', fontWeight: 600 }}>{item.name}</Text>
                        )}
                        {item.description && (<Text data-ellipsis style={{ color: isSelected ? '#1d4ed8' : '#9ca3af', fontSize: '10px' }}>{item.description}</Text>)}
                      </Stack>
                      <Text style={{ color: isSelected ? '#111827' : '#374151', fontSize: '13px', flex: '0 0 106px' }}>{item.usageCount}</Text>
                      <Stack style={{ flex: '0 0 106px', alignItems: 'flex-start' }}>
                        <OriginBadge item={item} testId="tag-origin" />
                      </Stack>
                      <Stack direction="horizontal" gap={1} style={{ flex: '0 0 auto' }}>
                        {editingId === item.id ? (
                          <>
                            <Button label={saving ? '저장 중…' : '저장'} isDisabled={saving} style={{ minWidth: '56px', height: '24px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 12px' }} clickAction={() => handleSave(item.id)} />
                            <Button label="취소" style={{ minWidth: '56px', height: '24px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 12px' }} clickAction={() => setEditingId(null)} />
                          </>
                        ) : (
                          <Button label="편집" style={{ minWidth: '56px', height: '24px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 12px' }} clickAction={() => { setEditingId(item.id); setEditName(item.name); }} />
                        )}
                      </Stack>
                    </Stack>
                  );
                })}
              </Stack>
            ); })()}
            {/* 지시 312: 목업 요약 줄 «총 12개 태그 · 수동 7 / 자동 5 · 목록 중 5개 표시» (SCREEN-11 :112).
                «총 …개 태그(중 …개)»는 기존 형식 그대로 (가), «수동 N / 자동 M»은 실제 배지 개수(나) —
                혼합 배지는 수동·자동 어디에도 세지 않는다. 지시 335 항목 11: «· 목록 중 N개 표시» 추가. */}
            <Stack direction="horizontal" gap={1} style={{ alignItems: 'baseline' }}>
              <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{tagQuery.trim() ? `총 ${items.length}개 태그 중 ${(() => { const q = tagQuery.trim().toLowerCase(); return q ? items.filter((t) => t.name.toLowerCase().includes(q)).length : items.length; })()}개` : `총 ${items.length}개 태그`}</Text>
              <Text style={{ color: '#9ca3af', fontSize: '11px' }}>· 수동 {items.filter((t) => tagOriginKind(t.manualCount, t.autoCount) === 'manual').length} / 자동 {items.filter((t) => tagOriginKind(t.manualCount, t.autoCount) === 'auto').length}</Text>
              <Text style={{ color: '#9ca3af', fontSize: '11px' }}>· 목록 중 {(() => { const q = tagQuery.trim().toLowerCase(); return q ? items.filter((t) => t.name.toLowerCase().includes(q)).length : items.length; })()}개 표시</Text>
            </Stack>
          </Stack>
        </Card>
        {/* 지시 335 항목 6·7: 오른쪽 카드 = «선택한 태그 상세» (목업 SCREEN-11 :118-137).
            선택 태그 머리 → 규칙 상자 → 적용 대상 버킷 → 버킷과의 관계 → «태그 삭제»·«일괄 부여 · 해제» 단추.
            규칙 추가 입력·«규칙 재계산»·켜기/끄기는 목업에 없어 «규칙 편집» 펼침 안에 숨긴다 (지시 30·39 실제 기능). */}
        <Card width={356} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px' }}>
          <Stack gap={3}>
            {selected ? (
              <>
                <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                  <Stack data-testid="tag-detail-dot" style={{ width: '18px', height: '18px', borderRadius: '50%', background: tagDotColor(selected.color), flex: '0 0 18px' }} />
                  <Text style={{ color: '#111827', fontSize: '16px', fontWeight: 700 }}>{selected.name}</Text>
                  <Stack style={{ marginLeft: 'auto', marginRight: '12px' }}><OriginBadge item={selected} /></Stack>
                </Stack>
                <Text style={{ color: '#9ca3af', fontSize: '11px', fontFamily: 'monospace' }}>tag: {selected.name} · 적용 노드 {selected.usageCount}</Text>
                <Stack style={{ borderBottom: '1px solid #e5e7eb' }} />
                {/* 지시 413: «자동 부여 규칙» 제목 — 규칙이 없으면 예시 줄이 남으므로
                    제목 옆에 «예시» 표시를 붙인다 (묶음마다 하나, 조건부). */}
                <Stack direction="horizontal" gap={1} style={{ alignItems: 'center' }}>
                  <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>자동 부여 규칙</Text>
                  {selectedRules.length === 0 && <MockNote />}
                </Stack>
                {/* 규칙 상자 316×88 — 선택 태그의 규칙이 있으면 그 표현식, 없으면 목업 예시 3줄(목 자료). */}
                <Stack data-testid="tag-rule-box" style={{ width: '316px', maxWidth: '100%', background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '12px 16px', gap: 1 }}>
                  {selectedRules.length > 0 ? (
                    selectedRules.map((rule) => (
                      <Text key={rule.id} style={{ color: '#374151', fontSize: '12px', fontFamily: 'monospace' }}>{rule.expression}</Text>
                    ))
                  ) : (
                    SCREEN11_MOCK_RULE_LINES.map((line) => (
                      <Text key={line} data-mock="true" style={{ color: '#374151', fontSize: '12px', fontFamily: 'monospace' }}>{line}</Text>
                    ))
                  )}
                  {/* 지시 413: 규칙 각주(RULE_NOTE)는 뜻 설명 글(규칙 동작 설명)이라 유지. */}
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '10px' }}>{SCREEN11_MOCK_RULE_NOTE}</Text>
                </Stack>
                {/* 지시 413: 목업 «적용 대상 버킷» 섹션(«전체 버킷» 칩 포함) 제거 —
                    버킷별 적용 수는 주는 API 가 없고(스키마 확인됨) 값처럼 읽히는데
                    사실이 아닌 고정 글이다. «버킷과의 관계»·정책 카드는 정책 안내
                    글(설명)이라 유지한다. 지시 312 (다)의 목업 섹션 결정은 지시 413 로 대체. */}
                <Stack gap={2}>
                  <Text data-mock="true" style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>{SCREEN11_MOCK_BUCKET_RELATION_HEADER}</Text>
                  {SCREEN11_MOCK_BUCKET_RELATION_LINES.map((line) => (
                    <Text key={line} data-mock="true" style={{ color: '#374151', fontSize: '11px', lineHeight: '12px' }}>{line}</Text>
                  ))}
                </Stack>
                {/* 지시 335 항목 5·8: «태그 삭제»는 상세 카드 아래(150×30), «일괄 부여 · 해제»는 누르면 펼쳐진다(156×30). */}
                <Stack direction="horizontal" gap={2}>
                  <Button label={deletingId === selected.id ? '삭제 중…' : '태그 삭제'} isDisabled={saving || deletingId === selected.id} style={{ width: '150px', height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 16px', whiteSpace: 'nowrap' }} clickAction={() => handleDelete(selected.id)} />
                  <Button label="일괄 부여 · 해제" style={{ width: '156px', height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 16px', whiteSpace: 'nowrap' }} clickAction={() => setBulkOpen((v) => !v)} />
                </Stack>
                {bulkOpen && (
                  <Stack data-testid="bulk-panel" gap={2} style={{ border: '1px solid #e5e7eb', borderRadius: '8px', padding: '12px' }}>
                    {bulkError && (<Text color="accent" role="alert">{bulkError}</Text>)}
                    {bulkResult && (<Text color="secondary" size="xsm">{bulkResult}</Text>)}
                    <TextInput label="일괄 태그 ID" value={bulkTagId} onChange={setBulkTagId} placeholder="비우면 왼쪽에서 고른 태그에 적용" />
                    <TextInput label="대상 gid" value={bulkGids} onChange={setBulkGids} placeholder="여러 개는 쉼표 또는 줄바꿈으로" />
                    {/* 지시 484: 노드 검색으로 대상 gid 넣기 — 손으로 붙여 넣는 길은 위 칸 그대로. */}
                    <Stack direction="horizontal" gap={2} style={{ alignItems: 'flex-end' }}>
                      <TextInput label="대상 노드 검색" value={nodeQuery} onChange={setNodeQuery} placeholder="노드 이름으로 찾아 아래에서 추가" />
                      <Button label={nodeSearching ? '검색 중…' : '노드 검색'} isDisabled={nodeSearching || nodeQuery.trim().length === 0} style={{ height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 16px', whiteSpace: 'nowrap' }} clickAction={() => void handleNodeSearch()} />
                    </Stack>
                    {nodeSearchError && (<Text color="accent" role="alert">{nodeSearchError}</Text>)}
                    {nodeResults !== null && nodeResults.length === 0 && (<Text color="secondary" size="xsm">검색 결과가 없습니다. 다른 이름으로 찾거나 gid 를 직접 넣으세요.</Text>)}
                    {nodeResults !== null && nodeResults.length > 0 && (
                      <Stack data-testid="bulk-node-results" gap={1}>
                        {nodeResults.map((n) => {
                          const added = parseGids(bulkGids).includes(n.gid);
                          return (
                            <Stack key={n.gid} direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                              <Text size="xsm" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.label} · {n.bucketName} · {n.type}</Text>
                              <Button label={added ? '추가됨' : '추가'} isDisabled={added} style={{ height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 10px', whiteSpace: 'nowrap' }} clickAction={() => addTargetGid(n.gid)} />
                            </Stack>
                          );
                        })}
                      </Stack>
                    )}
                    <Stack direction="horizontal" gap={2}>
                      <Button label={bulkBusy ? '처리 중…' : '일괄 부여'} isDisabled={bulkBusy} style={{ height: '30px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '12px', padding: '0 16px' }} clickAction={() => handleBulk('assign')} />
                      <Button label={bulkBusy ? '처리 중…' : '일괄 해제'} isDisabled={bulkBusy} style={{ height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 16px' }} clickAction={() => handleBulk('unassign')} />
                    </Stack>
                  </Stack>
                )}
                {/* 지시 335 항목 6: 규칙 추가 입력·«규칙 재계산»·켜기/끄기는 목업에 없어 «규칙 편집» 펼침 안에 숨긴다.
                    기본은 접힘 — 목업 상세 카드에는 규칙 상자만 있고 편집 양식이 없다 (지시 30·39 실제 기능 유지). */}
              </>
            ) : (
              <Text color="secondary">선택한 태그가 없습니다</Text>
            )}
          </Stack>
        </Card>
      </Stack>
      {/* 지시 335 항목 8: 하단 «일괄 부여 · 해제» 전체 폭 카드는 제거 — «일괄 부여 · 해제» 단추를 누르면
          상세 카드 아래에서 펼쳐진다 (목업에 독립 카드는 없었다). */}
      {/* 지시 312 (다): 목업 «태그 정책 (N12 반영)» 안내 카드 (SCREEN-11 :140-145) — 값·동작 없는
          정적 정책 문구, 목업 모양(파랑 안내 카드) 그대로. 본문 아래 전체 폭 자리.
          지시 335 항목 9: «주의:» 줄(목업 :145)을 본문 넷째 줄과 24px 간격으로 분리. */}
      <Card width={988} padding={6} style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '20px 20px 12px' }}>
        <Stack gap={2}>
          <Text data-mock="true" style={{ color: '#1d4ed8', fontSize: '12px', fontWeight: 600 }}>{SCREEN11_MOCK_POLICY_TITLE}</Text>
          {SCREEN11_MOCK_POLICY_LINES.map((line) => (
            <Text key={line} data-mock="true" style={{ color: '#1e40af', fontSize: '11px', lineHeight: '12px' }}>{line}</Text>
          ))}
          <Text data-mock="true" style={{ marginTop: '4px', color: '#1e40af', fontSize: '11px', lineHeight: '12px' }}>{SCREEN11_MOCK_POLICY_WARN}</Text>
        </Stack>
      </Card>
      {selected && (
        <Stack width={356} gap={2}>
          <Stack data-testid="rule-edit-panel" gap={2} style={{ border: '1px solid #e5e7eb', borderRadius: '8px', padding: '12px' }}>
          <Button label={ruleEditOpen ? '규칙 편집 닫기' : '규칙 편집 열기'} style={{ height: '28px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 12px' }} clickAction={() => setRuleEditOpen((v) => !v)} />
          {ruleEditOpen && (
          <>
          <TextInput label="규칙 이름" value={ruleName} onChange={setRuleName} placeholder="예:.archived 자동" />
          <TextInput label="표현식" value={ruleExpression} onChange={setRuleExpression} placeholder="예:.archived=true" />
          <TextInput label="태그 ID" value={ruleTagId} onChange={setRuleTagId} placeholder="부여할 태그의 ID" />
          {ruleError && (<Text color="accent" role="alert">{ruleError}</Text>)}
          <Stack direction="horizontal" gap={2}>
          <Button label="규칙 추가" isDisabled={ruleName.trim().length === 0 || ruleExpression.trim().length === 0 || ruleTagId.trim().length === 0} style={{ height: '30px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '12px', padding: '0 16px' }} clickAction={handleCreateRule} />
          <Button label={recalcBusy ? '재계산 중…' : '규칙 재계산'} isDisabled={recalcBusy} style={{ height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 16px' }} clickAction={handleRecalculate} />
          </Stack>
          {recalcError && (<Text color="accent" role="alert">{recalcError}</Text>)}
          {recalcResult && (<Text color="secondary" size="xsm">{recalcResult}</Text>)}
          {rules.length > 0 && (
          <Stack gap={1}>
          {rules.map((rule) => (
          <Stack key={rule.id} direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
          <Text style={{ color: '#374151', fontSize: '11px', fontFamily: 'monospace', flex: '1 0 auto', minWidth: 0 }}>{rule.name}</Text>
          <Button label={rule.enabled ? '끄기' : '켜기'} style={{ minWidth: '48px', height: '24px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '11px', padding: '0 10px' }} clickAction={() => handleToggleRule(rule)} />
          <Button label="삭제" style={{ minWidth: '48px', height: '24px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '11px', padding: '0 10px' }} clickAction={() => handleDeleteRule(rule)} />
          </Stack>
          ))}
          </Stack>
          )}
          </>
          )}
          </Stack>
        </Stack>
      )}
      {/* 지시 335 항목 10: 맨 아래 R-TAG-3 글 제거 — 목업 SCREEN-11 에 없는 글이었다. */}
    </Stack>
  );
}
