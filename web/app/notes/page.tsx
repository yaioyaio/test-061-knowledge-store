'use client';

/**
 * 노트 편집기 화면 (화면 04) — 노트 목록 + 마크다운 편집 + 저장/재색인.
 * 규격: 목업 SCREEN-04-NOTE-EDITOR, API 명세 §4.11.
 * 원본 원칙(P1): 노트는 마크다운 원본, 그래프는 파생물. 재색인은 인제스트 잡 생성.
 * 지시 61 D-47: 재색인 뒤 잡 상태를 폴링해 결과(미리보기 준비·실패·시간 초과)를
 * 안내한다 — 인제스트 화면에서 검토·커밋해야 그래프에 반영된다는 사실을 알린다.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Button,
  Stack,
  Text,
  TextInput,
} from '@astryxdesign/core';
import { TextArea } from '@astryxdesign/core/TextArea';
import { BucketSelector } from '@/src/components/bucket-screen';
import {
  notes,
  buckets,
  ingest,
  BucketItem,
  NoteListItem,
  NoteDetail,
} from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';
import { asText } from '@/src/lib/text';
import { formatDateTime } from '@/src/lib/datetime';
import { SCREEN04_MOCK_NOTE_ROWS, SCREEN04_MOCK_EDITOR } from '@/src/lib/mock/screen-04';

/** 재색인 잡 폴링 — 간격 2초, 최대 60초 (지시 61 D-47 (2)). */
const REINDEX_POLL_MS = 2000;
const REINDEX_POLL_MAX_MS = 60_000;

/** 재색인 폴링 상태 (지시 61 D-47 (3)). */
type ReindexWatch =
  | { phase: 'polling'; jobId: string }
  | { phase: 'ready'; jobId: string }
  | { phase: 'failed'; jobId: string; detail: string }
  | { phase: 'timeout'; jobId: string };

