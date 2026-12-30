/**
 * 서버 응답 정규화 단위 테스트 (지시 52).
 *
 * 확인: 빈 객체 / null / 형이 다른 값이 들어와도 화면이 쓸 모양으로 나온다.
 * 특히 '응답 객체 자체가 없을 때'는 0 을 채우지 않고 null 이:return 한다 —
 * 없는 통계를 0 으로 보이면 지어낸 값이 된다.
 */

import { describe, expect, it } from 'vitest';

import {
  asArray,
  asBool,
  asNumber,
  asObject,
  asStringArray,
  asText,
  normalizeBucketStats,
  normalizeIngestJobList,
  normalizeIngestPreview,
  normalizeMigrationStatus,
  normalizeNotificationList,
  normalizeNotificationRebuild,
  normalizeReport,
  normalizeReviewStats,
  normalizeSettings,
  normalizeStoreItem,
  normalizeStoreList,
  normalizeWorkspaceStats,
} from '../lib/normalize';

describe('기본 변환 (지시 52)', () => {
  it('asObject — 객체가 아니면 빈 객체', () => {
    expect(asObject({ a: 1 })).toEqual({ a: 1 });
    expect(asObject(null)).toEqual({});
    expect(asObject(undefined)).toEqual({});
    expect(asObject('문자열')).toEqual({});
    expect(asObject([1, 2])).toEqual({});
    expect(asObject(0)).toEqual({});
  });

  it('asNumber — 숫자가 아니면 0, 유한수만 통과', () => {
    expect(asNumber(7)).toBe(7);
    expect(asNumber(0)).toBe(0);
    expect(asNumber(-3)).toBe(-3);
    expect(asNumber('7')).toBe(0);
    expect(asNumber(null)).toBe(0);
    expect(asNumber(undefined)).toBe(0);
    expect(asNumber(NaN)).toBe(0);
    expect(asNumber(Infinity)).toBe(0);
  });

  it('asText — 문자열이 아니면 빈 문자열 (text.ts 재사용)', () => {
    expect(asText('가')).toBe('가');
    expect(asText('')).toBe('');
    expect(asText(null)).toBe('');
    expect(asText(123)).toBe('');
    expect(asText({})).toBe('');
  });

  it('asArray — 배열이 아니면 빈 배열', () => {
    expect(asArray<number>([1])).toHaveLength(1);
    expect(asArray([])).toHaveLength(0);
    expect(asArray(null)).toHaveLength(0);
    expect(asArray({ a: 1 })).toHaveLength(0);
  });

  it('asBool — 불리언이 아니면 false', () => {
    expect(asBool(true)).toBe(true);
    expect(asBool(false)).toBe(false);
    expect(asBool('true')).toBe(false);
    expect(asBool(1)).toBe(false);
    expect(asBool(null)).toBe(false);
  });

  it('asStringArray — 문자열 아닌 항목은 버린다', () => {
    expect(asStringArray(['가', '나'])).toEqual(['가', '나']);
    expect(asStringArray(['가', 1, null, '나'])).toEqual(['가', '나']);
    expect(asStringArray(null)).toEqual([]);
    expect(asStringArray('가')).toEqual([]);
  });
});

describe('워크스페이스 통계 정규화', () => {
  it('정상이면 그대로', () => {
    const raw = {
      buckets: { total: 3, active: 2 },
      stores: { total: 4, running: 1, available: 3 },
      graph: { nodeCount: 120, edgeCount: 340 },
    };
    expect(normalizeWorkspaceStats(raw)).toEqual({
      buckets: { total: 3, active: 2 },
      stores: { total: 4, running: 1, available: 3 },
      graph: { nodeCount: 120, edgeCount: 340 },
    });
  });

  it('응답 객체가 없거나 완전히 비어 있으면 null — 0 을 지어내지 않는다', () => {
    expect(normalizeWorkspaceStats(null)).toBeNull();
    expect(normalizeWorkspaceStats(undefined)).toBeNull();
    expect(normalizeWorkspaceStats({})).toBeNull();
    expect(normalizeWorkspaceStats('오답')).toBeNull();
    expect(normalizeWorkspaceStats([])).toBeNull();
  });

  it('객체는 있는데 칸이 빠지면 그 칸만 0', () => {
    // 칸 누락은 값 부재가 아니다 — 0 으로 본다.
    expect(normalizeWorkspaceStats({ buckets: {} })).toEqual({
      buckets: { total: 0, active: 0 },
      stores: { total: 0, running: 0, available: 0 },
      graph: { nodeCount: 0, edgeCount: 0 },
    });
    expect(
      normalizeWorkspaceStats({ buckets: { total: 5 }, stores: null, graph: 'x' }),
    ).toEqual({
      buckets: { total: 5, active: 0 },
      stores: { total: 0, running: 0, available: 0 },
      graph: { nodeCount: 0, edgeCount: 0 },
    });
  });

  it('칸에 형이 다른 값이 들어와도 숫자 칸은 0', () => {
    const res = normalizeWorkspaceStats({
      buckets: { total: '다섯', active: null },
    });
    expect(res?.buckets).toEqual({ total: 0, active: 0 });
  });
});

