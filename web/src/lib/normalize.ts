/**
 * 서버 응답 정규화 (지시 52).
 *
 * 배경 — 서버는 필드를 생략할 수 있다(빈 값은 JSON 에서 칸이 사라진다).
 * 화면이 `응답.a.b` 처럼 중첩 칸을 바로 읽으면 칸 하나가 빠질 때
 * `TypeError: Cannot read properties of undefined` 로 화면 전체가 죽는다.
 * 이전에는 이 문제를 화면 한 곳씩 `asText` 로 막았다(지시 49 P2) — 근본 원인은
 * api.ts 가 응답을 형 단언(`as`)으로 그대로 돌려주는 데 있다.
 *
 * 이 모듈은 그 단언 자리에 둔다. 규칙:
 * - 객체가 아닌 값(빈 응답·null·문자열·배열)은 빈 객체로 본다.
 * - 숫자가 아닌 값은 0, 문자열이 아닌 값은 빈 문자열, 배열이 아닌 값은 빈 배열,
 *   불리언이 아닌 값은 false 로 본다.
 * - **응답 객체 자체가 없을 때는 0 을 채우지 않는다** — 통계처럼 숫자가 의미를
 *   갖는 자리에서 없는 값을 0 으로 보이면 '지어낸 값'이 된다. 그래서
 *   `normalize…OrNull` 은 객체가 없으면 `null` 을 돌려주고 화면이
 *   '불러오지 못했습니다' 를 찍게 한다. 객체가 있는데 일부 칸만 빠진 경우에만
 *   아래 기본값을 채운다(그건 칸 누락일 뿐 값 부재가 아니다).
 *
 * 새 의존성을 쓰지 않는다(zod 등 금지) — 손으로 쓴 작은 함수다.
 */

import { asText } from './text';

/** 값이 객체인지 본다 — 배열과 null 은 객체가 아니다. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 객체 또는 빈 객체 — 없는 응답을 `{}` 로 받는다. */
export function asObject(value: unknown): Record<string, unknown> {
  return isObject(value) ? value : {};
}

/** 숫자 또는 0 — 숫자가 아닌 값(문자열·null·결측)은 0. */
export function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** 문자열 또는 빈 문자열 — text.ts 의 asText 를 재사용한다. */
export { asText };

/** 배열 또는 빈 배열. */
export function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** 불리언 또는 false. */
export function asBool(value: unknown): boolean {
  return typeof value === 'boolean' ? value : false;
}

/**
 * 문자열 배열 또는 빈 배열 — 항목이 문자열이 아닌 것은 버린다
 * (`[1, null, '가']` → `['가']`). 화면이 map 으로 그리는 자리다.
 */
export function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

// ── 정규화 함수 ───────────────────────────────────────────────────────
// 아래 형은 api.ts 의 응답 인터페이스와 짝을 이룬다. 순서대로 정렬하지 말고
// 도메인별로 모은다.

/** 워크스페이스 통계 칸 하나 — 숫자만 갖는다. */
export interface Counters {
  [key: string]: number;
}

/** 중첩 객체의 숫자 칸만 골라 기본값 0으로 채운다. */
function numbersOf(source: unknown, keys: string[]): Counters {
  const obj = asObject(source);
  const out: Counters = {};
  for (const k of keys) out[k] = asNumber(obj[k]);
  return out;
}

/**
 * 워크스페이스 통계 (GET /workspace/stats).
 *
 * null 을 돌려주는 경우 — 응답이 객체가 아니거나, 응답이 완전히 빈 `{}`.
 * 이 둘은 '화면에 찍을 값이 하나도 없다'이므로 0 을 채우지 않고 화면이
 * '불러오지 못했습니다' 를 찍게 한다. 없는 통계를 0 이라고 보이면
 * 그 숫자는 지어낸 값이 된다.
 *
 * 0 으로 보는 경우 — 응답 객체에는 칸이 있는데 일부가 빠진 것
 * (`{buckets:{}}`, `{stores:{total:2}}` 등). 칸 누락은 값 부재가 아니라
 * 그 칸만 0 이다.
 */
export function normalizeWorkspaceStats(
  raw: unknown,
): {
  buckets: Counters;
  stores: Counters;
  graph: Counters;
  ingest?: { lastFinishedAt?: string };
} | null {
  if (!isObject(raw) || Object.keys(raw).length === 0) return null;
  const lastFinishedAt = asText(asObject(raw.ingest).lastFinishedAt);
  return {
    buckets: numbersOf(raw.buckets, ['total', 'active']),
    stores: numbersOf(raw.stores, ['total', 'running', 'available']),
    graph: numbersOf(raw.graph, ['nodeCount', 'edgeCount']),
    ...(lastFinishedAt ? { ingest: { lastFinishedAt } } : {}),
  };
}

