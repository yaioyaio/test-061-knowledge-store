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
import { tags, TagItem, TagRule, ApiError } from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';
import { tagOriginKind, tagOriginLabel } from '@/src/lib/tag-origin';
import {
  SCREEN11_MOCK_ALL_BUCKETS_CHIP,
  SCREEN11_MOCK_APPLY_TARGET_HEADER,
  SCREEN11_MOCK_BUCKET_RELATION_HEADER,
  SCREEN11_MOCK_BUCKET_RELATION_LINES,
  SCREEN11_MOCK_POLICY_LINES,
  SCREEN11_MOCK_POLICY_TITLE,
} from '@/src/lib/mock/screen-11';

function tagDotColor(color?: string): string { return color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#2563eb'; }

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
    try {
      await tags.remove(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError(userMessage(err, '태그 삭제에 실패했습니다.'));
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

  /** 붙여넣은 gid 목록을 정규화한다 — 빈 줄·공백 제거. */
  function parseGids(raw: string): string[] {
    return raw
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  async function handleBulk(action: 'assign' | 'unassign') {
    const targetGids = parseGids(bulkGids);
    if (!bulkTagId || targetGids.length === 0) {
      setBulkError('태그와 대상 gid를 모두 입력해야 합니다.');
      return;
    }
    // 되돌리기 번거로운 작업(해제 포함) — 대상 수를 먼저 확인한다 (R-TAG-5 dryRun).
    const verb = action === 'assign' ? '부여' : '해제';
    let confirmText = `노드 ${targetGids.length}개에 태그를 ${verb}할까요?`;
    try {
      const dry = await tags.bulk(
        { action, tagId: bulkTagId, targetGids },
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
      const res = await tags.bulk({ action, tagId: bulkTagId, targetGids });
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

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <ScreenHeader title="태그 관리" subtitle="태그는 버킷과 별개인 분류 축 — 버킷은 격리 단위(스토어), 태그는 조회·그룹 단위 (N12)" />
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      <Stack direction="horizontal" gap={5}>
        <Card width={612} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px' }}>
          <Stack gap={2}>
            <Stack direction="horizontal" gap={2}>
              <TextInput label="태그 이름" isLabelHidden value={newName} onChange={setNewName} placeholder="예:.archived" controlStyle={{ height: '30px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '12px' }} />
              <Button label={creating ? '생성 중…' : '+ 태그 생성'} isDisabled={creating || newName.trim().length === 0} style={{ height: '30px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '12px', padding: '0 16px' }} clickAction={handleCreate} />
            </Stack>
            <TextInput label="태그 검색" isLabelHidden placeholder="태그 검색…" value={tagQuery} onChange={(v) => setTagQuery(v)} controlStyle={{ height: '30px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '12px' }} />
            <Stack direction="horizontal" style={{ borderBottom: '1px solid #e5e7eb', paddingBottom: '8px' }}>
              <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, width: '288px' }}>태그</Text>
              <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, width: '212px' }}>적용 노드</Text>
              {/* 지시 312 (나): 목업 «부여» 열 머리글 (SCREEN-11 :58) — 열 값은 기존 수동/자동 배지(실제 값). */}
              <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, width: '60px' }}>부여</Text>
              <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>작업</Text>
            </Stack>
            {items.length === 0 ? (<Text color="secondary">정의된 태그가 없습니다.</Text>) : (() => { const q = tagQuery.trim().toLowerCase(); const shown = q ? items.filter((t) => t.name.toLowerCase().includes(q)) : items; return shown.length === 0 ? (<Text color="secondary">일치하는 태그가 없습니다</Text>) : (
              <Stack gap={1}>
                {shown.map((item) => (
                  <Stack key={item.id} direction="horizontal" gap={2} style={{ width: '572px', height: '52px', background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', padding: '0 12px', alignItems: 'center' }}>
                    <Stack data-testid="tag-dot" style={{ width: '10px', height: '10px', borderRadius: '50%', background: tagDotColor(item.color), flex: '0 0 10px' }} />
                    {editingId === item.id ? (
                      <TextInput label="태그 이름" isLabelHidden value={editName} onChange={(v) => setEditName(v)} containerStyle={{ width: '200px' }} />
                    ) : (
                      <Text data-ellipsis style={{ color: '#111827', fontSize: '13px', fontWeight: 600, width: '200px' }}>{item.name}</Text>
                    )}
                    {item.description && (<Text color="secondary" size="xsm">{item.description}</Text>)}
                    <Text style={{ color: '#374151', fontSize: '13px' }}>사용 {item.usageCount}건</Text>
                    {(() => { const kind = tagOriginKind(item.manualCount, item.autoCount); const label = tagOriginLabel(kind, item.manualCount, item.autoCount); if (kind === 'none') return null; const base: Record<string, string> = { height: '20px', lineHeight: '20px', borderRadius: '10px', fontSize: '10px', textAlign: 'center', padding: '0 10px', flex: '0 0 auto' }; const extra: Record<string, string> = kind === 'manual' ? { background: '#ecfdf5', color: '#047857', minWidth: '60px' } : kind === 'auto' ? { background: '#ffffff', border: '1px solid #bfdbfe', color: '#1d4ed8', minWidth: '60px' } : { background: '#f3f4f6', color: '#374151' }; return <Text data-testid="tag-origin" data-origin={kind} style={{ ...base, ...extra }}>{label}</Text>; })()}
                    {editingId === item.id ? (
                      <>
                        <Button label={saving ? '저장 중…' : '저장'} isDisabled={saving} style={{ minWidth: '56px', height: '24px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 12px' }} clickAction={() => handleSave(item.id)} />
                        <Button label="취소" style={{ minWidth: '56px', height: '24px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 12px' }} clickAction={() => setEditingId(null)} />
                      </>
                    ) : (
                      <>
                        <Button label="편집" style={{ minWidth: '56px', height: '24px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 12px' }} clickAction={() => { setEditingId(item.id); setEditName(item.name); }} />
                        <Button label="삭제" style={{ minWidth: '56px', height: '24px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#b91c1c', fontSize: '12px', padding: '0 12px' }} clickAction={() => handleDelete(item.id)} />
                      </>
                    )}
                  </Stack>
                ))}
              </Stack>
            ); })()}
            {/* 지시 312: 목업 요약 줄 «총 12개 태그 · 수동 7 / 자동 5 · 목록 중 5개 표시» (SCREEN-11 :112).
                «총 …개 태그(중 …개)»는 기존 형식 그대로 (가), «수동 N / 자동 M»은 실제 배지 개수(나) —
                혼합 배지는 수동·자동 어디에도 세지 않는다. «목록 중 …개 표시»는 검색 시 기존 «중 …개»가 같은 정보. */}
            <Stack direction="horizontal" gap={1} style={{ alignItems: 'baseline' }}>
              <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{tagQuery.trim() ? `총 ${items.length}개 태그 중 ${(() => { const q = tagQuery.trim().toLowerCase(); return q ? items.filter((t) => t.name.toLowerCase().includes(q)).length : items.length; })()}개` : `총 ${items.length}개 태그`}</Text>
              <Text style={{ color: '#9ca3af', fontSize: '11px' }}>· 수동 {items.filter((t) => tagOriginKind(t.manualCount, t.autoCount) === 'manual').length} / 자동 {items.filter((t) => tagOriginKind(t.manualCount, t.autoCount) === 'auto').length}</Text>
            </Stack>
          </Stack>
        </Card>
        <Card width={356} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px' }}>
          <Stack gap={3}>
            <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>자동 부여 규칙</Text>
            <Text color="secondary" size="xsm">자동 태그는 규칙이 바뀌면 재계산됩니다. 규칙 변경은 다음 인제스트부터 적용됩니다.</Text>
            <Button label={recalcBusy ? '재계산 중…' : '규칙 재계산'} isDisabled={recalcBusy} style={{ height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 16px' }} clickAction={handleRecalculate} />
            {recalcResult && (<Text color="secondary" size="xsm">{recalcResult}</Text>)}
            {recalcError && (<Text color="accent" role="alert">{recalcError}</Text>)}
            {ruleError && (<Text color="accent" role="alert">{ruleError}</Text>)}
            {rules.length === 0 ? (<Text color="secondary">정의된 규칙이 없습니다.</Text>) : (
              <Stack gap={3}>
                {rules.map((rule) => (
                  <Stack key={rule.id} gap={2}>
                    <Stack direction="horizontal" gap={2} hAlign="between">
                      <Text weight="medium">{rule.name}</Text>
                      <Text style={{ color: '#374151', fontSize: '12px' }}>{rule.enabled ? '켜짐' : '꺼짐'}</Text>
                    </Stack>
                    <Text size="xsm">{rule.expression}</Text>
                    <Text color="secondary" size="xsm">태그: {rule.tagId}</Text>
                    <Stack direction="horizontal" gap={2}>
                      <Button label={rule.enabled ? '끄기' : '켜기'} style={{ height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 16px' }} clickAction={() => handleToggleRule(rule)} />
                      <Button label="삭제" style={{ height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 16px' }} clickAction={() => handleDeleteRule(rule)} />
                    </Stack>
                  </Stack>
                ))}
              </Stack>
            )}
            <Stack gap={2}>
              <TextInput label="규칙 이름" value={ruleName} onChange={setRuleName} placeholder="예:.archived 자동" />
              <TextInput label="표현식" value={ruleExpression} onChange={setRuleExpression} placeholder="예:.archived=true" />
              <TextInput label="태그 ID" value={ruleTagId} onChange={setRuleTagId} placeholder="부여할 태그의 ID" />
              <Button label="규칙 추가" isDisabled={ruleName.trim().length === 0 || ruleExpression.trim().length === 0 || ruleTagId.trim().length === 0} style={{ height: '30px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '12px', padding: '0 16px' }} clickAction={handleCreateRule} />
            </Stack>
            {/* 지시 312 (다): 목업 «적용 대상 버킷»·«버킷과의 관계» 섹션 (SCREEN-11 :127-133) —
                버킷별 적용 수는 주는 API 가 없어 목업 글자·모양 그대로 목 자료로 그린다. */}
            <Stack gap={2}>
              <Text data-mock="true" style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>{SCREEN11_MOCK_APPLY_TARGET_HEADER}</Text>
              <Stack direction="horizontal">
                <Text data-mock="true" style={{ background: '#111827', color: '#ffffff', fontSize: '11px', height: '24px', borderRadius: '12px', padding: '0 16px', lineHeight: '24px' }}>{SCREEN11_MOCK_ALL_BUCKETS_CHIP}</Text>
              </Stack>
              <Text data-mock="true" style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>{SCREEN11_MOCK_BUCKET_RELATION_HEADER}</Text>
              {SCREEN11_MOCK_BUCKET_RELATION_LINES.map((line) => (
                <Text key={line} data-mock="true" style={{ color: '#374151', fontSize: '11px' }}>{line}</Text>
              ))}
            </Stack>
          </Stack>
        </Card>
      </Stack>
      <Card width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px' }}>
        <Stack gap={2}>
          <Text weight="semibold">일괄 부여 · 해제</Text>
          <Text color="secondary" size="xsm">대상 노드 gid를 줄바꿈 또는 쉼표로 구분해 넣습니다. 실행 전 대상 수를 확인합니다.</Text>
          {bulkError && (<Text color="accent" role="alert">{bulkError}</Text>)}
          {bulkResult && (<Text color="secondary" size="xsm">{bulkResult}</Text>)}
          <TextInput label="일괄 태그 ID" value={bulkTagId} onChange={setBulkTagId} placeholder="부여·해제할 태그의 ID" />
          <TextInput label="대상 gid" value={bulkGids} onChange={setBulkGids} placeholder="여러 개는 쉼표 또는 줄바꿈으로" />
          <Stack direction="horizontal" gap={2}>
            <Button label={bulkBusy ? '처리 중…' : '일괄 부여'} isDisabled={bulkBusy} style={{ height: '30px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '12px', padding: '0 16px' }} clickAction={() => handleBulk('assign')} />
            <Button label={bulkBusy ? '처리 중…' : '일괄 해제'} isDisabled={bulkBusy} style={{ height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 16px' }} clickAction={() => handleBulk('unassign')} />
          </Stack>
        </Stack>
      </Card>
      {/* 지시 312 (다): 목업 «태그 정책 (N12 반영)» 안내 카드 (SCREEN-11 :139-145) — 값·동작 없는
          정적 정책 문구, 목업 모양(파랑 안내 카드) 그대로. 본문 아래 전체 폭 자리. */}
      <Card width={988} padding={6} style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '20px' }}>
        <Stack gap={2}>
          <Text data-mock="true" style={{ color: '#1d4ed8', fontSize: '12px', fontWeight: 600 }}>{SCREEN11_MOCK_POLICY_TITLE}</Text>
          {SCREEN11_MOCK_POLICY_LINES.map((line) => (
            <Text key={line} data-mock="true" style={{ color: '#1e40af', fontSize: '11px' }}>{line}</Text>
          ))}
        </Stack>
      </Card>
      <Text color="secondary" size="xsm">태그 정의는 버킷 아카이브와 무관하게 보존됩니다 (R-TAG-3). 삭제 시 노드 부여는 해제됩니다.</Text>
    </Stack>
  );
}