describe('버킷 통계·리포트·설정 정규화', () => {
  it('버킷 통계 — 응답이 없으면 null', () => {
    expect(normalizeBucketStats(null)).toBeNull();
    expect(normalizeBucketStats({})).toBeNull();
  });

  it('버킷 통계 — 중첩 칸이 빠져도 안전', () => {
    const res = normalizeBucketStats({ bucketId: 'b1', name: '버킷' });
    expect(res?.ingest).toEqual({ jobCount: 0, queuedCount: 0, runningCount: 0 });
    expect(res?.review).toEqual({ pendingCount: 0 });
    expect(res?.graph).toEqual({ available: false, nodeCount: 0, relCount: 0 });
    expect(res?.meta).toEqual({ note: '' });
    expect(res?.name).toBe('버킷');
  });

  it('리포트 — 응답이 없으면 null, 배열 칸이 빠지면 빈 배열', () => {
    expect(normalizeReport(null)).toBeNull();
    const res = normalizeReport({});
    expect(res?.keyConcepts).toEqual([]);
    // 지시 277 — 통계 카드용 칸 셋(edgeTotal·communityCount·orphanCount)이 비어 있으면 null.
    expect(res?.meta).toEqual({
      bucketCount: 0,
      wikiCount: 0,
      nodeTotal: null,
      edgeTotal: null,
      communityCount: null,
      orphanCount: null,
      note: '',
    });
    expect(normalizeReport({ meta: { nodeTotal: 12 } })?.meta.nodeTotal).toBe(12);
    // 지시 277 — 숫자일 때 그대로 넘긴다.
    const counts = normalizeReport({
      meta: { edgeTotal: 3, communityCount: 2, orphanCount: 1 },
    })?.meta;
    expect(counts?.edgeTotal).toBe(3);
    expect(counts?.communityCount).toBe(2);
    expect(counts?.orphanCount).toBe(1);
  });

  it('리포트 — 문자열 배열이 아니면 빈 배열', () => {
    const res = normalizeReport({ keyConcepts: '가', subsystems: [1, null] });
    expect(res?.keyConcepts).toEqual([]);
    expect(res?.subsystems).toEqual([]);
  });

  it('설정 — 응답이 없거나 완전히 비어 있으면 null', () => {
    expect(normalizeSettings(null)).toBeNull();
    expect(normalizeSettings({})).toBeNull();
    const res = normalizeSettings({ integrationMode: 'logical' });
    expect(res?.integrationMode).toBe('logical');
    expect(res?.llmBackend).toEqual({ provider: '', endpoint: '', model: '' });
    expect(res?.notifications).toEqual({ retentionDays: 0 });
    expect(res?.search).toEqual({ excludeAmbiguous: false });
    expect(res?.session).toEqual({ timeoutMinutes: 0 });
    expect(res?.onboarding).toEqual({ completed: false });
    expect(res?.['ingest.excludedPatterns']).toEqual([]);
  });

  it('검수 큐 통계 — 응답이 없거나 비어 있으면 null', () => {
    expect(normalizeReviewStats(null)).toBeNull();
    expect(normalizeReviewStats({})).toBeNull();
    expect(normalizeReviewStats({ pending: 4 })).toEqual({
      pending: 4,
      threshold: 0,
      overThreshold: false,
    });
  });
});

