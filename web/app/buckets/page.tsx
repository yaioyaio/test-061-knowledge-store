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
  stores,
  StoreItem,
  BucketItem,
  ArchiveItem,
  PurgeChallenge,
  ApiError,
} from '@/src/lib/api';
import { formatDateTime } from '@/src/lib/datetime';
import { userMessage } from '@/src/lib/user-message';
import { notifyShellRefresh } from '@/src/lib/shell-state';
import { storeStatusText } from '@/src/lib/store-status';
import { loadBucketGraphCounts, formatCount, GraphCounts } from '@/src/lib/bucket-graph-counts';
import { INGEST_LABEL } from '@/src/lib/ingest-pill';
import { SCREEN12_MOCK_ROW_ACTIONS, SCREEN12_MOCK_ROWS } from '@/src/lib/mock/screen-12';
import { MockNote } from '@/src/components/mock-note';

/** 완전 삭제 확인 상태 — 메모리에만 산다 (지시 51). */
interface PurgeConfirm {
  bucketId: string;
  challenge: PurgeChallenge;
}

export default function BucketManagePage() {
  const [storeByBucket, setStoreByBucket] = useState<Record<string, StoreItem>>({});
  const [countsByBucket, setCountsByBucket] = useState<Record<string, GraphCounts>>({});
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
  const [ingestMode, setIngestMode] = useState('manual');
  // 지시 471: 새 버킷의 종류 (R-BKT-5) — 기본 지식.
  const [newKind, setNewKind] = useState('knowledge');
  const [reorderMode, setReorderMode] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  // 지시 438: 아카이브·복원 중 상태 — 누른 행의 단추를 비활성으로 둔다.
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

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
      stores.list().then((res) => { const map: Record<string, StoreItem> = {}; for (const s of res.items) map[s.bucketId] = s; setStoreByBucket(map); }).catch(() => setStoreByBucket({}));
      loadBucketGraphCounts(bucketRes.items.map((b) => b.id), buckets.stats).then(setCountsByBucket).catch(() => setCountsByBucket({}));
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
      await buckets.create(newName.trim(), ingestMode, newKind);
      setNewName('');
      setNewKind('knowledge'); // 지시 475: 만든 뒤 종류 상자를 기본으로 되돌린다
      await load();
      // 지시 438: 성공 뒤 셸 갱신.
      notifyShellRefresh();
    } catch (err) {
      setError(userMessage(err, '버킷 생성에 실패했습니다.'));
    } finally {
      setCreating(false);
    }
  }

  async function handleArchive(id: string) {
    const ok = window.confirm('이 버킷을 아카이브로 옮길까요? 아카이브에서 복원할 수 있습니다.');
    if (!ok) {
      return;
    }
    setArchivingId(id);
    try {
      await buckets.archive(id);
      await load();
      // 지시 438: 성공 뒤 셸 갱신 — 사이드바 «스토어» 수 등.
      notifyShellRefresh();
    } catch (err) {
      setError(userMessage(err, '아카이브에 실패했습니다.'));
    } finally {
      setArchivingId(null);
    }
  }

  async function handleRestore(id: string) {
    setRestoringId(id);
    try {
      await buckets.restore(id);
      await load();
      // 지시 438: 성공 뒤 셸 갱신.
      notifyShellRefresh();
    } catch (err) {
      // 지시 25: 501이면 "아직 지원하지 않는 기능입니다", 그 외는 기존 메시지
      if (err instanceof ApiError && err.problem.status === 501) {
        setError('아직 지원하지 않는 기능입니다.');
      } else {
        setError(userMessage(err, '복원에 실패했습니다.'));
      }
    } finally {
      setRestoringId(null);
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
      // 지시 438: 성공 뒤 셸 갱신.
      notifyShellRefresh();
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

  async function handleRename(id: string) {
    if (!editName.trim()) return;
    try { await buckets.update(id, { name: editName.trim() }); setEditingId(null); await load(); }
    catch (err) { setError(userMessage(err, '이름 변경에 실패했습니다.')); }
  }

  // 지시 471: 있는 버킷의 종류를 바꾼다 (PATCH /buckets/{id} — R-BKT-5).
  async function handleKindChange(id: string, kind: string) {
    try { await buckets.update(id, { kind }); await load(); notifyShellRefresh(); }
    catch (err) { setError(userMessage(err, '버킷 종류 변경에 실패했습니다.')); }
  }
  async function handleMove(id: string, dir: number) {
    const idx = items.findIndex((b) => b.id === id); const other = items[idx + dir];
    if (!other) return;
    try {
      await Promise.all([buckets.update(id, { sortOrder: other.sortOrder }), buckets.update(other.id, { sortOrder: items[idx].sortOrder })]);
      await load();
    } catch (err) { setError(userMessage(err, '순서 변경에 실패했습니다.')); }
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

  const headerCells: Array<[string, string]> = [
    ['버킷', '224px'], ['스토어', '260px'], ['노드 / 엣지', '140px'], ['통합 예외', '120px'], ['작업', '220px'],
  ];

  return (
    <Stack gap={3} style={{ padding: '8px 16px 16px 16px' }}>
      <Stack direction="horizontal" hAlign="between" gap={3} style={{ width: '988px', marginBottom: '8px' }}>
        <Stack gap={1}>
          <Heading level={1} style={{ color: '#111827', fontSize: '20px', fontWeight: 700 }}>버킷 관리</Heading>
          <Text style={{ color: '#6b7280', fontSize: '13px' }}>버킷은 메타데이터(레이블) — 추가·이름변경·순서는 속성 변경, 삭제는 아카이브 보존 권장 (Q1)</Text>
        </Stack>
        <Stack direction="horizontal" gap={2}>
          <Button label="순서 변경" style={{ width: '96px', height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '13px' }} clickAction={() => setReorderMode((v) => !v)} />
          <Button label="+ 버킷" style={{ width: '80px', height: '34px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '13px' }} clickAction={() => document.getElementById('new-bucket-card')?.scrollIntoView({ behavior: 'smooth' })} />
        </Stack>
      </Stack>

      {error && (<Text color="accent" role="alert">{error}</Text>)}

      <Stack gap={2} style={{ width: '988px', background: '#f3f4f6', borderRadius: '6px', height: '36px', paddingLeft: '24px', marginBottom: '-4px' }}>
        <Stack direction="horizontal" gap={0}>
          {headerCells.map(([label, w]) => (
            <Text key={label} style={{ color: '#6b7280', fontSize: '11px', fontWeight: 700, width: w, lineHeight: '36px' }}>{label}</Text>
          ))}
        </Stack>
      </Stack>

      {items.length === 0 ? (
        <>
          <Text color="secondary">활성 버킷이 없습니다.</Text>
          {/* 지시 324 (다): 빈 상태에서만 목업 «버킷» 열 예시 행 3개를 목 자료로
              그린다 (SCREEN-12 :63-104, 지시 6 — 실제 목록 행이 있는 자리에는
              섞지 않는다). 행 모양은 실제 행과 같고, «작업» 단추는 눌러도 아무
              일도 하지 않는 목 자료 조작부다. */}
          {SCREEN12_MOCK_ROWS.map((row) => (
            <Stack key={row.name} direction="horizontal" gap={0} style={{ width: '988px', background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', height: '76px' }}>
              <Stack gap={1} style={{ width: '248px', padding: '18px 0 0 24px' }}>
                {/* 지시 424: 예시 행은 목 상수로만 그려지는 묶음 — 이름 줄에 «예시» 표시. */}
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Text data-mock="true" style={{ color: '#111827', fontSize: '14px', fontWeight: 600 }}>{row.name}</Text>
                  <MockNote />
                </span>
                <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{row.caption}</Text>
              </Stack>
              <Stack gap={1} style={{ width: '260px', padding: '18px 0 0 0' }}>
                <Text data-mock="true" style={{ color: '#374151', fontSize: '12px', fontFamily: 'monospace' }}>{row.storePath}</Text>
                <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{row.storeStatus}</Text>
              </Stack>
              <Stack style={{ width: '140px', padding: '26px 0 0 0' }}>
                <Text data-mock="true" style={{ color: '#374151', fontSize: '13px' }}>{row.counts}</Text>
              </Stack>
              <Stack style={{ width: '120px', padding: '22px 0 0 0' }}>
                <Text data-mock="true" style={{ background: row.pillBg, color: row.pillColor, fontSize: '10px', width: '72px', height: '22px', borderRadius: '11px', textAlign: 'center', lineHeight: '22px' }}>{row.pillLabel}</Text>
              </Stack>
              <Stack direction="horizontal" gap={2} style={{ width: '220px', padding: '20px 12px 0 0', flex: '0 0 220px' }}>
                {/* 지시 425 (다): 예시 묶음 안 «작업» 단추 — 비활성 + title «예시 화면의 단추입니다». */}
                {SCREEN12_MOCK_ROW_ACTIONS.map((action) => (
                  <button key={action.label} type="button" disabled aria-disabled="true" title="예시 화면의 단추입니다" data-mock="true" style={{ width: '64px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: action.color, fontSize: '12px', cursor: 'default', flex: '0 0 64px', minWidth: '64px' }}>{action.label}</button>
                ))}
              </Stack>
            </Stack>
          ))}
        </>
      ) : (
        <Stack gap={2} style={{ width: '988px' }}>
          {items.map((item) => (
            <Stack key={item.id} direction="horizontal" gap={0} style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', height: '76px' }}>
              <Stack gap={1} style={{ width: '248px', padding: '18px 0 0 24px' }}>
                {editingId === item.id ? (
                  <Stack direction="horizontal" gap={2}>
                    <TextInput label="이름" value={editName} onChange={setEditName} />
                    <Button label="저장" clickAction={() => handleRename(item.id)} />
                  </Stack>
                ) : (
                  <>
                    <Text data-ellipsis aria-label={item.name} style={{ color: '#111827', fontSize: '14px', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.name}</Text>
                    <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                      <select data-testid={`kind-select-${item.id}`} aria-label={`${item.name} 종류`} value={item.kind || 'knowledge'} onChange={(e) => handleKindChange(item.id, e.target.value)} style={{ height: '20px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '4px', fontSize: '11px', color: '#374151' }}>
                        <option value="code">코드</option>
                        <option value="knowledge">지식</option>
                        <option value="personal">개인</option>
                      </select>
                      <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{INGEST_LABEL[item.ingestMode] ?? item.ingestMode}</Text>
                    </Stack>
                  </>
                )}
              </Stack>
              <Stack gap={1} style={{ width: '260px', padding: '18px 0 0 0' }}>
                <Text data-mock="true" style={{ color: '#374151', fontSize: '12px', fontFamily: 'monospace' }}>—</Text>
                <Text data-testid="bucket-store-status" style={{ color: storeByBucket[item.id]?.state === 'running' ? '#047857' : storeByBucket[item.id]?.state === 'error' ? '#b91c1c' : '#9ca3af', fontSize: '11px' }}>{storeStatusText(storeByBucket[item.id])}</Text>
              </Stack>
              <Stack style={{ width: '140px', padding: '26px 0 0 0' }}>
                <Text data-testid="bucket-graph-counts" style={{ color: '#374151', fontSize: '13px' }}>{countsByBucket[item.id] ? `${formatCount(countsByBucket[item.id].nodeCount)} / ${formatCount(countsByBucket[item.id].relCount)}` : '—'}</Text>
              </Stack>
              <Stack style={{ width: '120px', padding: '22px 0 0 0' }}>
                {item.integrationException ? (
                  <Text style={{ background: '#fffbeb', color: '#b45309', fontSize: '10px', width: '72px', height: '22px', borderRadius: '11px', textAlign: 'center', lineHeight: '22px' }}>별도 유지</Text>
                ) : (
                  <Text style={{ background: '#f3f4f6', color: '#4b5563', fontSize: '10px', width: '72px', height: '22px', borderRadius: '11px', textAlign: 'center', lineHeight: '22px' }}>병합 가능</Text>
                )}
              </Stack>
              <Stack direction="horizontal" gap={2} style={{ width: '220px', padding: '20px 12px 0 0', flex: '0 0 220px' }}>
                {reorderMode ? (
                  <>
                    <Button label="↑" style={{ width: '26px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '12px' }} clickAction={() => handleMove(item.id, -1)} />
                    <Button label="↓" style={{ width: '26px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '12px' }} clickAction={() => handleMove(item.id, 1)} />
                  </>
                ) : (
                  <>
                    <Button label="이름" style={{ flex: '0 0 64px', minWidth: '64px', width: '64px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => { setEditingId(item.id); setEditName(item.name); }} />
                    <Button label="설정" style={{ flex: '0 0 64px', minWidth: '64px', width: '64px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => router.push('/settings')} />
                    <Button label={archivingId === item.id ? '아카이브 중…' : '아카이브'} isDisabled={archivingId === item.id} style={{ flex: '0 0 64px', minWidth: '64px', width: '64px', height: '26px', padding: '0 4px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#b91c1c', fontSize: '12px' }} clickAction={() => handleArchive(item.id)} />
                  </>
                )}
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}

      <Stack style={{ width: '988px', minHeight: '88px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '16px 24px', gap: '4px' }}>
        <Text style={{ color: '#b45309', fontSize: '13px', fontWeight: 700 }}>버킷 삭제 정책 (Q1 확정 — 아카이브 보존)</Text>
        <Text style={{ color: '#92400e', fontSize: '12px' }}>삭제 시 스토어는 즉시 삭제하지 않고 읽기 전용 아카이브로 이동합니다 (물리 통합 아카이브 원칙 R-INT-3과 정합).</Text>
        <Text style={{ color: '#92400e', fontSize: '12px' }}>아카이브는 [백업/복원] 화면(N9)에서 조회·복원할 수 있으며, 완전 삭제는 별도 확인 후 가능합니다.</Text>
      </Stack>

      {/* 지시 382 화면 12: 양식 카드 높이 120(목업 SCREEN-12 :112 (252,564,988,120))
          — 안 여백 20→16, 줄 간격 8→4. «버킷 생성» 단추는 카드 위에서 +72
          (목업 (1096,636) = 카드 위 +72)에 온다. 이름 칸 왼쪽 변 x=320,
          «인제스트 유형» 글 x=588, 유형 상자 x=680 — 칸 왼쪽 변 기준 누적
          계산: 내용 시작 276 + «이름» 글 24 + 간격 20 = 320(칸 폭 240 → 끝
          560) + 간격 28 = 588(글 폭 72 → 끝 660) + 간격 20 = 680(상자 폭
          200). 옆·아래 요소는 세로로만 영향(8px 안), 글자 잘림 없음. */}
      <Stack id="new-bucket-card" gap={1} style={{ width: '988px', minHeight: '120px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '16px 24px' }}>
        <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>새 버킷 추가</Text>
        <Stack direction="horizontal" gap={0} style={{ alignItems: 'center' }}>
          <Text style={{ color: '#6b7280', fontSize: '12px', width: '24px', flex: '0 0 24px' }}>이름</Text>
          <span style={{ width: '240px', marginLeft: '20px' }}><TextInput label="이름" value={newName} onChange={setNewName} placeholder="예: 업무 / 회의록" isLabelHidden /></span>
          {/* 지시 382 화면 12: «인제스트 유형» 글 왼쪽 변 588 (칸 끝 560 + 28),
              폭 92 (588+92=680) — 유형 상자가 x=680 에서 시작. */}
          <Text style={{ color: '#6b7280', fontSize: '12px', width: '92px', flex: '0 0 92px', marginLeft: '28px', whiteSpace: 'nowrap' }}>인제스트 유형</Text>
          <select aria-label="인제스트 유형" value={ingestMode} onChange={(e) => setIngestMode(e.target.value)} style={{ width: '200px', height: '30px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px' }}>
            <option value="manual">수동</option>
            <option value="semi_auto">반자동</option>
            <option value="auto">자동 인제스트</option>
          </select>
          {/* 지시 471: 버킷 종류 (R-BKT-5) — 유형 상자 뒤에 덧붙인다. 앞 요소의 위치는 그대로다. */}
          <Text style={{ color: '#6b7280', fontSize: '12px', width: '28px', flex: '0 0 28px', marginLeft: '28px', whiteSpace: 'nowrap' }}>종류</Text>
          <select data-testid="new-bucket-kind" aria-label="버킷 종류" value={newKind} onChange={(e) => setNewKind(e.target.value)} style={{ width: '120px', height: '30px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px' }}>
            <option value="code">코드</option>
            <option value="knowledge">지식</option>
            <option value="personal">개인</option>
          </select>
        </Stack>
        <Stack direction="horizontal" hAlign="between" style={{ alignItems: 'center' }}>
          <Text style={{ color: '#9ca3af', fontSize: '11px' }}>새 버킷 = 새 스토어 = 새 프로세스 (1:1:1) · 생성 시 Relate 스토어가 초기화됩니다</Text>
          <Button label={creating ? '생성 중…' : '버킷 생성'} isDisabled={creating || newName.trim().length === 0} style={{ width: '120px', height: '32px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '13px' }} clickAction={handleCreate} />
        </Stack>
      </Stack>

      {archives.length > 0 && (
        <Stack gap={3}>
          <Heading level={2}>아카이브된 버킷</Heading>
          {archives.map((item) => (
            <Stack key={item.bucketId} gap={2}>
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Text weight="medium">{item.name}</Text>
                <Badge label="아카이브" />
              </Stack>
              <Text color="secondary" size="xsm">{item.bucketId} · {formatDateTime(item.archivedAt)}</Text>
              <Stack direction="horizontal" gap={2}>
                <Button label={restoringId === item.bucketId ? '복원 중…' : '복원'} isDisabled={restoringId === item.bucketId} clickAction={() => handleRestore(item.bucketId)} />
                <Button label="완전 삭제" isDisabled={purging} clickAction={() => startPurge(item.bucketId)} />
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}

      {confirm && (
        <Stack gap={3} role="dialog" aria-label="완전 삭제 확인">
          <Heading level={2}>완전 삭제 확인</Heading>
          <Text weight="semibold">{confirm.challenge.preview.bucketName}</Text>
          <Text color="secondary" size="sm">노드 {confirm.challenge.preview.nodeCount}개 · 링크 {confirm.challenge.preview.linkCount}개</Text>
          <Text color="secondary" size="sm">마크다운 원본은 보존됩니다.</Text>
          <Text color="accent" role="alert">{confirm.challenge.preview.warning}</Text>
          <Text color="secondary" size="xsm">실행하려면 버킷 이름을 그대로 입력하세요.</Text>
          <TextInput label="버킷 이름" value={typedName} onChange={setTypedName} />
          <Stack direction="horizontal" gap={2}>
            <Button label={purging ? '삭제 중…' : '완전 삭제 실행'} isDisabled={!nameMatches || purging} clickAction={executePurge} />
            <Button label="취소" isDisabled={purging} clickAction={() => { setConfirm(null); setTypedName(''); }} />
          </Stack>
        </Stack>
      )}
    </Stack>
  );
}