/** 버킷 통계 (GET /buckets/{bucketId}/stats). 응답이 없거나 완전히 비어 있으면 null. */
export function normalizeBucketStats(raw: unknown): {
  bucketId: string;
  name: string;
  state: string;
  ingest: Counters;
  review: Counters;
  graph: { available: boolean; nodeCount: number; relCount: number };
  meta: { note: string };
} | null {
  if (!isObject(raw) || Object.keys(raw).length === 0) return null;
  const graph = asObject(raw.graph);
  return {
    bucketId: asText(raw.bucketId),
    name: asText(raw.name),
    state: asText(raw.state),
    ingest: numbersOf(raw.ingest, ['jobCount', 'queuedCount', 'runningCount']),
    review: numbersOf(raw.review, ['pendingCount']),
    graph: {
      available: asBool(graph.available),
      nodeCount: asNumber(graph.nodeCount),
      relCount: asNumber(graph.relCount),
    },
    meta: { note: asText(asObject(raw.meta).note) },
  };
}

/** 그래프 리포트 (GET /graph/report). 응답이 없으면 null. */
export function normalizeReport(raw: unknown): {
  keyConcepts: string[];
  subsystems: string[];
  surprisingLinks: string[];
  questions: string[];
  meta: { bucketCount: number; wikiCount: number; nodeTotal: number | null; edgeTotal: number | null; communityCount: number | null; orphanCount: number | null; note: string };
} | null {
  if (!isObject(raw)) return null;
  const meta = asObject(raw.meta);
  // 지시 277 — 통계 카드용 칸 셋은 숫자일 때 그대로 넘긴다 (아니면 null).
  const countOrNull = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  return {
    keyConcepts: asStringArray(raw.keyConcepts),
    subsystems: asStringArray(raw.subsystems),
    surprisingLinks: asStringArray(raw.surprisingLinks),
    questions: asStringArray(raw.questions),
    meta: {
      bucketCount: asNumber(meta.bucketCount),
      wikiCount: asNumber(meta.wikiCount),
      nodeTotal: countOrNull(meta.nodeTotal),
      edgeTotal: countOrNull(meta.edgeTotal),
      communityCount: countOrNull(meta.communityCount),
      orphanCount: countOrNull(meta.orphanCount),
      note: asText(meta.note),
    },
  };
}

/**
 * 설정 (GET /settings).
 * 응답이 객체가 아니거나 완전히 빈 `{}` 이면 null — 없는 설정을 0·빈 값으로
 * 보이면 보관 기간 0일 같은 지어낸 값이 된다. 칸 일부만 빠진 것은 빈 값으로 본다.
 */
export function normalizeSettings(raw: unknown): {
  integrationMode: string;
  llmBackend: { provider: string; endpoint: string; model: string };
  notifications: { retentionDays: number };
  search: { excludeAmbiguous: boolean };
  session: { timeoutMinutes: number };
  onboarding: { completed: boolean };
  'ingest.excludedPatterns': string[];
} | null {
  if (!isObject(raw) || Object.keys(raw).length === 0) return null;
  const llm = asObject(raw.llmBackend);
  const notif = asObject(raw.notifications);
  const search = asObject(raw.search);
  const session = asObject(raw.session);
  const onboarding = asObject(raw.onboarding);
  return {
    integrationMode: asText(raw.integrationMode),
    llmBackend: {
      provider: asText(llm.provider),
      endpoint: asText(llm.endpoint),
      model: asText(llm.model),
    },
    notifications: { retentionDays: asNumber(notif.retentionDays) },
    search: { excludeAmbiguous: asBool(search.excludeAmbiguous) },
    session: { timeoutMinutes: asNumber(session.timeoutMinutes) },
    onboarding: { completed: asBool(onboarding.completed) },
    'ingest.excludedPatterns': asStringArray(raw['ingest.excludedPatterns']),
  };
}

/** 목록 응답의 공통 모양 — `{items, count}`. 항목은 정규화 함수에 넘긴다. */
function listOf<T>(raw: unknown, pick: (item: unknown) => T): {
  items: T[];
  count: number;
} {
  const obj = asObject(raw);
  // 객체가 아닌 항목은 버린다 — 정렬·표대에서 못 쓰는 칸은 화면에 못 띄운다.
  const items = asArray<unknown>(obj.items).filter(isObject).map(pick);
  // count 는 서버 값을 쓰되, 없으면 항목 수로 본다 (서버가 세는 값과 화면이
  // 세는 값이 다르면 화면이 거짓말을 한다).
  return { items, count: asNumber(obj.count) || items.length };
}

