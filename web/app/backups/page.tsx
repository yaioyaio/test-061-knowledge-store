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
import { SCREEN14_MOCK_RESTORE_POLICY_LINES } from '@/src/lib/mock/screen-14';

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
      <ScreenHeader title="백업 / 복원" subtitle="Relate clone 기반 스냅샷 백업 · 아카이브(버킷 삭제·물리 통합 원본) 조회 (N9)" right={<Button label={creating ? '생성 중…' : '백업 생성'} isDisabled={creating} style={{ height: '34px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '13px', padding: '0 16px' }} clickAction={handleCreate} />} />
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      {message && (<Text color="primary" role="status">{message}</Text>)}
      <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>백업 스냅샷 ({items.length})</Text>
      {items.length === 0 ? (
        <Text color="secondary">백업이 없습니다.</Text>
      ) : (
        <>
        <Stack gap={2}>
          <TableHeaderBand cols={[{ label: '백업', width: 360 }, { label: '상태', width: 120 }, { label: '크기', width: 100 }, { label: '생성 시각', width: 160 }, { label: '작업', width: 160 }]} />
          {items.slice(0, visibleCount).map((item) => (
            <Card key={item.id} width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '68px', padding: '16px 24px' }}>
              <Stack direction="horizontal" gap={2} style={{ alignItems: 'flex-start' }}>
                <Stack data-testid="backup-col-target" gap={1} style={colStyle(360)}>
                  <Text data-ellipsis aria-label={item.path} style={{ color: '#111827', fontSize: '13px', fontWeight: 600 }}>{item.path}</Text>
                  <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{item.kind} · {item.includesGraph ? '그래프 포함' : '그래프 제외'}</Text>
                </Stack>
                <Stack data-testid="backup-col-state" gap={1} style={colStyle(120)}>
                  <Text style={{ background: item.state === 'succeeded' ? '#ecfdf5' : item.state === 'failed' ? '#fef2f2' : '#f3f4f6', color: item.state === 'succeeded' ? '#047857' : item.state === 'failed' ? '#b91c1c' : '#4b5563', fontSize: '10px', height: '20px', borderRadius: '10px', padding: '0 12px', lineHeight: '20px', display: 'inline-block', alignSelf: 'flex-start' }}>{item.state}</Text>
                </Stack>
                <Stack data-testid="backup-col-size" gap={1} style={colStyle(100)}>
                  <Text style={{ color: '#374151', fontSize: '13px' }}>{formatSize(item.sizeBytes)}</Text>
                </Stack>
                <Stack data-testid="backup-col-created" gap={1} style={colStyle(160)}>
                  <Text style={{ color: '#374151', fontSize: '12px' }}>{formatDateTime(item.createdAt)}</Text>
                </Stack>
                <Stack data-testid="backup-col-actions" direction="horizontal" gap={2} style={{ flex: '0 0 auto', overflow: 'visible', minWidth: 0 }}>
                  <Button label="복원" style={{ minWidth: '64px', padding: '0 12px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => handleRestore(item.id)} />
                  <Button label="삭제" style={{ minWidth: '64px', padding: '0 12px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => handleDelete(item.id)} />
                </Stack>
              </Stack>
            </Card>
          ))}
        </Stack>
        {items.length > visibleCount && (
          <Button label={`더 보기 (남은 ${items.length - visibleCount}건)`} style={{ height: '28px', padding: '0 12px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => setVisibleCount((v) => v + 50)} />
        )}
        </>
      )}
      <Stack gap={4}>
        <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>아카이브 (읽기 전용)</Text>
        {archiveError && (<Text color="accent" role="alert">{archiveError}</Text>)}
        <Stack gap={2}>
          <TableHeaderBand cols={[{ label: '아카이브', width: 288 }, { label: '아카이브 시각', width: 200 }, { label: '작업', width: 220 }]} />
          {archives.length === 0 && !archiveError ? (
            <Text style={{ color: '#6b7280', fontSize: '12px' }}>아카이브된 버킷이 없습니다.</Text>
          ) : (
            archives.map((item) => (
              <Card key={item.bucketId} width={988} padding={6} style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '6px', minHeight: '68px', padding: '16px 24px' }}>
                <Stack direction="horizontal" gap={2} style={{ alignItems: 'flex-start' }}>
                  <Stack gap={1} style={colStyle(288)}>
                    <Text style={{ color: '#6b7280', fontSize: '13px', fontWeight: 600 }}>{item.name}</Text>
                    <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{item.bucketId}</Text>
                  </Stack>
                  <Stack gap={1} style={colStyle(200)}>
                    <Text style={{ color: '#6b7280', fontSize: '12px' }}>{formatDateTime(item.archivedAt)}</Text>
                  </Stack>
                  <Stack gap={1} style={{ flex: '0 0 auto', minWidth: 0 }}>
                    <Link href="/buckets">
                      <Text style={{ color: '#2563eb', fontSize: '12px' }}>버킷 관리에서 복원 · 완전 삭제 →</Text>
                    </Link>
                  </Stack>
                </Stack>
              </Card>
            ))
          )}
        </Stack>
        <Card width={988} padding={6} style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '20px 24px' }}>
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
