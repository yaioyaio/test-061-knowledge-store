/**
 * API 클라이언트 — 백엔드 /api/v1 호출 캡슐화.
 * 규격: API 명세 v0.7 — 세션 쿠키 기반 인증 (credentials: 'include').
 * 에러: RFC 9457 Problem JSON을 ApiError로 변환.
 *
 * 지시 52 — 서버 응답은 형 단언(`as`)으로 그대로 내보내지 않는다.
 * 서버는 빈 값 칸을 생략하므로 화면이 중첩 칸을 바로 읽으면
 * `undefined` 접근으로 화면 전체가 죽는다. 그래서 도메인별 응답은
 * `normalize.ts` 의 정규화 함수를 거쳐 나간다(세부 규칙은 그 모듈 머리말).
 */

import {
  asObject,
  type IngestPreviewEdge,
  type IngestPreviewNode,
  normalizeBucketStats,
  normalizeBucketList,
  normalizeIngestJob,
  normalizeIngestJobList,
  normalizeIngestPreview,
  normalizeMigrationStatus,
  normalizeNotificationList,
  normalizeNotificationRebuild,
  normalizeReport,
  normalizeReviewStats,
  normalizeSettings,
  normalizeStoreList,
  normalizeWorkspaceStats,
} from './normalize';

/** 인제스트 미리보기 노드·간선 칸 형 — 정규화 모듈이 정의한다 (지시 52).
 *  화면은 이 파일에서 가져 쓴다. */
export type { IngestPreviewEdge, IngestPreviewNode } from './normalize';

const BASE = '/api/v1';

/** RFC 9457 Problem Details (API 명세 §2.4). */
export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  requirement?: string;
  traceId?: string;
  /** 서버가 실은 확장 필드 (확인 토큰 2단계의 confirmToken·preview 등). */
  confirmToken?: string;
  expiresIn?: number;
  /** 지시 51 D-40: 완전 삭제 1차의 만료 시각 (RFC3339). */
  expiresAt?: string;
  preview?: unknown;
  /** 지시 100 D-86: 서버가 보낸 Retry-After 초 (429 잠금 중). 헤더에서 읽는다.
   *  없거나 숫자가 아니면 undefined — 화면은 초 없이 문구만 보여 준다. */
  retryAfterSeconds?: number;
}

/** API 호출 실패 시 발생 — Problem 본문을 담는다. */
export class ApiError extends Error {
  constructor(public readonly problem: Problem) {
    super(problem.detail ?? problem.title);
  }
}

/** 지시 100 D-86: Retry-After 헤더를 초 정수로 읽는다.
 *  값이 없거나 숫자가 아니거나 1 미만이면 undefined 로 둔다 — 화면이
 *  '0초 후 다시 시도' 같은 말이 나오지 않게 하려는 목적이다. */
export function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const n = Number(header.trim());
  if (!Number.isFinite(n) || n < 1) return undefined;
  return Math.floor(n);
}

/** 세션 상태 (GET /auth/session 응답). */
export interface SessionStatus {
  authenticated: boolean;
  /**
   * 계정(app_user)이 하나도 없으면 true (지시 125 D-111).
   * 로그인 여부와 무관하게 항상 온다 — 웹이 계정 설정 화면으로 보내는 근거다.
   * 계정이 없으면 로그인 화면에는 갈 곳이 없고 이 값이 있어야 길이 열린다.
   */
  setupRequired: boolean;
  sessionId?: string;
  expiresAt?: string;
}

/** 검색 결과 항목 (GET /search 응답의 items[]). */
export interface SearchItem {
  gid: string;
  label: string;
  type: string;
  bucketId: string;
  bucketName: string;
  confidenceTag: string;
  confidence: number;
  score: number;
  /** 커뮤니티 식별자 (선택 — 서버가 `omitempty` 라 클러스터링 결과가 없으면 안 온다). */
  communityId?: string;
  source?: string;
  excerpt?: string;
}

/** 검색 응답 (GET /search). */
export interface SearchResponse {
  items: SearchItem[];
  nextCursor: string | null;
  hasMore: boolean;
  meta: {
    storesQueried: number;
    tookMs: number;
    excludedAmbiguous: number;
    /** 진행 중 마이그레이션이 있으면 true (지시 32 D-26, 화면 25 배너). */
    transitioning: boolean;
    /** 진행 중 마이그레이션의 id — 여럿이면 가장 먼저 만든 것, 없으면 null
     *  (지시 284 — 화면 25 전환 띠가 진행 화면으로 이어 주기 위한 값). */
    transitionMigrationId?: string | null;
  };
}

/** 지시 63 D-49: 호스트 가드 거부(403 host-not-allowed)의 사용자 안내 문구.
 *  지시 65 D-51: userMessage 가 재사용한다 — 문구를 두 곳에 쓰지 않는다. */
export const HOST_NOT_ALLOWED_MESSAGE =
  '이 주소로는 서버에 요청할 수 없습니다. 서버 환경변수 ALLOWED_HOSTS에 지금 접속한 주소의 호스트 이름을 추가한 뒤 서버를 다시 시작하세요.';

/** 문제 코드가 host-not-allowed면 안내 문구를 실은 복사본을 돌려준다. */
function withHostNotAllowedDetail(problem: Problem): Problem {
  if (
    problem.status === 403 &&
    problem.type.endsWith('/host-not-allowed')
  ) {
    return { ...problem, detail: HOST_NOT_ALLOWED_MESSAGE };
  }
  return problem;
}

