'use client';

/**
 * 버킷 관리 화면 (화면 12) — 버킷 목록 + 생성 + 수정 + 아카이브/복원 + 완전 삭제.
 * 규격: 목업 SCREEN-12-BUCKET-MANAGE, API 명세 §4.2.
 * 삭제 정책 (Q1): 아카이브로 이동, 완전 삭제는 별도 절차.
 * 지시 51 D-40: 완전 삭제 2단계 확인 (한계 L8 해소) — 미리보기 + 버킷 이름 재입력.
 * 토큰은 메모리에만 둔다 (브라우저 저장소·주소·콘솔 금지).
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
import {
  buckets,
  backups,
  BucketItem,
  ArchiveItem,
  PurgeChallenge,
  ApiError,
} from '@/src/lib/api';
import { formatDateTime } from '@/src/lib/datetime';
import { userMessage } from '@/src/lib/user-message';
import { INGEST_LABEL, ingestPillStyle } from '@/src/lib/ingest-pill';

/** 완전 삭제 확인 상태 — 메모리에만 산다 (지시 51). */
interface PurgeConfirm {
  bucketId: string;
  challenge: PurgeChallenge;
}

export default function BucketManagePage() {
  const [items, setItems] = useState<BucketItem[]>([]);
  const [archives, setArchives] = useState<ArchiveItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 지시 51 D-40: 완전 삭제 확인 — 토큰은 이 상태에만 있다.
  const [confirm, setConfirm] = useState<PurgeConfirm | null>(null);
  const [typedName, setTypedName] = useState('');
  const [purging, setPurging] = useState(false);

  const router = useRouter();

  useEffect(() => {
    load();
  }, []);

  async function load() {
    try {
      const [bucketRes, archiveRes] = await Promise.all([
        buckets.list(),
        backups.archives(),
      ]);
      setItems(bucketRes.items);
      setArchives(archiveRes.items);
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) {
        router.replace('/login');
      } else {
        setError(userMessage(err, '버킷 목록을 불러오지 못했습니다.'));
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
      await buckets.create(newName.trim());
      setNewName('');
      await load();
    } catch (err) {
      setError(userMessage(err, '버킷 생성에 실패했습니다.'));
    } finally {
      setCreating(false);
    }
  }

  async function handleArchive(id: string) {
    try {
      await buckets.archive(id);
      await load();
    } catch (err) {
      setError(userMessage(err, '아카이브에 실패했습니다.'));
    }
  }

  async function handleRestore(id: string) {
    try {
      await buckets.restore(id);
      await load();
    } catch (err) {
      // 지시 25: 501이면 "아직 지원하지 않는 기능입니다", 그 외는 기존 메시지
      if (err instanceof ApiError && err.problem.status === 501) {
        setError('아직 지원하지 않는 기능입니다.');
      } else {
        setError(userMessage(err, '복원에 실패했습니다.'));
      }
    }
  }

  /** 지시 51 D-40: 완전 삭제 1차 — 미리보기·토큰을 받는다 (아무것도 바꾸지 않는다). */
  async function startPurge(bucketId: string) {
    setError(null);
    try {
      await buckets.purgeChallenge(bucketId);
      // 204 가 오면 서버가 이미 지운 것이다 — 목록을 갱신한다 (방어).
      await load();
      return;
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 422) {
        const problem = err.problem as ApiError['problem'] & {
          confirmToken?: string;
          expiresAt?: string;
          preview?: PurgeChallenge['preview'];
        };
        if (problem.confirmToken && problem.preview) {
          setConfirm({
            bucketId,
            challenge: {
              confirmToken: problem.confirmToken,
              expiresAt: problem.expiresAt ?? '',
              preview: problem.preview as PurgeChallenge['preview'],
            },
          });
          setTypedName('');
        } else {
          setError(userMessage(err, '완전 삭제 미리보기를 받지 못했습니다.'));
        }
        return;
      }
      if (err instanceof ApiError && err.problem.status === 409) {
        setError(err.problem.detail ?? '완전 삭제할 수 없는 버킷입니다.');
        return;
      }
      setError(userMessage(err, '완전 삭제를 준비하지 못했습니다.'));
    }
  }

  /** 지시 51 D-40: 완전 삭제 2차 — 토큰 + 다시 입력한 이름으로 실행한다. */
  async function executePurge() {
    if (!confirm) return;
    setPurging(true);
    setError(null);
    try {
      await buckets.purge(
        confirm.bucketId,
        confirm.challenge.confirmToken,
        typedName
      );
      setConfirm(null);
      setTypedName('');
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 422) {
        // 만료·이름 불일치·토큰 재사용 — 확인을 닫고 이유를 알린다.
        setError(
          err.problem.detail ??
            '확인 정보가 유효하지 않습니다. 다시 시도하세요.'
        );
      } else {
        setError(userMessage(err, '완전 삭제에 실패했습니다.'));
      }
      setConfirm(null);
      setTypedName('');
    } finally {
      setPurging(false);
    }
  }

  /** 실행 버튼 활성 조건 — 입력이 미리보기의 버킷 이름과 정확히 같을 때만. */
  const nameMatches =
    confirm !== null && typedName === confirm.challenge.preview.bucketName;

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Stack gap={1}>
        <Heading level={1} style={{ color: '#111827', fontSize: '20px', fontWeight: 700 }}>버킷 관리</Heading>
        <Text style={{ color: '#6b7280', fontSize: '13px' }}>버킷은 메타데이터(레이블) — 추가·이름변경·순서는 속성 변경, 삭제는 아카이브 보존 권장 (Q1)</Text>
      </Stack>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 새 버킷 */}
      <Stack gap={2} style={{ maxWidth: '24rem' }}>
        <Text weight="semibold">새 버킷</Text>
        <Stack direction="horizontal" gap={2}>
          <TextInput
            label="버킷 이름"
            value={newName}
            onChange={setNewName}
            placeholder="예: 리서치"
          />
          <Button
            label={creating ? '생성 중…' : '생성'}
            isDisabled={creating || newName.trim().length === 0}
            clickAction={handleCreate}
          />
        </Stack>
      </Stack>

      {/* 버킷 목록 — 활성 버킷에는 '완전 삭제'를 보이지 않는다 (지시 51). */}
      {items.length === 0 ? (
        <Text color="secondary">활성 버킷이 없습니다.</Text>
      ) : (
        <Stack gap={2}>
          <Stack direction="horizontal" gap={3}>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>버킷</Text>
            <Text style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700 }}>작업</Text>
          </Stack>
          {items.map((item) => (
            <Stack key={item.id} direction="horizontal" gap={3} hAlign="between" style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', padding: '12px 16px' }}>
              <Stack gap={1}>
                <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 600 }}>{item.name}</Text>
                <Text style={ingestPillStyle(item.ingestMode)}>{INGEST_LABEL[item.ingestMode] ?? item.ingestMode}</Text>
                
                <Text color="secondary" size="xsm">{item.id} · 순서 {item.sortOrder}</Text>
              </Stack>
              <Button label="아카이브" clickAction={() => handleArchive(item.id)} />
            </Stack>
          ))}
        </Stack>
      )}

      {/* 아카이브된 버킷 — 여기서만 완전 삭제한다 (지시 51). */}
      {archives.length > 0 && (
        <Stack gap={3}>
          <Heading level={2}>아카이브된 버킷</Heading>
          {archives.map((item) => (
            <Stack key={item.bucketId} gap={2}>
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Text weight="medium">{item.name}</Text>
                <Badge label="아카이브" />
              </Stack>
              <Text color="secondary" size="xsm">
                {item.bucketId} · {formatDateTime(item.archivedAt)}
              </Text>
              <Stack direction="horizontal" gap={2}>
                <Button
                  label="복원"
                  clickAction={() => handleRestore(item.bucketId)}
                />
                <Button
                  label="완전 삭제"
                  isDisabled={purging}
                  clickAction={() => startPurge(item.bucketId)}
                />
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}

      {/* 지시 51 D-40: 완전 삭제 확인 대화 상자 */}
      {confirm && (
        <Stack gap={3} role="dialog" aria-label="완전 삭제 확인">
          <Heading level={2}>완전 삭제 확인</Heading>
          <Text weight="semibold">
            {confirm.challenge.preview.bucketName}
          </Text>
          <Text color="secondary" size="sm">
            노드 {confirm.challenge.preview.nodeCount}개 · 링크{' '}
            {confirm.challenge.preview.linkCount}개
          </Text>
          <Text color="secondary" size="sm">
            마크다운 원본은 보존됩니다.
          </Text>
          <Text color="accent" role="alert">
            {confirm.challenge.preview.warning}
          </Text>
          <Text color="secondary" size="xsm">
            실행하려면 버킷 이름을 그대로 입력하세요.
          </Text>
          <TextInput
            label="버킷 이름"
            value={typedName}
            onChange={setTypedName}
          />
          <Stack direction="horizontal" gap={2}>
            <Button
              label={purging ? '삭제 중…' : '완전 삭제 실행'}
              isDisabled={!nameMatches || purging}
              clickAction={executePurge}
            />
            <Button
              label="취소"
              isDisabled={purging}
              clickAction={() => {
                setConfirm(null);
                setTypedName('');
              }}
            />
          </Stack>
        </Stack>
      )}

      {/* 안내 */}
      <Stack gap={2}>
        <Text color="secondary" size="xsm">
          삭제는 아카이브로 이동합니다. 마크다운 원본은 자동 삭제되지 않습니다 (Q1).
        </Text>
        <Text color="secondary" size="xsm">
          완전 삭제는 아카이브된 버킷만 가능하고, 스토어 파일은 보관 폴더로
          옮겨집니다. 보관 폴더를 비우는 작업은 직접 수행해야 합니다.
        </Text>
      </Stack>
    </Stack>
  );
}