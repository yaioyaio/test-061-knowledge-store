'use client';

/**
 * 태그 화면 (화면 11) — 태그 정의 목록 + 생성 + 삭제.
 * 규격: 목업 SCREEN-11-TAG-MANAGE, API 명세 §4.9.
 * R-TAG-3: 태그 정의는 버킷 아카이브와 무관하게 보존.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Badge,
  Button,
  Heading,
  Stack,
  Text,
  TextInput,
} from '@astryxdesign/core';
import { tags, TagItem, TagRule, ApiError } from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';

export default function TagsPage() {
  const [items, setItems] = useState<TagItem[]>([]);
  const [rules, setRules] = useState<TagRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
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
      <Heading level={1}>태그</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 새 태그 */}
      <Stack gap={2} style={{ maxWidth: '24rem' }}>
        <Text weight="semibold">새 태그</Text>
        <Stack direction="horizontal" gap={2}>
          <TextInput
            label="태그 이름"
            value={newName}
            onChange={setNewName}
            placeholder="예:.archived"
          />
          <Button
            label={creating ? '생성 중…' : '생성'}
            isDisabled={creating || newName.trim().length === 0}
            clickAction={handleCreate}
          />
        </Stack>
      </Stack>

      {/* 태그 목록 */}
      {items.length === 0 ? (
        <Text color="secondary">정의된 태그가 없습니다.</Text>
      ) : (
        <Stack gap={3}>
          {items.map((item) => (
            <Stack key={item.id} gap={2}>
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Text weight="medium">{item.name}</Text>
                <Badge label={`사용 ${item.usageCount}건`} />
              </Stack>
              {item.description && (
                <Text color="secondary" size="xsm">
                  {item.description}
                </Text>
              )}
              <Button
                label="삭제"
                clickAction={() => handleDelete(item.id)}
              />
            </Stack>
          ))}
        </Stack>
      )}

      {/* 자동 부여 규칙 구역 (화면 11 목업 — 지시 30 D-18) */}
      <Stack gap={3} style={{ maxWidth: '32rem' }}>
        <Text weight="semibold">자동 부여 규칙</Text>
        <Text color="secondary" size="xsm">
          자동 태그는 규칙이 바뀌면 재계산됩니다. 규칙 변경은 다음 인제스트부터 적용됩니다.
        </Text>

        {/* 자동 태그 재계산 (지시 39 H3) — 결과를 서버가 준 수로 표시한다. */}
        <Stack direction="horizontal" gap={2}>
          <Button
            label={recalcBusy ? '재계산 중…' : '규칙 재계산'}
            isDisabled={recalcBusy}
            clickAction={handleRecalculate}
          />
        </Stack>
        {recalcResult && (
          <Text color="secondary" size="xsm">
            {recalcResult}
          </Text>
        )}
        {recalcError && (
          <Text color="accent" role="alert">
            {recalcError}
          </Text>
        )}

        {ruleError && (
          <Text color="accent" role="alert">
            {ruleError}
          </Text>
        )}

        {rules.length === 0 ? (
          <Text color="secondary">정의된 규칙이 없습니다.</Text>
        ) : (
          <Stack gap={3}>
            {rules.map((rule) => (
              <Stack key={rule.id} gap={2}>
                <Stack direction="horizontal" gap={2} hAlign="end">
                  <Text weight="medium">{rule.name}</Text>
                  <Badge label={rule.enabled ? '켜짐' : '꺼짐'} />
                </Stack>
                <Text size="xsm">{rule.expression}</Text>
                <Text color="secondary" size="xsm">
                  태그: {rule.tagId}
                </Text>
                <Stack direction="horizontal" gap={2}>
                  <Button
                    label={rule.enabled ? '끄기' : '켜기'}
                    clickAction={() => handleToggleRule(rule)}
                  />
                  <Button
                    label="삭제"
                    clickAction={() => handleDeleteRule(rule)}
                  />
                </Stack>
              </Stack>
            ))}
          </Stack>
        )}

        {/* 규칙 추가 폼 */}
        <Stack gap={2}>
          <TextInput
            label="규칙 이름"
            value={ruleName}
            onChange={setRuleName}
            placeholder="예:.archived 자동"
          />
          <TextInput
            label="표현식"
            value={ruleExpression}
            onChange={setRuleExpression}
            placeholder="예:.archived=true"
          />
          <TextInput
            label="태그 ID"
            value={ruleTagId}
            onChange={setRuleTagId}
            placeholder="부여할 태그의 ID"
          />
          <Button
            label="규칙 추가"
            isDisabled={
              ruleName.trim().length === 0 ||
              ruleExpression.trim().length === 0 ||
              ruleTagId.trim().length === 0
            }
            clickAction={handleCreateRule}
          />
        </Stack>
      </Stack>

      {/* 일괄 부여 · 해제 (지시 39 H3) — 목업 11의 '일괄 부여 · 해제' 자리.
          대상 노드 선택 위젯이 없어 gid 목록을 붙여넣는 최소 형태다.
          해제는 되돌리기가 번거로워 확인 대화를 거친다. */}
      <Stack gap={2}>
        <Text weight="semibold">일괄 부여 · 해제</Text>
        <Text color="secondary" size="xsm">
          대상 노드 gid를 줄바꿈 또는 쉼표로 구분해 넣습니다. 실행 전 대상 수를 확인합니다.
        </Text>

        {bulkError && (
          <Text color="accent" role="alert">
            {bulkError}
          </Text>
        )}
        {bulkResult && (
          <Text color="secondary" size="xsm">
            {bulkResult}
          </Text>
        )}

        <TextInput
          label="일괄 태그 ID"
          value={bulkTagId}
          onChange={setBulkTagId}
          placeholder="부여·해제할 태그의 ID"
        />
        <TextInput
          label="대상 gid"
          value={bulkGids}
          onChange={setBulkGids}
          placeholder="여러 개는 쉼표 또는 줄바꿈으로"
        />
        <Stack direction="horizontal" gap={2}>
          <Button
            label={bulkBusy ? '처리 중…' : '일괄 부여'}
            isDisabled={bulkBusy}
            clickAction={() => handleBulk('assign')}
          />
          <Button
            label={bulkBusy ? '처리 중…' : '일괄 해제'}
            isDisabled={bulkBusy}
            clickAction={() => handleBulk('unassign')}
          />
        </Stack>
      </Stack>

      <Text color="secondary" size="xsm">
        태그 정의는 버킷 아카이브와 무관하게 보존됩니다 (R-TAG-3). 삭제 시 노드 부여는 해제됩니다.
      </Text>
    </Stack>
  );
}