/** 공통 fetch — Problem 에러 변환 포함. */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...init?.headers },
    ...init,
  });

  if (!res.ok) {
    let problem: Problem;
    try {
      problem = await res.json();
    } catch {
      problem = {
        type: 'about:blank',
        title: '요청 실패',
        status: res.status,
      };
    }
    throw new ApiError(
      withHostNotAllowedDetail(withRetryAfter(problem, res))
    );
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/** 지시 100 D-86: 429 응답의 Retry-After 헤더를 problem 에 싣는다.
 *  헤더가 없거나 숫자가 아니면 건드리지 않는다 — 화면은 초 없이 문구만 본다. */
function withRetryAfter(problem: Problem, res: Response): Problem {
  const seconds = parseRetryAfter(res.headers.get('Retry-After'));
  return seconds === undefined ? problem : { ...problem, retryAfterSeconds: seconds };
}

/** 쉼표 구분 목록 파라미터 조각 — 값이 하나도 없으면 빈 조각.
 *
 *  꼴 근거: 서버는 쉼표로 나눈다. 그래프 탐색 처리기는 `strings.Split(b, ",")`
 *  로 버킷 파라미터를 자르고(`server/internal/graphhandler/graphhandler.go` 의
 *  탐색 핸들러), 조건이 복잡한 검색(POST /search)도 `strings.Join(..., ",")` 로
 *  쿼리를 만들어 GET 을 재사용한다. 검색과 그래프 탐색이 같은 도우미를 쓴다.
 */
function listParam(name: string, values?: string[]): string {
  if (!values || values.length === 0) return '';
  return `&${name}=${values.join(',')}`;
}

// ── 인증 (API 명세 §5) ──────────────────────────────────────────────

export const auth = {
  /** 현재 세션 상태. 미인증도 200 — 에러 아님. */
  session: () => request<SessionStatus>('/auth/session'),

  /** 로그인. 성공 시 쿠키 설정. */
  login: (password: string) =>
    request<{ sessionId: string; expiresAt: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  /** 로그아웃. */
  logout: () =>
    request<void>('/auth/logout', { method: 'POST' }),

  /** 최초 계정 생성. 이미 있으면 409. */
  setup: (password: string, displayName: string) =>
    request<{ displayName: string }>('/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ password, displayName }),
    }),

  /** 비밀번호 변경 (R-AUTH-6). 성공 시 세션 만료 — 재로그인 필요. */
  changePassword: (currentPassword: string, newPassword: string) =>
    request<void>('/auth/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
};

// ── 워크스페이스 (API 명세 §4.1) ──────────────────────────────────────

/**
 * 워크스페이스 통계 (GET /workspace/stats 응답).
 * 지시 52 — 정규화본으로 받는다. 칸이 빠지면 그 칸은 0,
 * 응답 객체 자체가 없으면 `null` 이라 화면이 '불러오지 못했습니다' 를 찍는다.
 */
export interface WorkspaceStats {
  buckets: { total: number; active: number };
  stores: { total: number; running: number; available: number };
  graph: { nodeCount: number; edgeCount: number };
  /** 마지막 인제스트 시각 — 끝난 인제스트가 없으면 칸 자체가 없다 (선택). */
  ingest?: { lastFinishedAt?: string };
}

/** 워크스페이스 (GET /workspace 응답 — 지시 39 H8). */
export interface WorkspaceInfo {
  id: string;
  name: string;
  /** 통합 모드 — 변경은 전용 엔드포인트(R-INT-1/2)만 쓴다. */
  integrationMode: string;
}

export const workspace = {
  /** 워크스페이스 통계 — 정규화본을 돌려준다. 응답 자체가 없으면 null. */
  stats: () =>
    request<unknown>('/workspace/stats').then((raw) =>
      normalizeWorkspaceStats(raw) as WorkspaceStats,
    ),

  /** 워크스페이스 조회 (현재 1개 — API 명세 §4.1). 지시 39 H8. */
  get: () => request<WorkspaceInfo>('/workspace'),

  /** 워크스페이스 설정 변경 — 이름만 받는다 (서버가 이름 외 필드를 무시). 지시 39 H8. */
  update: (name: string) =>
    request<WorkspaceInfo>('/workspace', {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
};

// ── 검색 (API 명세 §4.3) ────────────────────────────────────────────

/** 통합 검색 필터 (명세 §4.3 쿼리 파라미터) — 전부 선택이다.
 *  안 주면 예전과 같은 주소가 나온다 (지시 146). */
export interface SearchFilters {
  /** 버킷 필터 — 쉼표 구분 한 조각으로 실린다. */
  buckets?: string[];
  /** 신뢰도 — 서버 기본값은 AMBIGUOUS 제외 (지시 18-5, R-SEA-4). 안 주면 싣지 않는다. */
  confidence?: string;
  /** 노드 유형 — 쉼표 구분 한 조각으로 실린다. */
  types?: string[];
}

export const search = {
  /** 통합 검색 (파사드 fan-out). 필터는 뒤에 선택 객체로 받는다 — 기존
   *  호출(`query(q, limit)`)은 인자를 더 안 넣으므로 글자까지 같은 주소다. */
  query: (q: string, limit = 50, filters?: SearchFilters) =>
    request<SearchResponse>(
      `/search?q=${encodeURIComponent(q)}&limit=${limit}${
        filters?.confidence ? `&confidence=${encodeURIComponent(filters.confidence)}` : ''
      }${listParam('buckets', filters?.buckets)}${listParam('types', filters?.types)}`,
    ),

  /** 자동완성 제안 (GET /search/suggest — 화면 23 대상 노드 검색). */
  suggest: (q: string) =>
    request<{ suggestions: string[] }>(`/search/suggest?q=${encodeURIComponent(q)}`),
};

// ── 알림 (API 명세 §4.9) ────────────────────────────────────────────

/** 알림 항목 (GET /notifications 응답의 items[] — 명세 §4.9). */
export interface NotificationItem {
  id: string;
  severity: string;
  title: string;
  body?: string;
  targetScreen?: string;
  targetParams?: Record<string, unknown>;
  read: boolean;
  createdAt: string;
  expiresAt?: string;
}

/** 쪽 나누기 결과 두 칸 — 여섯 목록 연산이 같이 낸다 (명세 2.3절). */
export interface PagingFields {
  /** 다음 쪽 커서 — 더 없으면 null. 클라이언트가 해석하지 않는 불투명 문자열. */
  nextCursor: string | null;
  /** 다음 쪽이 남아 있는지. */
  hasMore: boolean;
}

/**
 * 목록을 끝까지 받아 한 배열로 합친다 (지시 96 D-82 (아)).
 *
 * 서버는 한 쪽 최대 200건이고 기본이 50이다. 화면은 예전처럼 전부 받는 동작을
 * 유지해야 하므로 hasMore을 따라 다음 쪽을 부른다 — 화면 구조는 바꾸지 않는다.
 *
 * fetchPage는 쿼리에 limit·cursor를 붙여 한 쪽을 부르고, PagingFields를 돌려준다.
 */
/** 쪽 수 상한 — 안전장치이다. 한 쪽 200건이면 20만 건이라 실제 목록보다 크게 높다. */
export const maxPages = 1000;

/**
 * 쪽 나누기 응답이 잘못됐을 때 던진다 (지시 97 D-83 (다)①).
 *
 * 반쯤 받은 목록을 성공처럼 돌려주지 않는다 — 서버가 잘렸는데 화면이 그것을
 * 전체인 것처럼 보여 주면 빠진 줄 모른다. 화면은 기존의 오류 표시 경로를 탄다.
 */
export class PagingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PagingError';
  }
}

export async function fetchAllPages<T>(
  fetchPage: (params: { limit: number; cursor?: string }) =>
    Promise<{ items: T[]; count: number } & PagingFields>,
): Promise<{ items: T[]; count: number } & PagingFields> {
  const out: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const next = await fetchPage({ limit: 200, ...(cursor ? { cursor } : {}) });
    out.push(...next.items);
    if (!next.hasMore) {
      // 화면이 쓰던 형태를 그대로 돌려준다 (화면 구조 불변).
      return { ...next, items: out, count: out.length };
    }
    // 더 있다고 하면서 커서가 없으면 이어받을 길이 없다. 여기서 멈추면 목록이
    // 잘린 채로 성공처럼 나가므로 던진다.
    if (next.nextCursor === null || next.nextCursor === undefined) {
      throw new PagingError('목록 응답에 커서가 없습니다 — 서버 쪽 나누기를 확인한다');
    }
    // 같은 커서가 되돌아오면 같은 쪽을 무한히 받는다. 이미 본 행이 중복됐다는
    // 뜻이므로 받은 만큼을 돌려주지 않고 던진다.
    if (next.nextCursor === cursor) {
      throw new PagingError('목록 응답의 커서가 반복됩니다 — 서버 쪽 나누기를 확인한다');
    }
    cursor = next.nextCursor;
  }
  // 상한에 닿았는데도 끝내지 못한 응답이다 — 반쪽 목록을 성공처럼 내보내지 않는다.
  throw new PagingError('목록 쪽 수 상한에 닿았다 — 서버 쪽 나누기를 확인한다');
}

/** 버킷 목록 응답 (쪽 나누기 포함). */
export interface BucketListResponse extends PagingFields {
  items: BucketItem[];
  count: number;
}

/** 스토어 목록 응답 (쪽 나누기 포함). */
export interface StoreListResponse extends PagingFields {
  items: StoreItem[];
  count: number;
}

/** 태그 목록 응답 (쪽 나누기 포함). */
export interface TagListResponse extends PagingFields {
  items: TagItem[];
  count: number;
}

/** 아카이브 목록 응답 (쪽 나누기 포함). */
export interface ArchiveListResponse extends PagingFields {
  items: ArchiveItem[];
  count: number;
}

/** 스냅샷 목록 응답 (쪽 나누기 포함). */
export interface MigrationSnapshotListWithPaging extends PagingFields {
  items: MigrationSnapshot[];
  count: number;
}

/** 커뮤니티 목록 응답 (쪽 나누기 포함). */
export interface CommunityListResponse extends PagingFields {
  items: CommunityItem[];
  count: number;
  meta: { note: string };
}

/** 알림 목록 응답. */
export interface NotificationListResponse extends PagingFields {
  items: NotificationItem[];
  count: number;
}

/** 안 읽음 알림 수 (GET /notifications/unread-count — 내비 배지용).
 *  지시 146: 인라인 `{ count: number }` 에 이름을 붙인다 — 동작 변화는 없다. */
export interface UnreadCountResponse {
  count: number;
}

/** 알림 재구축 결과 (지시 39 H5). 서버는 세 개 수만 돌려준다. */
export interface NotificationRebuildResult {
  scanned: number;
  created: number;
  skipped: number;
}

export const notifications = {
  /** 알림 목록 — 지시 52 정규화본. 응답이 없으면 빈 목록. */
  list: (limit = 50) =>
    fetchAllPages<NotificationItem>(async ({ limit: n, cursor }) => {
      const qs = new URLSearchParams({ limit: String(n ?? limit) });
      if (cursor) qs.set('cursor', cursor);
      const raw = await request<unknown>(`/notifications?${qs}`);
      return normalizeNotificationList(raw) as NotificationListResponse;
    }),

  /** 미읽음 수 (내비 배지용). */
  unreadCount: () => request<UnreadCountResponse>('/notifications/unread-count'),

  /** 읽음 처리. */
  markRead: (id: string) =>
    request<void>(`/notifications/${id}/read`, { method: 'POST' }),

  /** 전체 읽음 — 표시된 알림 수를 돌려준다 (서버가 markedRead 를 싣는다). */
  markAllRead: () =>
    request<{ markedRead: number }>('/notifications/read-all', { method: 'POST' }),

  /**
   * 알림 재구축 (POST /notifications/rebuild — R-NTF-3, 지시 31 D-20).
   * 멱등 — 이미 있는 이벤트 키는 건너뛴다. 파생물이라 언제든 다시 만들 수 있다.
   */
  rebuild: () =>
    request<unknown>('/notifications/rebuild', {
      method: 'POST',
    }).then((raw) => normalizeNotificationRebuild(raw) as NotificationRebuildResult),

  /**
   * 보관 기간 경과분 정리 (DELETE /notifications/purge — R-NTF-4).
   * 서버는 `expires_at IS NOT NULL AND expires_at <= now()` 인 행만 지운다 —
   * 만료분이 아니라 전체 삭제가 아니다 (ntfstore.PurgeExpired 실측).
   */
  purge: () => request<{ purged: number }>('/notifications/purge', {
    method: 'DELETE',
  }),
};

// ── 그래프 탐색 (API 명세 §4.4) ─────────────────────────────────────

/** 그래프 탐색 노드 (GET /graph/explore 응답의 nodes[]). */
export interface GraphNode {
  gid: string;
  label: string;
  type: string;
  bucketId: string;
  bucketName: string;
  confidenceTag: string;
  confidence: number;
  /** 커뮤니티 식별자 (선택 — Louvain 클러스터링 결과, 지시 13). 없으면 생략. */
  communityId?: string;
  /** 원본 참조 — 그래프 탐색(GET /graph/explore) 응답에만 실린다(지시 245). 없으면 빈 글자이거나 생략. */
  source?: string;
}

/** 그래프 탐색 간선 (GET /graph/explore 응답의 edges[] — 오픈API `ExploreEdge`).
 *  네 칸 모두 필수다. 지시 150. */
export interface GraphExploreEdge {
  gid: string;
  sourceGid: string;
  targetGid: string;
  type: string;
}

/** 그래프 탐색 응답. */
export interface GraphExploreResponse {
  nodes: GraphNode[];
  edges: GraphExploreEdge[];
  /** 다음 쪽 커서 — 더 없으면 null (명세 §2.3, 지시 245). */
  nextCursor: string | null;
  /** 다음 쪽이 있는지 — 쪽 마지막 행 기준으로 판정한다 (지시 245). */
  hasMore: boolean;
  /** 네 칸 모두 필수다 (오픈API `ExploreResult.meta` — 지시 150 으로 edgeCount, 지시 245 로 totalNodes 를 넣었다).
   *  `truncated`는 선택이다 (지시 283 — 조회 창에 닿아 잘렸을 수 있음). */
  meta: { storesQueried: number; nodeCount: number; edgeCount: number; totalNodes: number; truncated?: boolean };
}

/** 커뮤니티 항목 (GET /graph/communities 응답의 items[]). */
export interface CommunityItem {
  id: string;
  label: string;
  color: string;
  size: number;
}

/** 커뮤니티 목록 응답. */
export interface CommunitiesResponse {
  items: CommunityItem[];
  count: number;
  meta: { note: string };
}

/** 노드 상세 (GET /nodes/{gid} 응답 — 데이터 브라우저 화면 24). */
export interface NodeDetail {
  gid: string;
  label: string;
  type: string;
  bucketId: string;
  // 버킷 이름은 이 응답에 없다 (서버 graphhandler NodeResponse). 버킷 목록 조회로 얻는다.
  confidenceTag: string;
  confidence: number;
  source: string;
  excerpt: string;
  /** 노드 적재 시각 — 없는 옛 노드는 null (지시 217). */
  createdAt: string | null;
}

/** 링크·백링크·이웃 조회 항목 (서버 graphstore NodeResult — 간선 조회 시 EdgeType 포함). */
export interface NodeLinkItem {
  gid: string;
  label: string;
  type: string;
  bucketId?: string;
  confidenceTag?: string;
  confidence?: number;
  source?: string;
  excerpt?: string;
  /** 간선 조회 시 간선 타입 (예: REFERENCES). */
  edgeType?: string;
  /** 지시 37 D-27: 대상 버킷 아카이브·삭제로 대상을 못 찾으면 true (크로스 버킷 링크 조회 전용). */
  dangling?: boolean;
}

/** 링크·백링크·이웃 목록 응답 ({items, count}). */
export interface NodeListResponse {
  items: NodeLinkItem[];
  count: number;
}

/** 지시 37 D-27: 백링크 조회 메타 — 크로스 버킷 조회 범위 정보. */
export interface BacklinksMeta {
  /** 조회한 버킷 스토어 수. */
  storesQueried: number;
  /** 조회 실패한 스토어 수 (나머지는 정상 반환). */
  failedStores: number;
  note?: string;
}

/** 백링크 응답 — 크로스 버킷 조회 메타 포함. */
export interface BacklinksResponse extends NodeListResponse {
  meta?: BacklinksMeta;
}

/** 노드 원문 맥락 (GET /nodes/{gid}/context 응답 — 화면 22). 지시 44 D-37 원문 확장 컨텍스트. */
export interface NodeContextResponse {
  gid: string;
  source: string;
  excerpt: string;
  /** 발췌 앞 문맥 (최대 600룬). 원문을 텍스트로만 렌더링한다. */
  before: string;
  /** 발췌 뒤 문맥 (최대 600룬). 원문을 텍스트로만 렌더링한다. */
  after: string;
  /** 원본을 읽고 발췌 위치를 찾았는지. */
  contextAvailable: boolean;
  /** contextAvailable이 false일 때의 고정 문구 사유. 가능하면 true. */
  reason: string;
  /** 앞 문맥이 600룬에서 잘렸는지 (그쪽에 원문이 더 남음). */
  truncatedBefore: boolean;
  /** 뒤 문맥이 600룬에서 잘렸는지 (그쪽에 원문이 더 남음). */
  truncatedAfter: boolean;
}

/** 수동 링크 생성 응답 (POST /nodes/{gid}/links). */
export interface CreateLinkResponse {
  sourceGid: string;
  targetGid: string;
  linkType: string;
  recorded: string;
  note: string;
}

/** 코드 심볼 호출 체인 항목 (GET /code/symbols/{gid}/calls 응답의 callers·callees 요소). */
export interface SymbolCallItem {
  gid: string;
  label: string;
  type: string;
  bucketId?: string;
  confidenceTag?: string;
  confidence?: number;
  // 간선 해소 방식 메타(resolution)는 서버가 아직 보내지 않는다 — 화면 28 에서 비활성인 사유.
  // 값이 있다고 적어 두면 undefined 를 읽고 그릴 수 있어 두지 않는다 (지시 80 D-66).
}

/** 코드 심볼 호출 체인 응답 (화면 28). */
export interface SymbolCallsResponse {
  gid: string;
  /** 호출자 — 이 심볼을 부르는 대상. */
  callers: SymbolCallItem[];
  /** 피호출 — 이 심볼이 부르는 대상. */
  callees: SymbolCallItem[];
  count: number;
  meta: { note: string };
}

/** 코드 심볼 영향 범위 항목 (GET /code/symbols/{gid}/impact 응답의 impacted 요소). */
export interface SymbolImpactItem {
  gid: string;
  label: string;
  depth: number;
  viaCaller: boolean;
}

/** 코드 심볼 영향 범위 응답 (화면 28). */
export interface SymbolImpactResponse {
  gid: string;
  impacted: SymbolImpactItem[];
  count: number;
  depth: number;
  meta: { note: string };
}

export const graph = {
  /** 그래프 탐색 — 버킷 노드 전체. 버킷 조각은 검색과 같은 도우미를 쓴다.
   *  커서는 넷째 인자로 받는다 (지시 245) — 주면 &cursor= 를 붙인다.
   *  기존 호출(인자 세 개)은 그대로 동작한다. */
  explore: (buckets?: string[], limit = 200, confidence = 'all', cursor?: string) =>
    request<GraphExploreResponse>(
      `/graph/explore?limit=${limit}&confidence=${confidence}${listParam(
        'buckets',
        buckets,
      )}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    ),

  /** 커뮤니티 목록 (GET /graph/communities — R-VIS-2).
   *  쪽 나누기가 붙어 기본 50으로 잘리므로 끝까지 받아온다 (지시 97 (다)②).
   *  버킷 필터는 커서와 함께 쓸 수 있다. */
  communities: async (buckets?: string[]) => {
    // 메타(계산 방식 설명)를 살린다 — 쪽마다 오는 메타 중 마지막 것을 쓴다.
    // 도우미는 목록만 이어 붙이므로 이 칸은 여기서 다시 붙인다.
    let note = '';
    const all = await fetchAllPages<CommunityItem>(async ({ limit, cursor }) => {
      const q = new URLSearchParams({ limit: String(limit) });
      if (buckets && buckets.length > 0) q.set('buckets', buckets.join(','));
      if (cursor) q.set('cursor', cursor);
      const body = await request<CommunityListResponse>(`/graph/communities?${q.toString()}`);
      if (body.meta && body.meta.note) note = body.meta.note;
      return {
        items: body.items ?? [],
        count: body.count ?? (body.items ?? []).length,
        nextCursor: body.nextCursor ?? null,
        hasMore: body.hasMore ?? false,
      };
    });
    return { items: all.items, count: all.count, meta: { note } };
  },

  /** 노드 상세 조회 (데이터 브라우저 — 화면 24). */
  getNode: (gid: string) =>
    request<NodeDetail>(`/nodes/${encodeURIComponent(gid)}`),

  /** 나가는 링크 (GET /nodes/{gid}/links — 화면 17 연결 노드). */
  getLinks: (gid: string, limit = 50) =>
    request<NodeListResponse>(`/nodes/${encodeURIComponent(gid)}/links?limit=${limit}`),

  /** 역링크 (GET /nodes/{gid}/backlinks — 화면 27, 크로스 버킷 조회 메타 포함). */
  getBacklinks: (gid: string, limit = 50) =>
    request<BacklinksResponse>(`/nodes/${encodeURIComponent(gid)}/backlinks?limit=${limit}`),

  /** 원문 맥락 (GET /nodes/{gid}/context — 화면 22 검수 컨텍스트). */
  getContext: (gid: string) =>
    request<NodeContextResponse>(`/nodes/${encodeURIComponent(gid)}/context`),

  /** 인접 노드 (GET /graph/neighbors?gid= — 화면 17 연결 노드의 양방향). */
  getNeighbors: (gid: string, limit = 50) =>
    request<NodeListResponse>(`/graph/neighbors?gid=${encodeURIComponent(gid)}&limit=${limit}`),

  /** 수동 링크 생성 (POST /nodes/{gid}/links — 화면 23, Q5).
   *  자기 자신 링크는 422, 중복 링크는 409 (지시 35 서버 결함 수정).
   *  지시 36 A2: 노드 없으면 404, 그래프 반영 실패 시 502 + 파일 기록 유지. */
  createLink: (gid: string, body: { targetGid: string; linkType: string; note?: string }) =>
    request<CreateLinkResponse>(`/nodes/${encodeURIComponent(gid)}/links`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** 코드 심볼 호출 체인 (GET /code/symbols/{gid}/calls — 화면 28). */
  symbolCalls: (gid: string, limit = 50) =>
    request<SymbolCallsResponse>(
      `/code/symbols/${encodeURIComponent(gid)}/calls?limit=${limit}`,
    ),

  /** 코드 심볼 영향 범위 (GET /code/symbols/{gid}/impact — 화면 28). */
  symbolImpact: (gid: string, depth = 2) =>
    request<SymbolImpactResponse>(
      `/code/symbols/${encodeURIComponent(gid)}/impact?depth=${depth}`,
    ),
};


// ── 리포트 (API 명세 §4.4) ──────────────────────────────────────────

/** 그래프 리포트 데이터 (GET /graph/report 응답). */
export interface ReportResponse {
  keyConcepts: string[];
  subsystems: string[];
  surprisingLinks: string[];
  questions: string[];
  meta: { bucketCount: number; wikiCount: number; note: string; nodeTotal?: number; edgeTotal?: number; communityCount?: number; orphanCount?: number };
}

/** 그래프 리포트 데이터 (GET /graph/report 응답). 지시 52 정규화본. */
export interface ReportResponse {
  keyConcepts: string[];
  subsystems: string[];
  surprisingLinks: string[];
  questions: string[];
  meta: { bucketCount: number; wikiCount: number; note: string; nodeTotal?: number; edgeTotal?: number; communityCount?: number; orphanCount?: number };
}

export const report = {
  /** 그래프 리포트 데이터 (R-VIS-5) — 지시 52 정규화본. 응답이 없으면 null. */
  get: () =>
    request<unknown>('/graph/report').then((raw) => {
      const normalized = normalizeReport(raw);
      // 칸이 하나도 없는 `{}` 는 값이 없다고 본다 — 화면이 안내를 찍게 한다.
      if (
        !normalized ||
        (normalized.keyConcepts.length === 0 &&
          normalized.subsystems.length === 0 &&
          normalized.surprisingLinks.length === 0 &&
          normalized.questions.length === 0 &&
          Object.keys(asObject(raw)).length === 0)
      ) {
        return null;
      }
      return normalized as ReportResponse;
    }),
};

// ── 노트 (API 명세 §4.11) ───────────────────────────────────────────

/** 노트 목록 항목 (GET /notes 응답의 items[]). */
/** 노트 목록 응답 (명세 2.3절 — 쪽 나누기 두 칸 포함). */
export interface NoteListResponse extends PagingFields {
  items: NoteListItem[];
  count: number;
}

export interface NoteListItem {
  id: string;
  bucketId: string;
  title: string;
  path: string;
  sizeBytes: number;
  updatedAt: string;
}

/** 노트 본문 (GET /notes/{noteId} 응답). */
export interface NoteDetail {
  id: string;
  bucketId: string;
  title: string;
  path: string;
  sizeBytes: number;
  body: string;
  updatedAt: string;
}

/** 노트 생성 응답 (POST /notes — 서버 notehandler.Create의 다섯 키). 목록 항목(NoteListItem)과 다르다. */
export interface NoteCreateResponse {
  id: string;
  bucketId: string;
  title: string;
  path: string;
  sizeBytes: number;
}

export const notes = {
  /** 노트 목록 (버킷 필터·검색). */
  list: (q?: string, bucketId?: string) =>
    fetchAllPages<NoteListItem>(async ({ limit, cursor }) => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (q) qs.set('q', q);
      if (bucketId) qs.set('bucketId', bucketId);
      if (cursor) qs.set('cursor', cursor);
      return request<NoteListResponse>(`/notes?${qs}`);
    }),

  /** 노트 본문 조회. */
  get: (id: string) => request<NoteDetail>(`/notes/${encodeURIComponent(id)}`),

  /** 노트 저장 (마크다운 원본). */
  save: (id: string, body: string) =>
    request<{ id: string; saved: boolean }>(`/notes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ body }),
    }),

  /** 새 노트 생성. */
  create: (bucketId: string, title: string, body = '') =>
    request<NoteCreateResponse>('/notes', {
      method: 'POST',
      body: JSON.stringify({ bucketId, title, body }),
    }),

  /** 재색인 (인제스트 잡 생성 — 202). */
  reindex: (id: string) =>
    request<{ jobId: string; status: string }>(
      `/notes/${encodeURIComponent(id)}/reindex`,
      { method: 'POST' },
    ),
};