/** 스토어 목록 한 항목 (GET /stores 항목). */
export function normalizeStoreItem(raw: unknown): {
  bucketId: string;
  state: string;
  pid: number | null;
  startedAt: string;
  lastSeenAt: string;
  errorDetail: string;
} {
  const obj = asObject(raw);
  return {
    bucketId: asText(obj.bucketId),
    state: asText(obj.state),
    // pid 는 '없음'과 0을 구별해야 한다 — 없는 값은 null 로 둔다.
    pid: typeof obj.pid === 'number' && Number.isFinite(obj.pid) ? obj.pid : null,
    startedAt: asText(obj.startedAt),
    lastSeenAt: asText(obj.lastSeenAt),
    errorDetail: asText(obj.errorDetail),
  };
}

/** 스토어 목록 (GET /stores). 응답이 없으면 빈 목록. */
export function normalizeStoreList(raw: unknown): {
  items: ReturnType<typeof normalizeStoreItem>[];
  count: number;
} {
  return listOf(raw, normalizeStoreItem);
}

/** 인제스트 잡 한 항목. */
export function normalizeIngestJob(raw: unknown): {
  id: string;
  bucketId: string;
  kind: string;
  state: string;
  sourceRef: string;
  errorDetail: string;
  createdAt: string;
  startedAt: string;
  finishedAt: string;
} {
  const obj = asObject(raw);
  return {
    id: asText(obj.id),
    bucketId: asText(obj.bucketId),
    kind: asText(obj.kind),
    state: asText(obj.state),
    sourceRef: asText(obj.sourceRef),
    errorDetail: asText(obj.errorDetail),
    createdAt: asText(obj.createdAt),
    startedAt: asText(obj.startedAt),
    finishedAt: asText(obj.finishedAt),
  };
}

/** 인제스트 잡 목록 (GET /buckets/{id}/ingest/status). */
export function normalizeIngestJobList(raw: unknown): {
  items: ReturnType<typeof normalizeIngestJob>[];
  count: number;
} {
  return listOf(raw, normalizeIngestJob);
}

/** 인제스트 미리보기 응답. 응답이 없으면 빈 구조. */
/** 인제스트 미리보기 노드 한 건 (화면 21).
 *
 *  칸 근거: 워커가 미리보기를 저장할 때 싣는 칸이 핸들러를 통해 그대로 나간다
 *  (노드 배열은 `[]map[string]any` 로 읽고 다시 내보낸다). 워커 생성 지점 두 곳의
 *  공통 칸 여섯 개를 필수로 두고, 잡 종류마다 하나씩 더 오는 칸을 선택으로 둔다:
 *  - 문서·노트 추출 `build_preview` — 여섯 칸 + `excerpt`
 *  - 저장소 ETL `build_repo_preview` — 여섯 칸 + `sourceId`
 *
 *  정규화는 이 배열의 개별 칸을 정규화하지 않고 그대로 통과시킨다(기존 동작).
 *  이 형은 그 통과 값의 모양이며 칸이 빠져도 화면이 이미 `String(…)` 로 막는다.
 */
export interface IngestPreviewNode {
  gid: string;
  label: string;
  type: string;
  confidenceTag: string;
  confidence: number;
  source: string;
  /** 문서·노트 추출 잡에서만 있다 (저장소 ETL 잡은 대신 sourceId). */
  excerpt?: string;
  /** 저장소 ETL 잡에서만 있다 (문서·노트 추출 잡은 대신 excerpt). */
  sourceId?: string;
}

/** 인제스트 미리보기 간선 한 건 (지시 42 D-34 — 저장소 ETL 잡에서만 온다).
 *
 *  칸 근거: 워커 `build_repo_preview` 가 싣는 여섯 칸. 문서·노트 추출 잡에는
 *  간선이 없으므로 배열이 빈다. 정규화는 배열만 확인하고 항목은 통과시킨다.
 */
export interface IngestPreviewEdge {
  srcGid: string;
  dstGid: string;
  edgeType: string;
  confidenceTag: string;
  confidence: number;
  source: string;
}

export function normalizeIngestPreview(raw: unknown): {
  jobId: string;
  state: string;
  preview: {
    nodes: IngestPreviewNode[];
    edges: IngestPreviewEdge[];
    skippedNodes: number;
  };
  note: string;
} {
  const obj = asObject(raw);
  const preview = asObject(obj.preview);
  return {
    jobId: asText(obj.jobId),
    state: asText(obj.state),
    preview: {
      nodes: asArray<IngestPreviewNode>(preview.nodes),
      // 지시 42 D-34: 저장소 ETL 미리보기는 간선도 싣는다 — 서버가 내보내므로
      // 여기서는 그대로 넘긴다. 없거나 배열이 아니면 빈 배열 (지시 114 꼴).
      edges: asArray<IngestPreviewEdge>(preview.edges),
      // 지시 113 D-99 4번 (a): 건너뛴 노드 수 — 없거나 숫자가 아니면 0 (지시 114 D-100 1번).
      skippedNodes: typeof preview.skippedNodes === 'number' ? preview.skippedNodes : 0,
    },
    note: asText(asObject(obj.meta).note),
  };
}

