'use client';

/**
 * 백업 화면 (화면 14) — 백업 목록 + 생성 + 복원 + 삭제.
 * 규격: 목업 SCREEN-14-BACKUP-RESTORE, API 명세 §4.10 GET/POST /backups.
 * 그래프는 파생물이므로 기본 제외, 선택 옵션으로 포함.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button, Stack, Text } from '@astryxdesign/core';
import { Card } from '@astryxdesign/core/Card';
import { ScreenHeader, TableHeaderBand, colStyle } from '@/src/components/bucket-screen';
import { backups, BackupItem, ArchiveItem, ApiError } from '@/src/lib/api';
import { formatDateTime } from '@/src/lib/datetime';
import { userMessage } from '@/src/lib/user-message';
import { SCREEN14_MOCK_RESTORE_POLICY_LINES, SCREEN14_MOCK_BACKUP_ROWS, SCREEN14_MOCK_ARCHIVE_ROW } from '@/src/lib/mock/screen-14';

/** 지시 339 항목 3: 상태·종류 영어 원문 → 한국어 표기. 표에 없는 값만 원문
 *  그대로 보여 준다 (서버가 주는 값 전체 목록은 확인 못 함 — 지어내지 않음). */
const STATE_LABEL: Record<string, string> = {
  succeeded: '완료',
  failed: '실패',
  running: '진행 중',
  pending: '대기',
};
const KIND_LABEL: Record<string, string> = {
  manual: '수동',
  auto: '자동',
  scheduled: '자동',
};

function stateLabel(state: string): string {
  return STATE_LABEL[state] ?? state;
}
function kindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? kind;
}

/** 지시 339 항목 4: 행 이름 — 목업 꼴 «수동 백업 — 2026-12-25». 생성 날짜는
 *  응답 문자열 앞 10자(ISO 날짜)라 별도 서식 함수가 필요 없다. 경로는 title 로 둔다. */
function backupName(item: BackupItem): string {
  const kind = kindLabel(item.kind) === '수동' ? '수동 백업' : '자동 백업';
  return `${kind} — ${item.createdAt.slice(0, 10)}`;
}