// ── 위키 (API 명세 §4.4) ────────────────────────────────────────────

/** 위키 페이지 목록 항목 (GET /wiki/pages 응답의 items[]). */
/** 위키 페이지 목록 응답 (명세 2.3절 — 쪽 나누기 두 칸 포함). */
export interface WikiPageListResponse extends PagingFields {
  items: WikiPageListItem[];
  count: number;
}

export interface WikiPageListItem {
  id: string;
  slug: string;
  title: string;
  /** 버킷 없는 페이지(전역)면 서버가 생략한다 (wikihandler pageListItem — omitempty). */
  bucketId?: string;
  updatedAt: string;
  /** 페이지가 만들어진 근거 (지시 292 — wiki_page.community_id). 커뮤니티 페이지는 "c"+번호, 개념 페이지는 대표 노드 gid, 값이 없으면 null. */
  communityId?: string | null;
}

/** 위키 페이지 본문 (GET /wiki/pages/{slug} 응답). */
export interface WikiPageDetail {
  id: string;
  slug: string;
  title: string;
  /** 버킷 없는 페이지(전역)면 서버가 생략한다 (wikihandler pageDetail — omitempty). */
  bucketId?: string;
  bodyMarkdown: string;
  updatedAt: string;
  /** 페이지가 만들어진 근거 (지시 292 — wiki_page.community_id). 목록 항목과 같은 뜻·같은 값. */
  communityId?: string | null;
}

