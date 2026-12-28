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
        setError('태그 목록을 불러오지 못했습니다.');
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
    } catch {
      setError('태그 생성에 실패했습니다.');
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await tags.remove(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch {
      setError('태그 삭제에 실패했습니다.');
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
        setRuleError('규칙 생성에 실패했습니다.');
      }
    }
  }

  // 규칙 켜기/끄기 — 성공 시 재계산이 백엔드에서 요청된다.
  async function handleToggleRule(rule: TagRule) {
    try {
      await tags.updateRule(rule.id, { enabled: !rule.enabled });
      const rl = await tags.listRules();
      setRules(rl.rules);
    } catch {
      setRuleError('규칙 설정 변경에 실패했습니다.');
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
    } catch {
      setRuleError('규칙 삭제에 실패했습니다.');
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

      <Text color="secondary" size="xsm">
        태그 정의는 버킷 아카이브와 무관하게 보존됩니다 (R-TAG-3). 삭제 시 노드 부여는 해제됩니다.
      </Text>
    </Stack>
  );
}