describe('목록 정규화', () => {
  it('스토어 항목 — 없는 칸은 빈 값, pid 는 없음과 0 을 구별', () => {
    expect(normalizeStoreItem({})).toEqual({
      bucketId: '',
      state: '',
      pid: null,
      startedAt: '',
      lastSeenAt: '',
      errorDetail: '',
    });
    expect(normalizeStoreItem({ bucketId: 'b1', pid: 0 }).pid).toBe(0);
    expect(normalizeStoreItem({ pid: '123' }).pid).toBeNull();
  });

  it('스토어 목록 — 응답이 없으면 빈 목록', () => {
    expect(normalizeStoreList(null)).toEqual({ items: [], count: 0 });
    expect(normalizeStoreList({})).toEqual({ items: [], count: 0 });
    expect(normalizeStoreList({ items: 'x', count: 3 })).toEqual({
      items: [],
      count: 3,
    });
  });

  it('스토어 목록 — 항목 칸이 빠져도 정규화된다', () => {
    const res = normalizeStoreList({ items: [{}], count: 1 });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.state).toBe('');
  });

  it('count 가 없으면 항목 수로 본다 (서버 값과 화면 세대의 불일치 방지)', () => {
    expect(normalizeStoreList({ items: [{}, {}] }).count).toBe(2);
    expect(normalizeStoreList({ items: [], count: 0 }).count).toBe(0);
  });

  it('인제스트 잡 목록 — 응답이 없으면 빈 목록', () => {
    expect(normalizeIngestJobList(null)).toEqual({ items: [], count: 0 });
    const res = normalizeIngestJobList({ items: [{ id: 'j1' }] });
    expect(res.items[0]).toEqual({
      id: 'j1',
      bucketId: '',
      kind: '',
      state: '',
      sourceRef: '',
      errorDetail: '',
      createdAt: '',
      startedAt: '',
      finishedAt: '',
    });
  });

  it('인제스트 미리보기 — 응답이 없어도 구조가 산다', () => {
    expect(normalizeIngestPreview(null)).toEqual({
      jobId: '',
      state: '',
      preview: { nodes: [], edges: [], skippedNodes: 0 },
      note: '',
    });
    expect(
      normalizeIngestPreview({ preview: { nodes: [{ g: 1 }] }, meta: { note: 'n' } }),
    ).toEqual({
      jobId: '',
      state: '',
      preview: { nodes: [{ g: 1 }], edges: [], skippedNodes: 0 },
      note: 'n',
    });
  });

  it('인제스트 미리보기 — 간선을 넘긴다 (지시 42 D-34, 지시 146)', () => {
    expect(
      normalizeIngestPreview({
        preview: {
          nodes: [{ gid: 'a:b:c' }],
          edges: [{ srcGid: 'a:b:c', dstGid: 'd:e:f', edgeType: 'REFERENCES' }],
        },
      }).preview.edges,
    ).toEqual([{ srcGid: 'a:b:c', dstGid: 'd:e:f', edgeType: 'REFERENCES' }]);
  });

  it('인제스트 미리보기 — 간선이 없으면 빈 배열', () => {
    expect(normalizeIngestPreview({ preview: { nodes: [] } }).preview.edges).toEqual([]);
    expect(normalizeIngestPreview(null).preview.edges).toEqual([]);
  });

  it('인제스트 미리보기 — 간선이 배열이 아니면 빈 배열 (지시 114 꼴)', () => {
    expect(normalizeIngestPreview({ preview: { edges: 'x' } }).preview.edges).toEqual([]);
    expect(normalizeIngestPreview({ preview: { edges: 7 } }).preview.edges).toEqual([]);
    expect(normalizeIngestPreview({ preview: { edges: null } }).preview.edges).toEqual([]);
    expect(normalizeIngestPreview({ preview: { edges: { a: 1 } } }).preview.edges).toEqual([]);
  });

  it('마이그레이션 상태 — 단계가 문자열이면 빈 목록', () => {
    expect(normalizeMigrationStatus(null)).toEqual({
      migrationId: '',
      direction: '',
      status: '',
      sourceBuckets: [],
      steps: [],
      requestedAt: '',
      targetBucket: '',
      snapshotId: '',
      errorDetail: '',
      finishedAt: '',
    });
    const res = normalizeMigrationStatus({ steps: [1, null], sourceBuckets: 'x' });
    expect(res.steps).toEqual([]);
    expect(res.sourceBuckets).toEqual([]);
  });

  it('알림 목록·재구축 — 응답이 없으면 빈 목록·0', () => {
    expect(normalizeNotificationList(null)).toEqual({ items: [], count: 0 });
    expect(normalizeNotificationList({ items: [{}] }).items[0]).toEqual({
      id: '',
      severity: '',
      title: '',
      body: '',
      targetScreen: '',
      read: false,
      createdAt: '',
      expiresAt: '',
    });
    expect(normalizeNotificationRebuild(null)).toEqual({
      scanned: 0,
      created: 0,
      skipped: 0,
    });
    expect(normalizeNotificationRebuild({ scanned: 3 })).toEqual({
      scanned: 3,
      created: 0,
      skipped: 0,
    });
  });
});