export default function NotesPage() {
  const [bucketList, setBucketList] = useState<BucketItem[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<string>('');
  const [items, setItems] = useState<NoteListItem[]>([]);
  // 지시 154 나: 목록 위 검색어. 빈 값이면 notes.list 에 인자를 넘기지 않는다.
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<NoteDetail | null>(null);
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [showNewForm, setShowNewForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // 지시 61 D-47 — 재색인 뒤 잡 상태 폴링 결과.
  const [reindexWatch, setReindexWatch] = useState<ReindexWatch | null>(null);
  // 폴링 타이머 정리용 (화면을 떠나거나 다른 노트를 고르면 중단 — D-47 (2)).
  const reindexTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (reindexTimer.current) clearInterval(reindexTimer.current);
    };
  }, []);

  /** 재색인 폴링을 멈추고 타이머를 정리한다. */
  function stopReindexPolling() {
    if (reindexTimer.current) {
      clearInterval(reindexTimer.current);
      reindexTimer.current = null;
    }
  }

  useEffect(() => {
    buckets
      .list()
      .then((res) => {
        setBucketList(res.items);
        if (res.items.length > 0) {
          setSelectedBucket(res.items[0].id);
        }
      })
      .catch((err) => setError(userMessage(err, '버킷 목록을 불러오지 못했습니다.')))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!selectedBucket) return;
    const trimmed = query.trim();
    notes
      .list(trimmed.length > 0 ? trimmed : undefined, selectedBucket)
      .then((res) => setItems(res.items))
      .catch((err) => setError(userMessage(err, '노트 목록을 불러오지 못했습니다.')));
  }, [selectedBucket, query]);

  async function openNote(id: string) {
    // 지시 61 D-47 (2): 다른 노트를 고르면 재색인 폴링을 중단한다.
    stopReindexPolling();
    setReindexWatch(null);
    setError(null);
    try {
      const note = await notes.get(id);
      setSelected(note);
      // 지시 49 P2: 서버가 본문을 생략하면 빈 본문으로 둔다 (그대로 두면 저장에 undefined가 간다).
      setBody(asText(note.body));
      setDirty(false);
    } catch (err) {
      setError(userMessage(err, '노트를 열지 못했습니다.'));
    }
  }

  async function handleSave() {
    if (!selected) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await notes.save(selected.id, body);
      setDirty(false);
      setNotice('저장했습니다.');
    } catch (err) {
      setError(userMessage(err, '저장에 실패했습니다.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleReindex() {
    if (!selected) return;
    setReindexing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await notes.reindex(selected.id);
      // 지시 61 D-47: 재색인 잡 생성 후 상태를 폴링한다 — 인제스트 화면에서
      // 검토·커밋해야 그래프에 반영된다는 사실을 알린다.
      stopReindexPolling();
      setReindexWatch({ phase: 'polling', jobId: res.jobId });
      pollReindexJob(res.jobId);
    } catch (err) {
      setError(userMessage(err, '재색인에 실패했습니다.'));
    } finally {
      setReindexing(false);
    }
  }

  /** 재색인 잡 상태를 주기적으로 확인한다 (지시 61 D-47 (2)·(3)). */
  function pollReindexJob(jobId: string) {
    // 시간 초과 판정은 틱 수로 한다 — 렌더 중 Date.now 같은 불Pure 함수를
    // 쓰지 않는다 (eslint react-compiler 규칙). 2초 × 30틱 = 최대 60초.
    let ticks = 0;
    reindexTimer.current = setInterval(() => {
      ticks += 1;
      ingest
        .getJob(jobId)
        .then((job) => {
          if (job.state === 'preview_ready') {
            stopReindexPolling();
            setReindexWatch({ phase: 'ready', jobId });
          } else if (job.state === 'failed' || job.state === 'cancelled') {
            stopReindexPolling();
            setReindexWatch({ phase: 'failed', jobId, detail: asText(job.errorDetail) });
          } else if (ticks * REINDEX_POLL_MS >= REINDEX_POLL_MAX_MS) {
            stopReindexPolling();
            setReindexWatch({ phase: 'timeout', jobId });
          }
          // 그 외(queued·running 등)는 다음 주기에 다시 확인한다.
        })
        .catch(() => {
          // 상태 조회 실패는 조용히 둔다 — 시간 초과 틱이면 timeout으로 마무리한다.
          if (ticks * REINDEX_POLL_MS >= REINDEX_POLL_MAX_MS) {
            stopReindexPolling();
            setReindexWatch({ phase: 'timeout', jobId });
          }
        });
    }, REINDEX_POLL_MS);
  }

  async function handleCreate() {
    if (!newTitle.trim() || !selectedBucket) return;
    setError(null);
    setNotice(null);
    try {
      await notes.create(selectedBucket, newTitle.trim());
      setNewTitle('');
      const res = await notes.list(undefined, selectedBucket);
      setItems(res.items);
      setNotice('노트를 생성했습니다.');
    } catch (err) {
      setError(userMessage(err, '노트 생성에 실패했습니다.'));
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
    <Stack direction="horizontal" gap={0} style={{ padding: '0', minHeight: 'calc(100vh - 80px)', alignItems: 'flex-start' }}>
      <Stack gap={3} style={{ width: '280px', flex: '0 0 280px', background: '#ffffff', borderRight: '1px solid #d1d5db', padding: '16px', minHeight: 'calc(100vh - 80px)' }}>
        <TextInput controlClassName="ks-search-control" label="노트 검색" isLabelHidden value={query} onChange={setQuery} placeholder="노트 검색…" controlStyle={{ height: '32px', background: '#f3f4f6', borderRadius: '6px', fontSize: '12px', border: 'none', paddingLeft: '14px' }} />
        {items.length === 0 ? (
          <Stack gap={0}>
            {/* 지시 317 (다): 실제 노트 목록이 없을 때(빈 상태)만 목업 SCREEN-04 의
                예시 행 4개를 목 자료로 그린다 (규칙 6 — 실제 목록 옆 미혼합, 지시 294 의
                화면 27 과 같은 꼴). 행은 눌러도 아무 일도 하지 않는다. 지시 334 3:
                목업에 없는 «이 버킷에 노트가 없습니다.» 글은 그리지 않는다. 지시 334 5:
                행 간격은 첫 행 아래 4px, 그 뒤는 간격 0 (목업 간격). */}
            {SCREEN04_MOCK_NOTE_ROWS.map((row, idx) => (
              <button
                key={row.title}
                type="button"
                data-mock="true"
                style={{ width: 'calc(100% + 16px)', margin: '0 -8px', height: `${row.height}px`, background: row.selected ? '#eff6ff' : 'transparent', border: 'none', borderRadius: '6px', padding: '12px 16px', textAlign: 'left', cursor: 'pointer', marginBottom: idx === 0 ? '4px' : 0 }}
              >
                <Stack gap={1}>
                  <Text data-mock="true" style={{ color: row.selected ? '#111827' : '#374151', fontSize: '13px', fontWeight: row.selected ? 600 : 400 }}>{row.title}</Text>
                  <Text data-mock="true" style={{ color: row.selected ? '#6b7280' : '#9ca3af', fontSize: '11px' }}>{row.meta}</Text>
                </Stack>
              </button>
            ))}
          </Stack>
        ) : (
          <Stack gap={0}>
            {items.map((item, idx) => (
              <Button key={item.id} label={item.title} aria-current={selected?.id === item.id ? 'true' : 'false'} isDisabled={selected?.id === item.id} style={{ width: 'calc(100% + 16px)', margin: '0 -8px', height: '56px', background: selected?.id === item.id ? '#eff6ff' : '#ffffff', borderRadius: '6px', padding: '12px 16px', textAlign: 'left', marginBottom: idx === 0 ? '4px' : 0 }} clickAction={() => openNote(item.id)}>
                <Stack gap={1}>
                  <Text style={{ color: selected?.id === item.id ? '#111827' : '#374151', fontSize: '13px', fontWeight: selected?.id === item.id ? 600 : 400 }}>{item.title}</Text>
                  <Stack direction="horizontal" gap={1}>{item.updatedAt && (<Text style={{ color: selected?.id === item.id ? '#6b7280' : '#9ca3af', fontSize: '11px' }}>{formatDateTime(item.updatedAt)}</Text>)}<Text style={{ color: selected?.id === item.id ? '#6b7280' : '#9ca3af', fontSize: '11px' }}>· {item.sizeBytes}B</Text></Stack>
                </Stack>
              </Button>
            ))}
          </Stack>
        )}
        <Button label="+ 새 노트" data-testid="notes-new-link" style={{ background: 'transparent', border: 'none', color: '#2563eb', fontSize: '12px', padding: '0', height: 'auto', alignSelf: 'flex-start', marginLeft: '8px', marginTop: '12px' }} clickAction={() => setShowNewForm((v) => !v)} />
        {bucketList.length > 0 && (<div style={{ marginTop: '24px' }}><BucketSelector items={bucketList} selected={selectedBucket} onChange={setSelectedBucket} /></div>)}
        {showNewForm && (
          <Stack gap={2}>
            <TextInput label="노트 제목" value={newTitle} onChange={setNewTitle} placeholder="예: 아키텍처 결정록" />
            <Button label="생성" isDisabled={newTitle.trim().length === 0 || !selectedBucket} clickAction={handleCreate} />
          </Stack>
        )}
      </Stack>
      <Stack style={{ flex: '1 1 auto', minWidth: 0, background: '#ffffff', minHeight: 'calc(100vh - 80px)' }}>
        {selected ? (
          <Stack gap={3}>
            <Stack direction="horizontal" gap={2} style={{ height: '44px', background: '#f9fafb', borderBottom: '1px solid #d1d5db', padding: '0 24px', alignItems: 'center' }}>
              <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 600 }}>{selected.title}</Text>
              {/* 지시 334 8: 목업 머리 띠에는 저장 상태 배지가 없다 (:69). */}
              <Stack direction="horizontal" gap={2} style={{ marginLeft: 'auto' }}>
                <Button label={saving ? '저장 중…' : '저장'} isDisabled={!dirty || saving} style={{ width: '72px', height: '26px', background: '#2563eb', color: '#ffffff', fontSize: '12px', borderRadius: '6px' }} clickAction={handleSave} />
                <Button label={reindexing ? '재색인 중…' : '재색인'} isDisabled={reindexing} style={{ width: '84px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', color: '#374151', fontSize: '12px', borderRadius: '6px' }} clickAction={handleReindex} />
              </Stack>
            </Stack>
            <Stack gap={3} style={{ padding: '24px' }}>
              {error && (<Text color="accent" role="alert">{error}</Text>)}
              {notice && (<Text color="primary" role="status">{notice}</Text>)}
              {reindexWatch && reindexWatch.phase === 'polling' && (<Text color="secondary" role="status">재색인 중…</Text>)}
              {reindexWatch && reindexWatch.phase === 'ready' && (<Stack gap={1}><Text color="primary" role="status">추출 결과가 준비됐습니다. 인제스트 화면에서 검토하고 커밋하면 그래프에 반영됩니다.</Text><Link href="/ingest">인제스트 화면으로</Link></Stack>)}
              {reindexWatch && reindexWatch.phase === 'failed' && (<Text color="accent" role="alert">재색인에 실패했습니다.{reindexWatch.detail ? ` (${reindexWatch.detail})` : ''}</Text>)}
              {reindexWatch && reindexWatch.phase === 'timeout' && (<Stack gap={1}><Text color="secondary" role="status">아직 처리 중입니다. 인제스트 화면에서 확인하세요.</Text><Link href="/ingest">인제스트 화면으로</Link></Stack>)}
              <TextArea label="본문 (마크다운)" isLabelHidden value={body} onChange={(v) => { setBody(v); setDirty(true); }} controlStyle={{ width: '100%', minHeight: '420px', fontSize: '13px' }} />
              <Text style={{ width: '420px', height: '28px', background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '4px', fontSize: '11px', color: '#6b7280', padding: '0 12px', lineHeight: '28px' }}>마크다운이 원본 · 그래프는 파생물 (P1)</Text>
              {/* 지시 334 8: 목업에는 «재색인은 인제스트 잡을 생성합니다.» 글이 없다 (:66-83). 재색인 안내는 재색인 결과 폴링 안내로만 남긴다. */}
            </Stack>
          </Stack>
        ) : items.length === 0 ? (
          /* 지시 334 1: 노트 0건(왼쪽 목 행을 그리는 바로 그 조건)일 때 오른쪽
             편집 영역도 목업 SCREEN-04 (:66-83) 대로 목 자료로 그린다 — 머리
             띠 파일 이름 + 무동작 «저장»·«재색인» 단추, 본문 줄, «관련» 줄,
             아래 상자. 실제 노트를 고르면 위 실제 편집 영역이 그려진다. */
          <Stack gap={0} style={{ background: '#ffffff', minHeight: 'calc(100vh - 80px)' }}>
            <Stack direction="horizontal" gap={2} style={{ height: '44px', background: '#f9fafb', borderBottom: '1px solid #d1d5db', padding: '0 24px', alignItems: 'center', flex: '0 0 auto' }}>
              <Text data-mock="true" style={{ color: '#111827', fontSize: '14px', fontWeight: 600 }}>{SCREEN04_MOCK_EDITOR.fileName}</Text>
              <Stack direction="horizontal" gap={2} style={{ marginLeft: 'auto' }}>
                {/* 목업 단추 — 눌러도 아무 일도 하지 않는다 (지시 334). */}
                <button type="button" data-mock="true" style={{ width: '72px', height: '26px', background: '#2563eb', color: '#ffffff', fontSize: '12px', borderRadius: '6px', border: 'none', cursor: 'default' }}>저장</button>
                <button type="button" data-mock="true" style={{ width: '84px', height: '26px', background: '#ffffff', border: '1px solid #d1d5db', color: '#374151', fontSize: '12px', borderRadius: '6px', cursor: 'default' }}>재색인</button>
              </Stack>
            </Stack>
            <Stack gap={0} style={{ padding: '20px 24px 24px' }}>
              {/* 지시 334: 빈 상태에서도 오류·알림 문구는 그대로 보인다. */}
              {error && (<Text color="accent" role="alert">{error}</Text>)}
              {notice && (<Text color="primary" role="status">{notice}</Text>)}
              {SCREEN04_MOCK_EDITOR.bodyLines.map((line) => (
                <Text key={line.text} data-mock="true" style={{ color: line.color, fontSize: `${line.size}px`, fontWeight: line.weight, lineHeight: '20px', height: '20px', marginBottom: `${line.lineHeight - 20}px` }}>{line.text}</Text>
              ))}
              {SCREEN04_MOCK_EDITOR.relatedLines.map((line) => (
                <Text key={line.label} data-mock="true" style={{ fontSize: '13px', lineHeight: '20px', height: '20px', marginBottom: `${line.lineHeight - 20}px` }}>
                  <span style={{ color: '#374151' }}>{line.label}</span>
                  <span style={{ color: '#2563eb' }}>{line.link}</span>
                </Text>
              ))}
              <Text data-mock="true" style={{ width: '420px', height: '28px', background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '4px', fontSize: '11px', color: '#6b7280', padding: '0 12px', lineHeight: '26px', marginTop: '16px' }}>{SCREEN04_MOCK_EDITOR.noteBox}</Text>
            </Stack>
          </Stack>
        ) : (
          <Stack gap={2} style={{ padding: '24px' }}>{error && (<Text color="accent" role="alert">{error}</Text>)}<Text color="primary" role="status">{notice}</Text><Text style={{ color: '#9ca3af', fontSize: '13px', textAlign: 'center' }}>왼쪽에서 노트를 고르거나 새 노트를 만드세요.</Text></Stack>
        )}
      </Stack>
    </Stack>
  );
}