/** 마이그레이션 단계 한 항목. */
export function normalizeMigrationStep(raw: unknown): {
  id: string;
  name: string;
  state: string;
  detail: string;
} {
  const obj = asObject(raw);
  return {
    id: asText(obj.id),
    name: asText(obj.name),
    state: asText(obj.state),
    detail: asText(obj.detail),
  };
}

/** 마이그레이션 상태 (GET /migration/{id}). 응답이 없으면 빈 구조. */
export function normalizeMigrationStatus(raw: unknown): {
  migrationId: string;
  direction: string;
  status: string;
  sourceBuckets: string[];
  steps: ReturnType<typeof normalizeMigrationStep>[];
  requestedAt: string;
  targetBucket: string;
  snapshotId: string;
  errorDetail: string;
  finishedAt: string;
} {
  const obj = asObject(raw);
  return {
    migrationId: asText(obj.migrationId),
    direction: asText(obj.direction),
    status: asText(obj.status),
    sourceBuckets: asStringArray(obj.sourceBuckets),
    // 객체가 아닌 항목은 버린다 — 문자열 배열이 단계를 채울 수는 없다.
    steps: asArray<unknown>(obj.steps)
      .filter(isObject)
      .map(normalizeMigrationStep),
    requestedAt: asText(obj.requestedAt),
    targetBucket: asText(obj.targetBucket),
    snapshotId: asText(obj.snapshotId),
    errorDetail: asText(obj.errorDetail),
    finishedAt: asText(obj.finishedAt),
  };
}

/** 알림 한 항목. */
export function normalizeNotification(raw: unknown): {
  id: string;
  severity: string;
  title: string;
  body: string;
  targetScreen: string;
  read: boolean;
  createdAt: string;
  expiresAt: string;
} {
  const obj = asObject(raw);
  return {
    id: asText(obj.id),
    severity: asText(obj.severity),
    title: asText(obj.title),
    body: asText(obj.body),
    targetScreen: asText(obj.targetScreen),
    read: asBool(obj.read),
    createdAt: asText(obj.createdAt),
    expiresAt: asText(obj.expiresAt),
  };
}

/** 알림 목록 (GET /notifications). 응답이 없으면 빈 목록. */
export function normalizeNotificationList(raw: unknown): {
  items: ReturnType<typeof normalizeNotification>[];
  count: number;
} {
  return listOf(raw, normalizeNotification);
}

/** 알림 재구축 결과 (POST /notifications/rebuild). 응답이 없으면 모두 0. */
export function normalizeNotificationRebuild(raw: unknown): {
  scanned: number;
  created: number;
  skipped: number;
} {
  const obj = asObject(raw);
  return {
    scanned: asNumber(obj.scanned),
    created: asNumber(obj.created),
    skipped: asNumber(obj.skipped),
  };
}

/** 검수 큐 통계 (GET /review/queue/stats). 응답이 없으면 null. */
export function normalizeReviewStats(raw: unknown): {
  pending: number;
  threshold: number;
  overThreshold: boolean;
} | null {
  if (!isObject(raw) || Object.keys(raw).length === 0) return null;
  return {
    pending: asNumber(raw.pending),
    threshold: asNumber(raw.threshold),
    overThreshold: asBool(raw.overThreshold),
  };
}

/**
 * 버킷 목록 한 항목 (GET /buckets 항목).
 * 지시 52 — 칸이 빠지면 빈 값. 목록 행을 그리는 자리라 식별자도 빈 문자열이 될 수 있다.
 */
export function normalizeBucketItem(raw: unknown): {
  id: string;
  name: string;
  ingestMode: string;
  kind: string;
  sortOrder: number;
  integrationException: boolean;
  state: string;
  createdAt: string;
} {
  const obj = asObject(raw);
  return {
    id: asText(obj.id),
    name: asText(obj.name),
    ingestMode: asText(obj.ingestMode),
    kind: asText(obj.kind),
    sortOrder: asNumber(obj.sortOrder),
    integrationException: asBool(obj.integrationException),
    state: asText(obj.state),
    createdAt: asText(obj.createdAt),
  };
}

/** 버킷 목록 (GET /buckets). 응답이 없으면 빈 목록. */
export function normalizeBucketList(raw: unknown): {
  items: ReturnType<typeof normalizeBucketItem>[];
  count: number;
} {
  return listOf(raw, normalizeBucketItem);
}