export const wiki = {
  /** 위키 페이지 목록 (R-VIS-3). */
  listPages: () =>
    fetchAllPages<WikiPageListItem>(async ({ limit, cursor }) => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (cursor) qs.set('cursor', cursor);
      return request<WikiPageListResponse>(`/wiki/pages?${qs}`);
    }),

  /** 위키 페이지 본문 조회. */
  getPage: (slug: string) =>
    request<WikiPageDetail>(`/wiki/pages/${encodeURIComponent(slug)}`),

  /**
   * 위키 생성 (POST /wiki/generate — R-VIS-3). 지시 39 H7.
   * bucketId를 생략하면 활성 버킷 전체를 생성한다. 위키는 파생물(P1)이다.
   */
  generate: (bucketId?: string) =>
    request<WikiGenerateResult>('/wiki/generate', {
      method: 'POST',
      body: JSON.stringify(bucketId ? { bucketId } : {}),
    }),
};

/** 위키 생성 결과 (서버가 실은 필드만). 지시 39 H7. */
export interface WikiGenerateResult {
  generated: number;
  pages: string[];
  meta: { note?: string };
}

// ── 태그 (API 명세 §4.9) ────────────────────────────────────────────

/** 태그 항목 (GET /tags 응답의 items[]). */
export interface TagItem {
  id: string;
  name: string;
  color?: string;
  description?: string;
  usageCount: number;
  /** 수동 부여 건수 (지시 280 — 부여가 없으면 서버가 0). 선택: 구버전 서버 호환. */
  manualCount?: number;
  /** 자동 부여 건수 (지시 280 — 부여가 없으면 서버가 0). 선택: 구버전 서버 호환. */
  autoCount?: number;
}