function formatSize(sizeBytes: number | null): string {
  if (sizeBytes === null) return '—';
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = sizeBytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

export default function BackupsPage() {
  const [items, setItems] = useState<BackupItem[]>([]);
  const [visibleCount, setVisibleCount] = useState(50);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [archives, setArchives] = useState<ArchiveItem[]>([]);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    load();
    loadArchives();
  }, []);

  async function loadArchives() {
    try {
      const res = await backups.archives();
      setArchives(res.items);
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) {
        router.replace('/login');
      } else {
        setArchiveError(userMessage(err, '아카이브 목록을 불러오지 못했습니다.'));
      }
    }
  }

  async function load() {
    try {
      const res = await backups.list();
      setItems(res.items);
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) {
        router.replace('/login');
      } else {
        setError(userMessage(err, '백업 목록을 불러오지 못했습니다.'));
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate() {
    setCreating(true);
    setError(null);
    try {
      await backups.create(false);
      await load();
    } catch (err) {
      setError(userMessage(err, '백업 생성에 실패했습니다.'));
    } finally {
      setCreating(false);
    }
  }

  async function handleRestore(id: string) {
    // 지시 27: 복원 확인 대화 — 현재 내용은 복원 전 보관 폴더에 남는다.
    const ok = window.confirm('복원하면 현재 내용이 복원 전 보관 폴더에 남습니다. 계속할까요?');
    if (!ok) {
      return;
    }
    setError(null);
    setMessage(null);
    try {
      const res = await backups.restore(id);
      setMessage(`복원이 완료되었습니다. (${res.restoredFiles}개 파일)`);
      await load();
    } catch (err) {
      // 지시 25: 501이면 "아직 지원하지 않는 기능입니다", 그 외는 기존 메시지
      if (err instanceof ApiError && err.problem.status === 501) {
        setError('아직 지원하지 않는 기능입니다.');
      } else if (err instanceof ApiError && err.problem.status === 409) {
        setError('복원할 수 없습니다. 대상 스토어가 실행 중이거나 완료된 백업이 아닙니다.');
      } else {
        setError(userMessage(err, '복원에 실패했습니다.'));
      }
    }
  }

  async function handleDelete(id: string) {
    const ok = window.confirm('이 백업을 삭제할까요? 삭제하면 되돌릴 수 없습니다.');
    if (!ok) {
      return;
    }
    try {
      await backups.remove(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError(userMessage(err, '삭제에 실패했습니다.'));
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
      <ScreenHeader title="백업 / 복원" subtitle="Relate clone 기반 스냅샷 백업 · 아카이브(버킷 삭제·물리 통합 원본) 조회 (N9)" right={<Button label={creating ? '생성 중…' : '+ 전체 백업 생성'} isDisabled={creating} style={{ width: '160px', height: '34px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '13px', padding: '0 16px' }} clickAction={handleCreate} />} />
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      {message && (<Text color="primary" role="status">{message}</Text>)}
      {/* 지시 348 화면 14 항목 3: 아래 구역이 밀리지 않게 제목 줄 간격을 좁힌다. */}
      <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700, marginTop: '-4px', marginBottom: '-6px' }}>백업 스냅샷 ({items.length})</Text>
      {items.length === 0 ? (
        /* 지시 339 항목 9: 백업 0건 — 표 머리 + 목업 예시 행 3개(전체/개인 노트/코드
           그래프 백업, 목업 SCREEN-14 :66-95)를 목 자료로 그린다. «백업이 없습니다.»
           빈 상태 글은 쓰지 않는다 (지시 규칙). 예시 행 단추는 동작 없는 목 단추. */
        <Stack gap={2} data-testid="backup-mock-list" data-mock="true">
          <TableHeaderBand cols={[{ label: '백업', width: 284 }, { label: '포함 스토어', width: 200 }, { label: '크기', width: 120 }, { label: '생성 시각', width: 160 }, { label: '작업', width: 176 }]} />
          {SCREEN14_MOCK_BACKUP_ROWS.map((row) => (
            <Card key={row.name} width={988} padding={6} data-testid="backup-mock-row" data-mock="true" style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '68px', padding: '14px 24px', boxSizing: 'border-box' }}>
              <Stack direction="horizontal" gap={0} style={{ alignItems: 'flex-start' }}>
                <Stack gap={1} style={colStyle(284)}>
                  <Text data-mock="true" style={{ color: '#111827', fontSize: '13px', fontWeight: 600 }}>{row.name}</Text>
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{row.sub}</Text>
                </Stack>
                <Stack gap={1} style={colStyle(200)}>
                  <Text data-mock="true" style={{ color: '#374151', fontSize: '12px' }}>{row.stores}</Text>
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{row.storesSub}</Text>
                </Stack>
                <Stack gap={1} style={colStyle(120)}>
                  <Text data-mock="true" style={{ color: '#374151', fontSize: '13px' }}>{row.size}</Text>
                </Stack>
                <Stack gap={1} style={colStyle(160)}>
                  <Text data-mock="true" style={{ color: '#374151', fontSize: '12px' }}>{row.created}</Text>
                </Stack>
                <Stack direction="horizontal" gap={2} style={{ flex: '0 0 176px', width: '176px', gap: '8px' }}>
                  {['복원', '삭제'].map((label) => (
                    <button
                      key={label}
                      type="button"
                      data-mock="true"
                      style={{ width: '64px', minWidth: '64px', padding: 0, flex: '0 0 64px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', cursor: 'pointer' }}
                    >
                      {label}
                    </button>
                  ))}
                </Stack>
              </Stack>
            </Card>
          ))}
        </Stack>
      ) : (
        <>
        {/* 지시 339 항목 10: 행이 50건이라도 구역(아카이브 표·복원 정책)이 첫 화면에서
            밀리지 않게 목록 묶음 높이를 행 3개 분량으로 제한하고 스크롤한다.
            지시 348 화면 14 항목 1: 236px 은 행 3개(220) + 머리(36) + 간격(8) = 264 —
            셋째 행이 잘리므로 264px 로 늘린다. «50건씩» 표시 동작(지시 231)은 그대로 둔다. */}
        <Stack gap={2} data-testid="backup-list" style={{ maxHeight: '264px', overflowY: 'auto' }}>
          {/* 지시 339 항목 1·2: 머리 열을 목업대로 — 백업/포함 스토어/크기/생성 시각/작업,
              칸 폭 284/200/120/160/176 (행과 동일, 행 간격 0). */}
          <TableHeaderBand cols={[{ label: '백업', width: 284 }, { label: '포함 스토어', width: 200 }, { label: '크기', width: 120 }, { label: '생성 시각', width: 160 }, { label: '작업', width: 176 }]} />
          {items.slice(0, visibleCount).map((item) => (
            /* 지시 339 항목 6: 행 높이 68 — padding '14px 24px'. */
            <Card key={item.id} width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '68px', padding: '14px 24px' }}>
              {/* 지시 339 항목 2: 행 칸 간격 0 — 목표 머리와의 어긋남 제거. */}
              <Stack direction="horizontal" gap={0} style={{ alignItems: 'flex-start' }}>
                <Stack data-testid="backup-col-target" gap={1} style={colStyle(284)}>
                  {/* 지시 339 항목 3·4: 이름은 목업 꼴 «수동 백업 — 날짜», 경로는 title 로. */}
                  <Text data-ellipsis style={{ color: '#111827', fontSize: '13px', fontWeight: 600 }} aria-label={item.path}>{backupName(item)}</Text>
                  <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{kindLabel(item.kind)}</Text>
                </Stack>
                {/* 지시 339 항목 1: 둘째 칸은 «포함 스토어» — 포함 스토어 값을 주는 API 가
                    없어 첫 줄에 그래프 포함 여부, 둘째 줄에 상태(한글)를 둔다 (문서 지시). */}
                <Stack data-testid="backup-col-state" gap={1} style={colStyle(200)}>
                  <Text style={{ color: '#374151', fontSize: '12px' }}>{item.includesGraph ? '그래프 포함' : '그래프 제외'}</Text>
                  <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{stateLabel(item.state)}</Text>
                </Stack>
                <Stack data-testid="backup-col-size" gap={1} style={colStyle(120)}>
                  <Text style={{ color: '#374151', fontSize: '13px' }}>{formatSize(item.sizeBytes)}</Text>
                </Stack>
                <Stack data-testid="backup-col-created" gap={1} style={colStyle(160)}>
                  <Text style={{ color: '#374151', fontSize: '12px' }}>{formatDateTime(item.createdAt)}</Text>
                </Stack>
                {/* 지시 339 항목 1: 작업 칸 폭 176 — 단추 2개(64×26)가 카드 안에 든다. */}
                <Stack data-testid="backup-col-actions" direction="horizontal" gap={2} style={{ flex: '0 0 176px', width: '176px', gap: '8px', overflow: 'visible', minWidth: 0 }}>
                  <Button label="복원" style={{ width: '64px', minWidth: '64px', padding: 0, flex: '0 0 64px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => handleRestore(item.id)} />
                  <Button label="삭제" style={{ width: '64px', minWidth: '64px', padding: 0, flex: '0 0 64px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => handleDelete(item.id)} />
                </Stack>
              </Stack>
            </Card>
          ))}
        </Stack>
        {items.length > visibleCount && (
          /* 지시 348 화면 14 항목 2: «더 보기»는 목업에 없는 실제 기능 — 그대로 두되
             본문 카드 폭(988) 안에서만 쓰게 한다. */
          <Button label={`더 보기 (남은 ${items.length - visibleCount}건)`} style={{ width: '988px', height: '28px', padding: '0 12px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => setVisibleCount((v) => v + 50)} />
        )}
        </>
      )}
      <Stack gap={4}>
        <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>아카이브 (읽기 전용)</Text>
        {archiveError && (<Text color="accent" role="alert">{archiveError}</Text>)}
        <Stack gap={2}>
          {/* 지시 339 항목 8(가): 아카이브 머리 4칸 — 목업대로 아카이브/출처/보존일/작업,
              칸 폭 284/200/280/176. */}
          <TableHeaderBand cols={[{ label: '아카이브', width: 284 }, { label: '출처', width: 200 }, { label: '보존일', width: 280 }, { label: '작업', width: 176 }]} />
          {archives.length === 0 && !archiveError ? (
            /* 지시 339 항목 8(다): 아카이브 0건 — 목업 예시 행 1개(code.rl 아카이브,
               목업 :102-110)를 목 자료로 그린다. «아카이브된 버킷이 없습니다.» 빈 상태
               글은 쓰지 않는다. 예시 행 단추는 동작 없는 목 단추. */
            <Card data-testid="archive-mock-row" data-mock="true" width={988} padding={6} style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '68px', padding: '14px 24px', boxSizing: 'border-box' }}>
              <Stack direction="horizontal" gap={0} style={{ alignItems: 'flex-start' }}>
                <Stack gap={1} style={colStyle(284)}>
                  <Text data-mock="true" style={{ color: '#6b7280', fontSize: '13px', fontWeight: 600 }}>{SCREEN14_MOCK_ARCHIVE_ROW.name}</Text>
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN14_MOCK_ARCHIVE_ROW.sub}</Text>
                </Stack>
                <Stack gap={1} style={colStyle(200)}>
                  <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px' }}>{SCREEN14_MOCK_ARCHIVE_ROW.source}</Text>
                </Stack>
                <Stack gap={1} style={colStyle(280)}>
                  <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '12px' }}>{SCREEN14_MOCK_ARCHIVE_ROW.kept}</Text>
                </Stack>
                <Stack direction="horizontal" gap={2} style={{ flex: '0 0 176px', width: '176px', gap: '8px' }}>
                  {['복원 원본', '완전 삭제'].map((label) => (
                    <button
                      key={label}
                      type="button"
                      data-mock="true"
                      style={{ width: '90px', minWidth: '90px', padding: 0, flex: '0 0 90px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#9ca3af', fontSize: '12px', cursor: 'pointer' }}
                    >
                      {label}
                    </button>
                  ))}
                </Stack>
              </Stack>
            </Card>
          ) : (
            archives.map((item) => (
              <Card key={item.bucketId} width={988} padding={6} style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '68px', padding: '14px 24px' }}>
                <Stack direction="horizontal" gap={0} style={{ alignItems: 'flex-start' }}>
                  <Stack gap={1} style={colStyle(284)}>
                    <Text style={{ color: '#6b7280', fontSize: '13px', fontWeight: 600 }}>{item.name}</Text>
                    <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{item.bucketId}</Text>
                  </Stack>
                  {/* 지시 339 항목 8: 출처 칸 — 출처를 주는 API 가 없어 아카이브 시각을
                      두지 않고 «—» 로 둔다 (지어내지 않음). 보존일 칸도 동일. */}
                  <Stack gap={1} style={colStyle(200)}>
                    <Text style={{ color: '#9ca3af', fontSize: '12px' }}>—</Text>
                  </Stack>
                  <Stack gap={1} style={colStyle(280)}>
                    <Text style={{ color: '#9ca3af', fontSize: '12px' }}>{formatDateTime(item.archivedAt)}</Text>
                  </Stack>
                  {/* 지시 339 항목 8(나): 작업 칸 — 목업대로 단추 2개(복원 원본·완전
                      삭제, 각 90×26). 누르면 /buckets 로 간다 (기존 이동 동작 유지). */}
                  <Stack direction="horizontal" gap={2} style={{ flex: '0 0 176px', width: '176px', gap: '8px', minWidth: 0 }}>
                    <Link href="/buckets" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '90px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#9ca3af', fontSize: '12px', textDecoration: 'none' }}>복원 원본</Link>
                    <Link href="/buckets" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '90px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#9ca3af', fontSize: '12px', textDecoration: 'none' }}>완전 삭제</Link>
                  </Stack>
                </Stack>
              </Card>
            ))
          )}
        </Stack>
        {/* 지시 348 화면 14 항목 3: 카드 패딩 14px 24px — 목업 카드 높이 88. */}
        <Card width={988} padding={6} style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '14px 24px' }}>
          <Stack gap={1}>
            <Text style={{ color: '#1d4ed8', fontSize: '12px', fontWeight: 600 }}>복원 정책</Text>
            {/* 지시 306 (다): 목업 «복원 정책» 본문 줄 2개 — 첫 줄(복원은 대상 스토어를…)은
                화면에 없었고 둘째 줄은 축약본이었다. 목업 글자 그대로 목 자료로 그린다. */}
            {SCREEN14_MOCK_RESTORE_POLICY_LINES.map((line) => (
              <Text key={line} data-mock="true" style={{ color: '#1e40af', fontSize: '11px' }}>{line}</Text>
            ))}
          </Stack>
        </Card>
      </Stack>
    </Stack>
  );
}