/** 태그 규칙 항목 (GET /tags/rules 응답의 rules[] — 지시 30 D-18). */
export interface TagRule {
  id: string;
  name: string;
  expression: string;
  tagId: string;
  enabled: boolean;
  lastRecalculatedAt?: string | null;
}

export const tags = {
  /** 태그 목록 (사용 수 포함). */
  /** 태그 목록 — 쪽 나누기가 붙어 기본 50으로 잘리므로 끝까지 받아온다
   *  (지시 97 D-83 (다)②). */
  list: () =>
    fetchAllPages(async ({ cursor }) => {
      const body = await request<TagListResponse>(
        `/tags${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      return {
        items: body.items ?? [],
        count: body.count ?? (body.items ?? []).length,
        nextCursor: body.nextCursor ?? null,
        hasMore: body.hasMore ?? false,
      };
    }).then((out) => out as { items: TagItem[]; count: number }),

  /** 태그 정의. */
  create: (name: string, color?: string) =>
    request<TagItem>('/tags', {
      method: 'POST',
      body: JSON.stringify({ name, color }),
    }),

  /** 이름·색 변경. */
  update: (id: string, patch: { name?: string; color?: string }) =>
    request<void>(`/tags/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  /** 삭제 (부여는 해제). */
  remove: (id: string) =>
    request<void>(`/tags/${id}`, { method: 'DELETE' }),

  /** 태그 규칙 목록 (지시 30 D-18). */
  listRules: () =>
    request<{ rules: TagRule[] }>('/tags/rules'),

  /** 태그 규칙 생성. 표현식 오류 400, 없는 tagId 422, 이름 중복 409. */
  createRule: (body: { name: string; expression: string; tagId: string; enabled?: boolean }) =>
    request<TagRule>('/tags/rules', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** 규칙 이름·표현식·켜짐 부분 수정. 성공 시 재계산 요청된다. */
  updateRule: (id: string, patch: { name?: string; expression?: string; enabled?: boolean }) =>
    request<TagRule>(`/tags/rules/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  /** 규칙 삭제 — auto 부여는 CASCADE 로 사라진다. */
  deleteRule: (id: string) =>
    request<void>(`/tags/rules/${id}`, { method: 'DELETE' }),

  /**
   * 태그 일괄 부여·해제 (POST /tags/bulk — R-TAG-5). 지시 39 H3.
   * dryRun 이면 실제 바꾸지 않고 대상 수만 돌려받는다 (확인 대화에 쓴다).
   */
  bulk: (body: {
    action: 'assign' | 'unassign';
    tagId: string;
    targetGids: string[];
  }, dryRun = false) =>
    request<TagBulkResult>(`/tags/bulk${dryRun ? '?dryRun=true' : ''}`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** 자동 태그 재계산 (POST /tags/recalculate — R-TAG-2). 지시 39 H3. */
  recalculate: () =>
    request<TagRecalculateResult>('/tags/recalculate', { method: 'POST' }),
};

/** 태그 일괄 작업 결과 (서버가 실은 필드만). 지시 39 H3. */
export interface TagBulkResult {
  batchId?: string;
  action?: string;
  affected?: number;
  /** dryRun 응답일 때만 있다. */
  dryRun?: boolean;
  targetCount?: number;
}

/** 규칙별 재계산 결과. 표현식이 틀린 규칙은 error 만 찬다. */
export interface TagRecalcRuleResult {
  ruleId: string;
  matched: number;
  added: number;
  removed: number;
  skippedManual: number;
  error?: string;
}

/** 태그 재계산 결과 (지시 39 H3). */
export interface TagRecalculateResult {
  ruleCount: number;
  recalculated: boolean;
  results: TagRecalcRuleResult[];
}

// ── 인제스트 (API 명세 §4.5) ────────────────────────────────────────

/** 인제스트 잡 항목. */
/** 버킷 인제스트 상태 목록 응답 (명세 2.3절 — 쪽 나누기 두 칸 포함). */
export interface IngestJobListResponse extends PagingFields {
  items: IngestJob[];
  count: number;
}

export interface IngestJob {
  id: string;
  bucketId: string;
  kind: string;
  state: string;
  sourceRef?: string;
  errorDetail?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
}

export const ingest = {
  /** 버킷별 인제스트 상태 목록 (화면 05) — 지시 52 정규화본. */
  bucketStatus: (bucketId: string, limit = 50) =>
    fetchAllPages<IngestJob>(async ({ limit: n, cursor }) => {
      const qs = new URLSearchParams({ limit: String(n ?? limit) });
      if (cursor) qs.set('cursor', cursor);
      const raw = await request<unknown>(
        `/buckets/${bucketId}/ingest/status?${qs}`,
      );
      return normalizeIngestJobList(raw) as IngestJobListResponse;
    }),

  /** 잡 상태 조회. 지시 61 D-47 — 정규화본을 돌려준다(칸 누락 시 빈 값). */
  getJob: (jobId: string) =>
    request<unknown>(`/ingest/jobs/${encodeURIComponent(jobId)}`).then(
      (raw) => normalizeIngestJob(raw) as IngestJob,
    ),

  /** 잡 취소 (queued만 가능). */
  cancelJob: (jobId: string) =>
    request<void>(`/ingest/jobs/${jobId}`, { method: 'DELETE' }),

  /**
   * 문서 업로드 (멀티파트, API 명세 §4.5 v0.11).
   * 필드 'files'로 파일들을 보낸다. 허용 확장자 .md .markdown .txt, 파일당 10MB, 요청당 20개.
   * 파일 N개면 잡 N개 — jobs[]에 잡별 결과가 담긴다. 202 응답의 skipped[]에 배제된 파일명과 사유가 담긴다.
   */
  uploadDocuments: async (
    bucketId: string,
    files: File[],
  ): Promise<UploadResponse> => {
    const form = new FormData();
    for (const f of files) {
      form.append('files', f);
    }
    const res = await fetch(`${BASE}/buckets/${bucketId}/ingest/documents`, {
      method: 'POST',
      credentials: 'include',
      body: form,
    });
    if (!res.ok) {
      let problem: Problem;
      try {
        problem = await res.json();
      } catch {
        problem = {
          type: 'about:blank',
          title: '요청 실패',
          status: res.status,
        };
      }
      throw new ApiError(withHostNotAllowedDetail(problem));
    }
    return res.json() as Promise<UploadResponse>;
  },

  /**
   * 저장소 연결 + 자동 인제스트 (화면 20, API 명세 §4.5).
   * 지시 42 D-34: 워커가 {저장소}/graphify-out/graph.json(가정한 형식)을 읽어 변환한다.
   * 원격 주소는 서버가 422로 거부 — 화면은 이 사실을 안내 문구로 고지한다.
   */
  connectRepo: (bucketId: string, path: string) =>
    request<RepoConnectResponse>(`/buckets/${bucketId}/ingest/repos`, {
      method: 'POST',
      body: JSON.stringify({ path }),
    }),

  /**
   * 저장소 연결 해제 (API 명세 655행 — POST /ingest/repositories).
   * 대기·실행 중인 잡만 취소하고 이력은 남는다.
   */
  disconnectRepo: (bucketId: string, path: string) =>
    request<RepoDisconnectResponse>(`/ingest/repositories`, {
      method: 'POST',
      body: JSON.stringify({ bucketId, path }),
    }),

  /**
   * 시맨틱 추출 결과 미리보기 (POST /ingest/jobs/{jobId}/preview — 화면 21).
   * 지시 39 H2. 추출 파이프라인은 워커 소관이고 이 호출은 잡 상태와 미리보기를 돌려준다.
   */
  previewJob: (jobId: string) =>
    request<unknown>(
      `/ingest/jobs/${encodeURIComponent(jobId)}/preview`,
      { method: 'POST' },
    ).then((raw) => normalizeIngestPreview(raw) as IngestPreviewResponse),

  /**
   * 미리보기 확정 → 적재 (POST /ingest/jobs/{jobId}/commit — R-ING-1). 지시 39 H2.
   * 성공 시 204(본문 없음). 미리보기 준비 상태가 아니면 409, gid 형식 오류는 400.
   * 되돌리기 어려운 작업이므로 확인 단계를 거친다.
   * 지시 41 D-33: 선택 적재 — excludedGids를 받는다. 없거나 빈 배열이면 전체 적재.
   */
  commitJob: (jobId: string, excludedGids?: string[]) =>
    request<void>(`/ingest/jobs/${encodeURIComponent(jobId)}/commit`, {
      method: 'POST',
      body:
        excludedGids && excludedGids.length > 0
          ? JSON.stringify({ excludedGids })
          : undefined,
    }),
};

/** 인제스트 미리보기 응답 (지시 39 H2). 서버가 실은 필드만 담는다.
 *  노드·간선 칸 형은 정규화 모듈이 정의한다(지시 52 — 정규화 자리가 단언 자리). */
export interface IngestPreviewResponse {
  jobId: string;
  state: string;
  preview: {
    nodes: IngestPreviewNode[];
    /** 저장소 ETL 잡의 간선 (지시 42 D-34) — 없거나 배열이 아니면 빈 배열 (정규화). */
    edges: IngestPreviewEdge[];
    /** 지시 113 D-99 4번 (a): 건너뛴 노드 수 — 제외 패턴. 없으면 0 (정규화). */
    skippedNodes?: number;
  };
  meta?: { note?: string };
}

/** 문서 업로드 응답 (202, API 명세 §4.5 v0.11). */
export interface UploadResponse {
  /** 첫 잡 ID — 기존 필드 유지. 전체는 jobs[] 참조. */
  jobId: string;
  status: string;
  kind?: string;
  count: number;
  /** 잡별 결과 (v0.11) — 파일 N개면 잡 N개. */
  jobs: { jobId: string; name: string }[];
  skipped: { name: string; reason: string }[];
}

/** 저장소 연결 응답 (202, API 명세 §4.5 — 화면 20). */
export interface RepoConnectResponse {
  jobId: string;
  status: string;
  kind: string;
  // 요청에 준 경로는 서버가 응답에 싣지 않는다 (ingesthandler ConnectRepo — 세 키만).
}

/** 저장소 해제 응답 (POST /ingest/repositories, API 명세 655행). */
export interface RepoDisconnectResponse {
  disconnected: boolean;
  cancelledJobs: number;
}

// ── 스토어 (API 명세 §4.8) ──────────────────────────────────────────

/** 스토어 상태 항목 (GET /stores 응답의 items[]). */
export interface StoreItem {
  bucketId: string;
  state: string;
  pid?: number;
  startedAt?: string;
  lastSeenAt?: string;
  errorDetail?: string;
}

export const stores = {
  /** 스토어 목록 + 프로세스 상태. */
  /** 스토어 목록 — 지시 52 정규화본. 항목 칸이 빠져도 빈 값.
   *  쪽 나누기가 붙어 기본 50으로 잘리므로 끝까지 받아온다 (지시 97 (다)②). */
  list: () =>
    fetchAllPages(
      async ({ cursor }) => {
        const raw = await request<unknown>(
          `/stores${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
        const body = normalizeStoreList(raw) as {
          items: StoreItem[];
          count: number;
          nextCursor?: string | null;
          hasMore?: boolean;
        };
        return {
          items: body.items ?? [],
          count: body.count ?? (body.items ?? []).length,
          nextCursor: body.nextCursor ?? null,
          hasMore: body.hasMore ?? false,
        };
      },
    ).then((out) => out as { items: StoreItem[]; count: number }),

  /** 스토어 상세. */
  get: (bucketId: string) =>
    request<StoreItem>(`/stores/${bucketId}`),

  /** 기동. */
  start: (bucketId: string) =>
    request<StoreItem>(`/stores/${bucketId}/start`, { method: 'POST' }),

  /** 중지. */
  stop: (bucketId: string) =>
    request<StoreItem>(`/stores/${bucketId}/stop`, { method: 'POST' }),

  /** 재시작. */
  restart: (bucketId: string) =>
    request<StoreItem>(`/stores/${bucketId}/restart`, { method: 'POST' }),

  /**
   * 그래프 재구축 (POST /stores/rebuild — 지시 31 D-21). 지시 39 H4.
   * 경로는 버킷 단위지만 요청 본문으로 버킷을 고른다 (서버가 그렇게 받는다).
   * 기존 스토어를 보관 후 다시 만드는 작업이라 확인 대화를 거친다.
   * 스토어가 실행 중이면 409, 없는 버킷이면 404.
   */
  rebuild: (bucketId: string) =>
    request<StoreRebuildResult>('/stores/rebuild', {
      method: 'POST',
      body: JSON.stringify({ bucketId }),
    }),
};

/** 스토어 재구축 결과 (서버가 실은 필드만 — 지시 39 H4). */
export interface StoreRebuildResult {
  bucketId: string;
  /** 재적재한 잡 수. */
  jobs: number;
  nodes: number;
  /** 2마디 gid 등 건너뛴 잡 수. */
  skippedJobs: number;
  /** 검수 승인 반영 수. */
  promoted: number;
  /** 수동 링크 다시 넣은 수. */
  links: number;
  /** 링크 기록에서 건너뛴 깨진 줄 수. */
  skippedLinks: number;
}

// ── 버킷 (API 명세 §4.2) ────────────────────────────────────────────

/** 버킷 항목 (GET /buckets 응답의 items[]). */
export interface BucketItem {
  id: string;
  name: string;
  ingestMode: string;
  /** 버킷 종류 code·knowledge·personal (R-BKT-5, 지시 470). */
  kind: string;
  sortOrder: number;
  integrationException: boolean;
  state: string;
  createdAt: string;
}

/** 버킷 통계 (GET /buckets/{id}/stats 응답 — 화면 02·03 대시보드). */
export interface BucketStats {
  bucketId: string;
  name: string;
  state: string;
  ingest: { jobCount: number; queuedCount: number; runningCount: number };
  review: { pendingCount: number };
  /** 그래프 통계 — 스토어 연동 (지시 36 화면 02·03 통계 카드). 미기동 스토어는 available=false. */
  graph?: { available: boolean; nodeCount?: number; relCount?: number };
  meta: { note: string };
}

/** 완전 삭제 1차 응답의 미리보기 (지시 51 D-40 — 한계 L8 해소). */
export interface PurgePreview {
  bucketName: string;
  nodeCount: number;
  linkCount: number;
  notesPreserved: boolean;
  warning: string;
}

/** 완전 삭제 1차(422) 응답의 확장 멤버 — 토큰은 메모리에만 둔다. */
export interface PurgeChallenge {
  confirmToken: string;
  expiresAt: string;
  preview: PurgePreview;
}

export const buckets = {
  /** 버킷 목록 (활성, 순서 포함) — 지시 52 정규화본. 응답이 없으면 빈 목록.
   *  쪽 나누기가 붙어 기본 50으로 잘리므로 끝까지 받아온다 (지시 97 D-83 (다)②). */
  list: () =>
    fetchAllPages(
      async ({ cursor }) => {
        const raw = await request<unknown>(
          `/buckets${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
        const body = normalizeBucketList(raw) as {
          items: BucketItem[];
          count: number;
          nextCursor?: string | null;
          hasMore?: boolean;
        };
        return {
          items: body.items ?? [],
          count: body.count ?? (body.items ?? []).length,
          nextCursor: body.nextCursor ?? null,
          hasMore: body.hasMore ?? false,
        };
      },
    ).then((out) => out as { items: BucketItem[]; count: number }),

  /** 버킷 통계 — 지시 52 정규화본. 응답 객체가 없으면 null. */
  stats: (id: string) =>
    request<unknown>(`/buckets/${id}/stats`).then(
      (raw) => normalizeBucketStats(raw) as BucketStats | null,
    ),

  /** 버킷 생성 — kind 는 생략하면 서버 기본(knowledge). */
  create: (name: string, ingestMode = 'manual', kind?: string) =>
    request<BucketItem>('/buckets', {
      method: 'POST',
      body: JSON.stringify({ name, ingestMode, kind }),
    }),

  /** 이름·순서·종류 수정. */
  update: (id: string, patch: { name?: string; sortOrder?: number; kind?: string }) =>
    request<BucketItem>(`/buckets/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  /** 통합 예외 토글 (지시 34 화면 18 — PATCH /buckets/{id}). */
  setIntegrationException: (id: string, exception: boolean) =>
    request<BucketItem>(`/buckets/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ integrationException: exception }),
    }),

  /** 아카이브 (즉시 삭제 아님). */
  archive: (id: string) =>
    request<{ id: string; status: string }>(`/buckets/${id}`, {
      method: 'DELETE',
    }),

  /** 아카이브에서 복원. */
  restore: (id: string) =>
    request<{ id: string; status: string }>(`/buckets/${id}/restore`, {
      method: 'POST',
    }),

  /**
   * 완전 삭제 1차 — 확인 토큰 없이 부르면 422 + 미리보기가 온다 (지시 51 D-40).
   * 아무것도 바꾸지 않는다. 422가 정상이므로 호출측에서 확장 멤버를 읽는다.
   */
  purgeChallenge: (id: string) =>
    request<never>(`/buckets/${id}/purge`, { method: 'DELETE' }),
  /**
   * 완전 삭제 2차 — 1차의 토큰 + 사용자가 다시 입력한 버킷 이름으로 실행한다.
   * 이름 불일치·토큰 불일치·만료는 422이고 아무것도 바꾸지 않는다.
   */
  purge: (id: string, confirmToken: string, bucketName: string) =>
    request<never>(`/buckets/${id}/purge`, {
      method: 'DELETE',
      body: JSON.stringify({ confirmToken, bucketName }),
    }),
};

// ── 검수 큐 (API 명세 §4.6) ─────────────────────────────────────────

/** 검수 큐 항목 (GET /review/queue 응답의 items[]). */
/** 검수 큐 목록 응답 (명세 2.3절 — 쪽 나누기 두 칸 포함). */
export interface ReviewQueueResponse extends PagingFields {
  items: ReviewItem[];
  count: number;
}

export interface ReviewItem {
  id: string;
  bucketId: string;
  targetGid: string;
  targetKind: string;
  // 서버는 제출 시점 신뢰도 스냅샷이 없으면 null을 보낸다 (스키마상 NULL 가능).
  confidenceAtSubmit: number | null;
  promotedTag: string;
  // 지시 466: 노드 이름·지금 신뢰도 표기 — 그래프에서 못 읽으면 null. promotedTag(승인하면 붙을 표기)와 다르다.
  label: string | null;
  confidenceTag: string | null;
  createdAt: string;
}

/** 큐 통계 (GET /review/queue/stats). */
export interface ReviewStats {
  pending: number;
  threshold: number;
  overThreshold: boolean;
}

export const review = {
  /** 검수 대상 목록. */
  list: (bucketId?: string, limit = 50) =>
    fetchAllPages<ReviewItem>(async ({ limit: n, cursor }) => {
      const qs = new URLSearchParams({ limit: String(n ?? limit) });
      if (bucketId) qs.set('bucketId', bucketId);
      if (cursor) qs.set('cursor', cursor);
      return request<ReviewQueueResponse>(`/review/queue?${qs}`);
    }),

  /** 큐 통계 (임계 초과 여부 포함). */
  /** 큐 통계 — 지시 52 정규화본. 응답 객체가 없으면 null. */
  stats: () =>
    request<unknown>('/review/queue/stats').then((raw) =>
      normalizeReviewStats(raw) as ReviewStats | null,
    ),

  /** 승인 — 신뢰도 승격. */
  approve: (gid: string) =>
    request<{ gid: string; confidenceTag: string; confidence: number }>(
      `/review/items/${gid}/approve`,
      { method: 'POST' },
    ),

  /** 거부 — 큐 제외, 원본 보존. */
  reject: (gid: string) =>
    request<void>(`/review/items/${gid}/reject`, { method: 'POST' }),

  /**
   * 신뢰도·유형을 고쳐서 승인 (POST /review/items/{gid}/edit — F6). 지시 39 H1.
   * 요청 필드는 세 개뿐이다 (서버 editRequest 실측): confidenceTag·confidence·note.
   * 그래프 반영 실패는 502이고 항목은 대기 상태로 롤백된다 (지시 25 — 거짓 성공 없음).
   * 이미 판정된 항목은 409.
   */
  edit: (gid: string, body: { confidenceTag: string; confidence: number; note?: string }) =>
    request<{ gid: string; confidenceTag: string; confidence: number }>(
      `/review/items/${encodeURIComponent(gid)}/edit`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
};

// ── 백업 (API 명세 §4.10) ───────────────────────────────────────────

/** 백업 항목 (GET /backups 응답). */
/** 백업 목록 응답 (명세 2.3절 — 쪽 나누기 두 칸 포함). */
export interface BackupListResponse extends PagingFields {
  items: BackupItem[];
  count: number;
}

export interface BackupItem {
  id: string;
  kind: string;
  includesGraph: boolean;
  path: string;
  state: string;
  createdAt: string;
  /** 백업 폴더 크기 바이트 — 잴 수 없으면 null (지시 213). */
  sizeBytes: number | null;
}

/** 아카이브된 버킷 항목 (GET /backups/archives 응답). */
export interface ArchiveItem {
  bucketId: string;
  name: string;
  archivedAt: string;
}

export const backups = {
  /** 백업 목록. */
  list: () =>
    fetchAllPages<BackupItem>(async ({ limit, cursor }) => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (cursor) qs.set('cursor', cursor);
      return request<BackupListResponse>(`/backups?${qs}`);
    }),

  /** 백업 생성 (202 + 항목 반환). */
  create: (includesGraph = false) =>
    request<BackupItem>('/backups', {
      method: 'POST',
      body: JSON.stringify({ includesGraph }),
    }),

  /** 복원. 지시 27: 실제 복원 동작 — 응답에 복원된 파일 수가 담긴다. */
  restore: (id: string) =>
    request<{ id: string; restoredFiles: number }>(`/backups/${id}/restore`, { method: 'POST' }),

  /** 삭제. */
  remove: (id: string) =>
    request<void>(`/backups/${id}`, { method: 'DELETE' }),

  /** 아카이브 조회 (복원 원본). */
  /** 아카이브 목록 — 쪽 나누기가 붙어 기본 50으로 잘리므로 끝까지 받아온다
   *  (지시 97 D-83 (다)②). */
  archives: () =>
    fetchAllPages(async ({ cursor }) => {
      const body = await request<ArchiveListResponse>(
        `/backups/archives${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      return {
        items: body.items ?? [],
        count: body.count ?? (body.items ?? []).length,
        nextCursor: body.nextCursor ?? null,
        hasMore: body.hasMore ?? false,
      };
    }).then((out) => out as { items: ArchiveItem[]; count: number }),
};

// ── 설정 (API 명세 §4.10) ──────────────────────────────────────────

/** 설정 응답 (계층 구조). */
export interface Settings {
  integrationMode: string;
  llmBackend: { provider: string; endpoint: string; model: string };
  notifications: { retentionDays: number };
  search: { excludeAmbiguous: boolean };
  session: { timeoutMinutes: number };
  /** 지시 50 D-39: 온보딩 완료 여부 — 한계 L9 해소. */
  onboarding: { completed: boolean };
  'ingest.excludedPatterns': string[];
}

export const settings = {
  /** 전체 설정 조회. */
  /** 전체 설정 조회 — 지시 52 정규화본. 없는 키는 빈 값. */
  get: () =>
    request<unknown>('/settings').then(
      (raw) => normalizeSettings(raw) as Settings,
    ),

  /** 설정 변경 — 허용 키만. */
  update: (patch: Partial<Settings>) =>
    request<{ updated: number }>('/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  /**
   * LLM 백엔드 상태 (GET /settings/llm-backend — R-ING-2). 지시 39 H6.
   * 설정 여부와 도달 가능성을 구분해 준다. 모델명은 지시 38 D-31부터 있다.
   */
  llmBackend: () => request<LlmBackendStatus>('/settings/llm-backend'),

  /**
   * LLM 백엔드 연결 시험 (POST /settings/llm-backend/test — R-ING-2). 지시 39 H6.
   * 주소를 콘솔·저장소에 남기지 않는다 — 화면에도 상태를 표시만 한다.
   */
  llmBackendTest: () =>
    request<LlmBackendTestResult>('/settings/llm-backend/test', {
      method: 'POST',
    }),
};

/** LLM 백엔드 상태 (GET /settings/llm-backend 응답). 지시 39 H6. */
export interface LlmBackendStatus {
  provider: string;
  endpoint: string;
  model: string;
  configured: boolean;
  reachable: boolean;
}

/** LLM 백엔드 연결 시험 결과 (지시 39 H6). */
export interface LlmBackendTestResult {
  provider: string;
  endpoint: string;
  reachable: boolean;
}

// ── 통합 모드 (API 명세 §4.1 — 지시 34) ─────────────────────────────

/** 통합 모드 조회 응답 (GET /workspace/integration-mode). */
export interface IntegrationModeResponse {
  mode: string;
}

/** 물리적 통합 미리보기 — 원본 버킷별 노드·간선 수, 대상 버킷 이름 (지시 32 D-22). */
export interface PhysicalPreviewSource {
  bucketId: string;
  nodeName: string;
  nodeCount: number;
  edgeCount?: number;
}

export interface PhysicalPreview {
  sources: PhysicalPreviewSource[];
  targetName?: string;
  targetExists?: boolean;
}

/** 확인 토큰 2단계 미리보기 응답 확장 필드 (422 본문). */
export interface ConfirmTokenProblem extends Problem {
  confirmToken?: string;
  expiresIn?: number;
  preview?: PhysicalPreview;
}

/** 물리→논리 복원 미리보기 (지시 32 D-24). */
export interface RestorePreview {
  migrationId: string;
  snapshotId?: string;
  notice?: string;
}

/** 버킷 통합 예외 응답 (PATCH /buckets/{bucketId}). */
export interface BucketIntegrationExceptionResponse {
  id: string;
  integrationException: boolean;
}

export const integrationMode = {
  /** 현재 통합 모드 조회. */
  get: () => request<IntegrationModeResponse>('/workspace/integration-mode'),

  /** 통합 모드 변경 — 물리적 통합은 확인 토큰 2단계 (지시 32 D-22). */
  update: (body: {
    mode: string;
    targetBuckets?: string[];
    confirmToken?: string;
  }) =>
    request<{ jobId: string; migrationId?: string; status: string; mode: string }>(
      '/workspace/integration-mode',
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
    ),
};

// ── 마이그레이션 (API 명세 §4.7 — 지시 32/34) ────────────────────────

/** 마이그레이션 단계. */
export interface MigrationStep {
  name: string;
  state: string;
}

/** 마이그레이션 진행 상태 (GET /migration/{migrationId}). */
export interface MigrationStatusResponse {
  migrationId: string;
  direction: string;
  status: string;
  sourceBuckets: string[];
  steps: MigrationStep[];
  requestedAt?: string;
  targetBucket?: string;
  snapshotId?: string;
  errorDetail?: string;
  finishedAt?: string;
}

/** 스냅샷 항목 (GET /migration/snapshots). */
export interface MigrationSnapshot {
  id: string;
  state: string;
  byteSize: number;
  createdAt: string;
}

export interface MigrationSnapshotListResponse {
  items: MigrationSnapshot[];
  count: number;
}

export const migration = {
  /** 물리적 통합 시작 (지시 32 D-22 — 확인 토큰 2단계). */
  physical: (body: {
    sourceBuckets: string[];
    targetBucket?: string;
    confirmToken?: string;
  }) =>
    request<{ migrationId: string; status: string }>(
      '/migration/physical',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),

  /** 물리→논리 복원 시작 (지시 32 D-24 — 같은 확인 토큰 2단계). */
  restoreLogical: (body: { migrationId: string; confirmToken?: string }) =>
    request<{ migrationId: string; status: string; snapshotId: string }>(
      '/migration/restore-logical',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),

  /** 마이그레이션 진행 상태 조회. */
  get: (migrationId: string) =>
    request<unknown>(`/migration/${encodeURIComponent(migrationId)}`).then(
      (raw) => normalizeMigrationStatus(raw) as MigrationStatusResponse,
    ),

  /** 스냅샷 목록 조회 (지시 32 D-24). 예전에는 서버가 100건으로 잘랐고
   *  이제 쪽 나누기를 따르므로 끝까지 받아온다 (지시 97 D-83 (다)②). */
  snapshots: () =>
    fetchAllPages(async ({ cursor }) => {
      const body = await request<MigrationSnapshotListWithPaging>(
        `/migration/snapshots${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      return {
        items: body.items ?? [],
        count: body.count ?? (body.items ?? []).length,
        nextCursor: body.nextCursor ?? null,
        hasMore: body.hasMore ?? false,
      };
    }).then((out) => out as MigrationSnapshotListResponse),
};
