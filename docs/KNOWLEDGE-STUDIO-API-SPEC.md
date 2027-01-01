# 지식 스튜디오 API 명세 (API SPEC)

- 문서 버전: 1.03
- 작성일: 2026-12-28
- 상위 문서: [[`KNOWLEDGE-STUDIO-REQUIREMENTS.md`](KNOWLEDGE-STUDIO-REQUIREMENTS.html)](KNOWLEDGE-STUDIO-REQUIREMENTS.html) v1.1
- 하위 문서: [[`KNOWLEDGE-STUDIO-DB-SCHEMA.md`](KNOWLEDGE-STUDIO-DB-SCHEMA.html)](KNOWLEDGE-STUDIO-DB-SCHEMA.html) v0.3 (미결정 U2 해소)
- 대상 독자: 백엔드(고·파이썬·러스트 경량 멀티 언어), 프런트엔드(넥스트JS), 에이전트 연동 개발자

---

## 1. 개요

### 1.1 이 문서의 범위

지식 스튜디오의 클라이언트(웹/모바일) ↔ 백엔드 간 REST API를 정의한다.
요구사항 문서의 기능 요구사항(R-xxx)을 HTTP 엔드포인트로 구체화하며,
각 엔드포인트에 대응하는 요구사항 번호를 각주로 남긴다.

**포함:** 워크스페이스·버킷·검색·노드·링크·인제스트·검수·태그·알림·스토어·백업·설정 API
**제외:** 백엔드 내부 구현(Relate 스토어 쿼리 전략, 그래프 재구축 파이프라인 내부),
MCP 에이전트 인터페이스(§5.4 R-SEA-3 — 별도 채널), 인증 상세(§5 단일 사용자 전제)

### 1.2 기본 기술 스택 (사용자 확정)

v0.7에서 백엔드를 스프링 부트(단일 JVM)에서 **경량 멀티 언어(고·파이썬·러스트)**로 개편했다
(사용자 확정 2026-12-27). 각 언어는 "가장 맞는 기능"에 배치한다.

| 계층 | 기술 | 버전 | 근거 |
|---|---|---|---|
| 프런트엔드 | Next.js (App Router) | **16.5.3** | 2026-12-17 릴리스, 16 계열 최신 안정화 |
| 웹 테스트 | Vitest + @testing-library/react (+ user-event, jest-dom) + jsdom | 최신 안정 | 단위·컴포넌트 테스트 (지시 29 D-16), 브라우저 E2E 제외 |
| 패키지 매니저 | pnpm | **10.x** (현재 10.34.10) | 10 계열 안정 라인 |
| 백엔드 — API 서버 | Go (`net/http` 또는 Echo/Chi) | 최신 안정 | 단일 바이너리·최소 메모리, Relate 자식 프로세스 관리 간결 |
| 백엔드 — 인제스트 | Python (FastAPI + LLM 클라이언트) | 최신 안정 | 시맨틱 추출 파이프라인(Graphify 스킬) 생태계 정합 |
| 백엔드 — 고성능 쿼리 | Rust (axum + sqlx) | 최신 안정 | 검색·그래프 쿼리 성능, `sqlx` 컴파일 타임 검증 |
| 데이터베이스 | PostgreSQL | **18.7** | 19.0은 2026-11-19 신규 릴리스라 운영 안정성 위해 18 계열 채택 |
| API 문서 | Go가 서빙하는 OpenAPI JSON | 수동 작성 | 단일 소스 — 프런트 타입 생성의 원천 |
| 그래프 저장소 | Relate (단일 바이너리 CLI) | 기존 설계 유지 | 버킷당 1 스토어 (P2) |

> **버전 주석**
> - 스프링 부트·스프링도크는 v0.7에서 제거했다. 백엔드 프레임워크는 언어별 표 참조.
> - PostgreSQL 19는 2026-11-19에 릴리스돼 지원 기간은 5년이지만, 운영 안정성을 위해
>   18.7(2026-11-12)을 기본으로 명기한다. 19 전환은 별도 결정 사항이다.
> - 언어별 세부 라이브러리·프로세스 구성은 [[`KNOWLEDGE-STUDIO-TECH-STACK.md`](KNOWLEDGE-STUDIO-TECH-STACK.html)](KNOWLEDGE-STUDIO-TECH-STACK.html) v0.2가 기준이다.

### 1.3 배포 형상 — 서버형 단일 사용자 (v0.7 멀티 프로세스)

기존 요구사항 문서의 P6은 "로컬 퍼스트 단일 사용자 · 서버 없음"이었다.
경량 멀티 언어 스택 확정으로 **서버형 단일 사용자(멀티 프로세스)**로 전환한다.

```
[브라우저 / 모바일 앱]
        │ HTTPS
        ▼
[Next.js 16.5.3]  ← 프런트엔드 (SSR/RSC) + API 프록시
        │ 로컬 REST (JSON, 127.0.0.1)
        ▼
[Go API 서버]  ← 엔드포인트·세션·오케스트레이션
   ├─ [Rust 쿼리 엔진]  ← 검색·그래프 고성능 경로
   ├─ [Python 인제스트 워커]  ← 시맨틱 추출·검수
   └─ 자식: [Relate 스토어 ×N]
        │                    │
        ▼                    ▼
[PostgreSQL 18.7]      [Relate 스토어 파일]
 메타데이터·인제스트 잡·    버킷당 1개 (P2 유지)
 검수 큐·알림·태그·백업     노드·엣지 그래프 데이터
```

**개정 원칙:**

| # | 원칙 | 내용 |
|---|---|---|
| P6' | 서버형 단일 사용자 | 스토어·DB는 서버에 위치. 동시 접속자 1명(소규모 팀은 후속 단계). 멀티유저는 §6 보류 유지 |
| P2 | 버킷 = 스토어 = 프로세스 | **변경 없음.** 포스트그레SQL은 메타데이터만 담당, 그래프는 Relate 유지 |
| P1 | 마크다운이 원본 | **강화.** 서버에서 원본을 관리하므로 원본 보존이 더 중요해짐 |

**그래프 데이터 배치 (사용자 확정):**
- **Relate 유지** — 노드·엣지 그래프는 버킷당 Relate 스토어 1개에 저장 (P2 그대로)
- **포스트그레SQL** — 워크스페이스·버킷 메타데이터, 인제스트 잡, 검수 큐, 알림, 태그,
  스토어 상태, 백업 레코드 등 관계형 데이터

이 분리로 인해 요구사항의 P2·R-STORE(버킷당 스토어 1개)를 **개정 없이 유지**할 수 있다.
포스트그레SQL에 그래프를 넣으면 버킷당 프로세스 제약이 무너지지만,
메타데이터만 담으면 그 제약과 무관하게 동작한다.

---

## 2. API 공통 규격

### 2.1 기본 경로와 버전

```
기본 URL:  https://{host}/api/v1
문서 UI:   인증 세션 필요 (Go API 서버가 서빙)
OpenAPI JSON: https://{host}/api/v1/openapi.json
```

- 경로 버전은 **URL 버전**(`/api/v1`)으로 관리한다. 헤더 버전은 쓰지 않는다.
- 모든 응답은 `application/json; charset=utf-8`.

### 2.2 식별자 규칙

| 대상 | 형식 | 예시 |
|---|---|---|
| 워크스페이스 | `ws-{ulid}` | `ws-01J8ZK3M9Q` |
| 버킷 | `bkt-{ulid}` | `bkt-01J8ZK4N2R` |
| 노드 | `gid` 불변 ID | `ws1:bucket2:node42` (R-ID-1) |
| 엣지 | `gid` 불변 ID | `ws1:bucket2:edge107` |
| 인제스트 잡 | `job-{ulid}` | `job-01J8ZK5P8T` |
| 백업 | `bkp-{ulid}` | `bkp-01J8ZK6Q3V` |

- 생성 ID는 **ULID**를 쓴다(정렬 가능·시간순). 자동 증가 키는 외부에 노출하지 않는다.
- `gid`는 요구사항 R-ID-1대로 **불변**이다. 서버는 `gid`를 절대 재발급하지 않는다.
- 경로 매개변수는 퍼센트 인코딩해 보낼 수 있다(예: `gid`의 콜론을 `%3A`). 서버는 푼다.

### 2.3 페이지네이션

목록 응답은 커서 기반이다. 오프셋 기반은 대량 노드에서 성능이 깨진다.

```
요청: ?limit=50&cursor={opaque}
응답: { "items": [...], "nextCursor": "...", "hasMore": true }
```

- `limit` 기본값 50, 최대 200.
- 정렬 불가 시 `nextCursor`가 `null`이면 더 없음.

지시 96 D-82로 규칙을 좁혔고, 지시 97 D-83으로 목록 전부에 옮겼다.
- 기존 키(`items`·`count` 등)는 그대로 두고 `nextCursor`·`hasMore`을 덧붙인다. `count`의 뜻은 연산마다 그대로다(각 연산 절의 표).
- `limit`은 정수가 아니거나 1 미만이면 400(validation-failed), 200을 넘으면 200으로 낮춘다(오류 아님). `cursor`는 서버가 준 불투명 문자열이고 해석할 수 없으면 400.
- 정렬 순서는 예전 그대로이고, 정렬 키가 유일하지 않으면 식별자를 결정 키로 덧붙인다. 초과분 대신 쪽의 마지막 행으로 커서를 만든다.
- 쪽을 자를 수 있는 열(버킷·스토어·태그·스냅숏·아카이브·커뮤니티 목록과 앞의 여섯)은 커서로 나눈다. 커뮤니티는 계산 결과를 식별자로 자르고, 폴백 경로의 순서는 유형 이름 오름차순으로 고정했다.
- 그래프 탐색(`/graph/explore`)도 지시 245로 커서로 나눈다 — 순서는 `gid` 오름차순이고, 같은 조건의 전체 노드 수는 `meta.totalNodes`에 담는다. `limit`의 기본값은 이 엔드포인트만 200이고(기존 호출 유지), 나머지 규칙은 위와 같다.
- 스토어 조회 넷(`/search`·`/graph/neighbors`·`/nodes/{gid}/backlinks`·`/nodes/{gid}/links`)도 지시 101 D-87로 쪽을 나눈다. 순서는 고정했다 — 검색은 점수 내림차순·동점이면 `gid` 오름차순, 이웃·역링크·나가는 링크는 라벨 오름차순·동점이면 `gid` 오름차순(라벨이 없는 행은 빈 문자열로 앞쪽에 선다). 정렬은 핸들러가 스토어 결과를 받아 메모리에서 하고, 커서는 `internal/pagination` 의 정렬 키 배열 형식을 그대로 쓴다. 검색 점수는 실수라 커서에 문자열로 싣는다 — 왕복해도 값이 같으므로 동점 판정이 쪽 사이에서 흔들리지 않는다. 지시 102 D-88: 스토어마다 한 번에 읽는 창을 **5000건**으로 정했다(응답 쪽 크기와는 별개) — 대상이 그보다 많으면 잘렸을 수 있고, 이때 warn 로그를 남긴다. 여러 스토어를 합치는 연산(검색·역링크)은 스토어마다 창을 적용한 뒤 합쳐 정렬한다.

### 2.4 에러 응답 (RFC 9457 Problem Details)

RFC 9457 형식을 표준으로 쓴다. Go API 서버에서 수동 직렬화한다(프레임워크 지원에 의존하지 않음).

```json
{
  "type": "https://knowledge-studio.dev/errors/store-busy",
  "title": "Store Busy",
  "status": 409,
  "detail": "스토어 'code.rl'이 다른 작업(인제스트)을 실행 중입니다.",
  "instance": "/api/v1/buckets/bkt-01J8ZK4N2R/store/restart",
  "requirement": "R-STORE",
  "traceId": "01J8ZK7R9W"
}
```

| HTTP | 용도 | 주요 에러 코드 |
|---|---|---|
| 400 | 잘못된 요청 | `validation-failed`, `invalid-gid` |
| 401 | 인증 실패 | `session-expired` |
| 403 | 권한 없음 | `host-not-allowed` (지시 63 D-49 — 호스트·Origin 거부, R-AUTH-4). 예약 — 현재 내는 연산 없음: `single-user-locked` |
| 404 | 없음 | `bucket-not-found`, `node-not-found`, `not-found` (지시 112 D-98 3번 — 위키 페이지·태그 규칙·작업 공간 등 이름 붙은 코드가 없는 일반 대상) |
| 409 | 충돌 | `store-busy`, `bucket-not-empty`, `bucket-archived`, `migration-in-progress`, `idempotency-key-conflict`, `conflict` (지시 123 D-109 — 위 이름 붙은 코드가 없는 일반 충돌: 인제스트 잡 취소 불가·커밋 상태 충돌, 태그 규칙 이름 중복) |
| 413 | 페이로드 초과 | `upload-too-large`, `payload-too-large` (지시 123 D-109 — 업로드 파일 크기는 `upload-too-large`, 노트 본문 한도는 `payload-too-large`) |
| 422 | 의미상 불가 | `physical-integration-forbidden`, `unprocessable` (지시 123 D-109 — 완전 삭제 확인 절차(미리보기·확인 토큰을 싣는 특수 응답 포함)·인제스트 경로 검증·백업 매니페스트 검증·자기 자신 링크·스냅샷 없음 등) |
| 429 | 요청 한도 | `rate-limited` (지시 100 D-86 — 로그인 연속 실패 잠금. `POST /auth/login` 한 곳에서만 낸다) |
| 500 | 서버 오류 | `internal-error` |
| 501 | 구현되지 않음 | 예약 — 현재 내는 연산 없음: `not-implemented` (지시 24 D-6 — 거짓 성공 제거. 그 뒤 501을 내던 연산이 모두 실제 구현으로 바뀌었다) |
| 503 | 의존성 없음 | `store-unavailable`. 예약 — 현재 내는 연산 없음: `llm-backend-unavailable` (§4.5 — LLM 을 요청 안에서 바로 부르는 연산이 없다) |

> `requirement` 필드는 에러가 어느 요구사항에서 비롯됐는지를 드러낸다.
> 예: `physical-integration-forbidden`은 R-INT-2(기본값 논리적)에서,
> `store-busy`는 Relate 단일 프로세스 제약에서 유래한다.
> 지시 64 D-50: 스토어 연산은 잠김(ErrStoreBusy)에 대해 짧게 재시도한다
> (횟수·대기는 기존 값 유지). `store-busy`는 **짧은 재시도 뒤에도 잠겨 있을 때**만
> 사용자에게 돌려준다 — 검수 승인(Promote)·외부 참조 간선(EnsureExternalRef)·
> 간선 조회(ListEdges·CountEdges) 등 재시도가 빠졌던 경로도 모두 같은 규칙을 따른다.

> **예약 코드 (지시 100 D-86)**: 표에 있는 코드가 전부 실제 연산에서 나오는 것은 아니다.
> `not-implemented`(501)·`single-user-locked`(403)·`llm-backend-unavailable`(503) 세 개는
> **예약 — 현재 내는 연산 없음**이다. 지우지 않는 이유는 코드의 이름 자리를 보존해서
> 같은 뜻에 다른 이름을 다시 쓰지 않으려고다. 세 상수는 `internal/problem`에 선언돼 있고
> 어느 핸들러도 쓰지 않는다 — 이 사실은 문제 패키지의 검사
> (`TestErrorCodeConstantsAreUsedOrReserved`)가 표와 코드 중 하나에 속하는지 매번 확인한다.
> 새 연산이 이 코드를 내기 시작하면 이 목록에서 옮기고 그 연산에 적는다.

### 2.5 멱등성

- `POST`로 잡을 생성하는 인제스트·마이그레이션·백업 API는
  `Idempotency-Key` 헤더를 선택 지원한다. 같은 키로 재전송하면 새 잡을 만들지 않고
  기존 잡을 반환한다. (지시 98 D-84 — 다섯 연산에 실제로 구현했다.)

  대상 연산은 다섯이다 — 새로 잡 행을 만드는 `202` 연산:
  `POST /buckets/{bucketId}/ingest/documents`·`POST /buckets/{bucketId}/ingest/repos`·
  `POST /migration/physical`·`POST /migration/restore-logical`·`POST /backups`.

  헤더 규칙:
  - 없으면 헤더가 없는 요청과 완전히 같은 동작이다.
  - 있으면 길이 1~128이고 글자는 영문 대소문자·숫자·밑줄·하이픈·마침표·쌍점만 쓴다.
    그 밖의 것은 400(validation-failed).
  - 키는 만료하지 않는다 — 한 번 쓴 키는 계속 같은 잡을 가리킨다.

  같은 키 재전송: 새 행을 만들지 않고 처음과 같은 상태 코드(202)와 그 기존 잡의
  현재 상태를 본문으로 돌려준다. 문서 업로드라면 두 번째 요청의 파일은 저장하지 않는다.

  같은 키인데 대상이 다르면(인제스트는 다른 버킷, 또는 문서↔저장소 종류가 다름)
  409(idempotency-key-conflict). **한계: 본문 내용이 같은지는 비교하지 않는다** —
  대상(버킷·종류·방향)만 본다. 대상이 같은데 본문이 다르면 첫 요청의 잡을 그대로
  돌려준다.
- `DELETE`는 멱등한다. 이미 삭제된 리소스는 404가 아니라 204를 반환한다.
  예외: 본문을 돌려주는 삭제(버킷 아카이브)는 이미 아카이브된 대상에 200과 현재 상태를,
  없는 대상에 404를 낸다 (지시 90 D-76).

### 2.6 시간대

모든 시각은 **UTC ISO-8601**(`2026-12-26T09:14:03Z`)이다.
로컬 표시는 클라이언트 책임이다.

**초 단위다** — 소수 초를 쓰지 않고, 오프셋(`+09:00`)을 쓰지 않는다.
시각을 문자열로 바꾸는 자리는 서버 공용 함수 하나로 정해 두었다.

### 2.7 빈 텍스트 (`label`·`type`·`excerpt`·`reason`)

이 네 필드는 오픈API에서 전부 `type: string` 이고 `nullable` 이 아니다.
값이 없으면 `null`이 아니라 **빈 문자열**로 준다 — 값이 없는 선택 텍스트는 `null`이 아니라 빈 문자열이다.

- `excerpt`·`reason` 은 값이 없을 수 있다(발췌가 없는 노드, 원문을 읽지 못한 맥락). 빈 문자열이 정답이다.
- `type` 은 노드에 반드시 유형이 있어야 한다(명세 §3.2 Node 표, 한계 L12 — 값은 정하지 않는다). 노드의 `type` 이 빈 문자열로 나가는 것은 조립 결함이다. 간선 계열 스키마의 `type`(예: `ExploreEdge`)과 문제 응답의 `type`(§2.4 RFC 9457)은 이 규칙의 대상이 아니다.
- `label` 은 이름 없는 노드가 있을 수 있다(외부 참조 노드 — 수동 링크와 마이그레이션 병합이 대상을 못 찾아 만드는 노드, 이름이 없는 커뮤니티). 서버는 빈 문자열로 주고 화면은 `(이름 없음)`으로 표시한다.

계약 검사(흐름 정리 단계)는 노드 계열 스키마의 `type` 이 빈 문자열이면 실패시킨다. `label`·`excerpt`·`reason` 의 빈 문자열은 실패가 아니라 자리 수로만 센다.

---

## 3. 리소스 모델

### 3.1 도메인 관계

```
Workspace (1)
  └── Bucket (N)                    ← 메타데이터, 가변 컬렉션 (R-CONF)
        ├── Store (1)               ← Relate, 버킷당 정확히 1개 (R-STORE/P2)
        │     └── Node/Edge (N)     ← 그래프, Relate 내부
        ├── IngestJob (N)
        └── ReviewItem (N)          ← 검수 큐 (R-SEA-4)
```

### 3.2 핵심 스키마

**Bucket**

| 필드 | 타입 | 설명 | 요구사항 |
|---|---|---|---|
| `id` | string | `bkt-{ulid}` | |
| `name` | string | 표시 이름 | R-CONF |
| `ingestMode` | enum | `auto` \| `semi-auto` \| `manual` | §5.3 |
| `kind` | enum | `code` \| `knowledge` \| `personal` — 버킷 종류. 생성 때 생략하면 `knowledge`, `PATCH /buckets/{bucketId}` 로 바꿀 수 있다. 그 밖의 값은 400 | R-BKT-5 |
| `storePath` | string | Relate 스토어 파일 경로 — **응답에 싣지 않는다** (지시 56 W2: 서버 경로 노출 금지) | R-STORE |
| `storeStatus` | enum | `running` \| `stopped` \| `archived` \| `error` | F5 |
| `nodeCount` / `edgeCount` | integer | 통계 | |
| `integrationException` | boolean | 통합 모드 예외(항상 별도 유지) | R-INT-1 |
| `sortOrder` | integer | 순서 (메타데이터 변경, 재구축 없음) | R-BKT-1 |
| `archivedAt` | string? | 아카이브 시각 | R-BKT-2 |

**Node**

| 필드 | 타입 | 설명 | 요구사항 |
|---|---|---|---|
| `gid` | string | 불변 ID | R-ID-1 |
| `type` | enum | 10종 내외 (§5.5) — L12 참조 | |
| `label` | string | 표시 이름 | |
| `confidenceTag` | enum | `EXTRACTED` \| `INFERRED` \| `AMBIGUOUS` | P7 |
| `confidence` | number | 0.0~1.0 | P7 |
| `source` | string | 출처 (파일·라인 등) | |
| `tags` | string[] | 태그 (버킷과 별축) | R-TAG-1 |
| `createdAt` | string | UTC | |

**Edge**

| 필드 | 타입 | 설명 |
|---|---|---|
| `gid` | string | 불변 ID |
| `sourceGid` / `targetGid` | string | 관계 대상 |
| `type` | enum | `USES`·`DECIDES`·`DOCUMENTS`·`ABOUT`·`OWNED_BY`·`IMPLEMENTS`·`CALLS`·`IMPORTS`·`REFERENCES`·`SIMILAR_TO` (§5.5) |
| `confidenceTag` / `confidence` | | 노드와 동일 |

---

## 4. API 엔드포인트

### 4.1 워크스페이스

| 메서드 | 경로 | 설명 | 요구사항 |
|---|---|---|---|
| GET | `/workspace` | 워크스페이스 조회 (현재 1개) | §3.1 |
| PATCH | `/workspace` | 워크스페이스 설정 변경 | |
| GET | `/workspace/integration-mode` | 통합 모드 조회 | R-INT-1 |
| PUT | `/workspace/integration-mode` | 통합 모드 변경 | 물리적 통합은 확인 토큰 2단계 (지시 32 D-22) |
| GET | `/workspace/stats` | 통계 (버킷 수·노드 수·스토어 상태) | |

**통계 응답의 최근 인제스트 시각 (지시 129 D-115 개정)**

`GET /workspace/stats` 는 선택 칸 `ingest.lastFinishedAt` (문자열·명세 2.6절 모양)을 싣는다 —
**모든 버킷에서 가장 늦게 끝난 인제스트 잡의 완료 시각**이다. 목업 하단 상태 바의
'마지막 인제스트 \<시각\>' 자리를 채운다. 아직 끝나지 않은 잡(대기·실행 중)은 끝난 시각이
없으므로 보지 않고, 끝난 잡이 하나도 없으면 **그 칸을 싣지 않는다** (빈 문자열도 0 시각도
실리지 않는다 — 없음을 세는 자리에 다른 뜻을 싣지 않는다). 이 값은 전 버킷을 한 번에 모은
조회 하나다 — 버킷마다 따로 조회하지 않는다. 같은 응답에 이 칸을 더하는 것은 기존 세 절
(`buckets`·`stores`·`graph`)의 뜻과 모양을 바꾸지 않는다.

**서버 시작 시 워크스페이스 행 보장 (지시 88 D-74)**

서버는 시작할 때(라우터를 만들기 전, DB 풀이 준비된 직후) 워크스페이스 행이 하나도
없으면 한 행을 만든다 — 이름은 `기본 워크스페이스`, id는 `ws-`+ULID, 통합 모드는
열 기본값(`logical`)을 따른다. 행이 이미 있으면 아무것도 하지 않는다(이름·모드 등
기존 값을 건드리지 않는다). 유일 인덱스(`workspace_single_row`)가 동시에 두 프로세스가
시작해도 한 행만 남긴다(ON CONFLICT DO NOTHING). DB 오류로 실패하면 서버 시작을
멈추고 한 줄 JSON 로그를 남긴다. 워크스페이스 행을 만드는 곳은 저장소 전체에서
`db/seeds/001_workspace.sql` 한 곳뿐이었고 그 파일은 문서·코드·도구가 참조하지 않는
'개발·테스트 환경 전용' 시드였다 — 설치 절차(D4, golang-migrate)만으로는 워크스페이스
행이 없어 버킷 생성 등이 500이 되던 첫 실행 결함을 서버가 스스로 메운다.

**통합 모드 변경 — 물리적 통합은 명시적 확인 필요**

```
PUT /api/v1/workspace/integration-mode
{
  "mode": "physical",              // "logical" | "physical"
  "targetBuckets": ["bkt-...", "bkt-..."],
  "confirmToken": "..."            // 필수: 물리적 통합 시에만
}
```

- **R-INT-2**: 기본값은 `logical`. `physical`는 `confirmToken` 없으면 422.
- **R-INT-3**: 물리적 통합 시 원본 버킷 스토어는 삭제하지 않고 `archived`로 보존.
- 전환은 비동기다. `202 Accepted` + 잡 ID를 반환하고 진행은 §4.7 마이그레이션 API로 폴링한다.
- **확인 토큰 2단계 (지시 32 D-22)**: `confirmToken` 없이 보내면 실행하지 않고
  `422` + 본문 확장 필드에 일회용 `confirmToken`(유효 5분, 서버 메모리, 1회용,
  `sourceBuckets`·`targetBucket` 조합에 묶임)과 미리보기(원본 버킷별 노드·간선 수,
  대상 버킷 이름)를 싣는다. 같은 본문+토큰 재요청 시 실행된다.
  조합 불일치·만료·재사용은 `422`. 물리적 통합은 더 이상 `501`을 내보내지 않는다.
- **응답 코드 (지시 72 D-58 — 핸들러 실측)**: 성공은 `202`(비동기 잡, §4.3 위),
  본문 파싱 실패·`mode` 값 오류는 `400`, 확인 토큰 관련(1차 미리보기·불일치·만료·
  실행기 없음)은 `422`, 그 외는 `500` 이다. 오픈API는 이 코드를 그대로 적었다.
  통합 모드를 조회하는 `GET` 은 `200`·`401`·`500` 이다.
  미리보기 내부 키는 이 연산이 `sources[{bucketId, nodeName, nodeCount}]`를 싣는다 —
  `POST /migration/physical` 은 `sources[{bucketId, nodeCount, edgeCount}]`에
  `targetName`·`targetExists`를 더해 싣는다 (서로 다라서 오픈API의 `preview`는
  두 모양의 합집합이고 공통 키를 `required`로 하지 않는다).

### 4.2 버킷

| 메서드 | 경로 | 설명 | 요구사항 |
|---|---|---|---|
| GET | `/buckets` | 버킷 목록 (순서 포함) — `limit`(기본 50·최대 200)·`cursor`(§2.3) | R-CONF |
| POST | `/buckets` | 버킷 생성 → 새 스토어·프로세스 초기화 | R-BKT-3 |
| PATCH | `/buckets/{bucketId}` | 이름·순서·예외 변경 (스토어 재구축 없음) | R-BKT-1 |
| DELETE | `/buckets/{bucketId}` | 아카이브로 이동 (즉시 삭제 아님) | R-BKT-2 |
| POST | `/buckets/{bucketId}/restore` | 아카이브에서 복원 | R-BKT-4 |
| DELETE | `/buckets/{bucketId}/purge` | 완전 삭제 (별도 확인 절차) | R-BKT-2 |
| GET | `/buckets/{bucketId}/stats` | 노드·엣지·스토어 통계 | |

**통계 응답의 최근 인제스트 시각 (지시 129 D-115 개정)**

`GET /buckets/{bucketId}/stats` 의 `ingest` 절에 선택 칸 `lastFinishedAt` (문자열·명세 2.6절
모양)을 더한다 — **이 버킷에서 가장 늦게 끝난 인제스트 잡의 완료 시각**이다. 목업 화면 02·03 의
'최종 인제스트' 자리를 채운다. 아직 끝나지 않은 잡(대기·실행 중)은 끝난 시각이 없으므로 보지
않고, 끝난 잡이 하나도 없으면 **그 칸을 싣지 않는다** (빈 문자열도 0 시각도 싣지 않는다).
값은 이 버킷의 잡 행만 보는 조회 하나다 — 다른 버킷을 보지 않는다. 기존 세 칸
(`jobCount`·`queuedCount`·`runningCount`)의 뜻과 모양은 그대로다.

**삭제 정책 (Q1 확정)**

```
DELETE /api/v1/buckets/{bucketId}
→ 200 { "id": "bkt-...", "status": "archived", "archivedAt": "..." }
```

- 즉시 삭제하지 않고 `archived` 상태로 전환한다 (R-BKT-2).
- 마크다운 원본(P1)은 어떤 경우에도 자동 삭제되지 않는다.
- 완전 삭제는 `purge` 엔드포인트 + `confirmToken` + 원본 보존 경고 응답.

**완전 삭제 (지시 51 D-40 — 한계 L8 해소)**

```
1차  DELETE /api/v1/buckets/{bucketId}/purge          (본문 없음)
→ 422 + 확장 필드:
  { "confirmToken": "<64자 hex>",
    "expiresAt": "2026-12-28T12:00:00Z",
    "preview": { "bucketName": "리서치", "nodeCount": 12, "linkCount": 5,
                 "notesPreserved": true,
                 "warning": "마크다운 원본은 보존됩니다. 그래프 스토어는 되돌릴 수 없습니다." } }

2차  DELETE /api/v1/buckets/{bucketId}/purge
     { "confirmToken": "<1차 토큰>", "bucketName": "리서치" }
→ 204 (본문 없음)
```

- **새 엔드포인트가 없다** — 위 두 요청이 같은 경로다. 지시 32의 `conftoken`
  방식을 재사용한다(32바이트 무작위, 상수 시간 비교, 1회용, 만료 5분).
  토큰은 **버킷 ID 에 묶인다** — 다른 버킷의 토큰은 거부된다.
- **1차는 아무것도 바꾸지 않는다** — 상태·파일 모두 그대로다.
- **이름 불일치·토큰 불일치·만료·재사용은 `422`** 이고 아무것도 바꾸지 않는다.
- **1차(토큰 없음)의 422 본문은 문제 응답에 확장 멤버 세 개를 싣는다** —
  `confirmToken`·`expiresAt`·`preview`. 오픈API는 이 형태를 `PurgeConfirmProblem`
  스키마로 적는다(지시 71 D-57 — 문제 응답 표준 필드에 위 세 개를 더한 형태, 서버 응답은 그대로).
  위 코드의 `preview` 내부(`bucketName`·`nodeCount`·`linkCount`·`notesPreserved`·`warning`)는
  핸들러 `purgePreview` 구조와 단위 테스트가 고정한 값이다.
  그 세 개는 **필수가 아니다** — 확인 실패(이름 불일치·토큰 불일치·만료·재사용)의 422는
  싣지 않는다(형제 `ConfirmTokenProblem` 과 같은 규칙, 지시 91 D-77).
- **대상 조건** — `state='archived'` 인 버킷만 가능하다. 활성(`active`)이면 `409`
  ("먼저 아카이브하세요"). 그 버킷이 마이그레이션의 소스·대상으로 묶여 있거나
  마이그레이션이 진행 중이면 `409 migration-in-progress` 다.
- **멱등 (지시 91 D-77, §2.5)** — 대상이 없거나 이미 완전 삭제됐으면(`state='purged'`)
  확인 토큰을 묻지 않고 **`204`** 를 낸다. 지울 것이 없으므로 확인할 것도 없다.
  이 경로는 아무것도 바꾸지 않는다 — 파일 이동도 알림 발행도 상태 변경도 없다
  (알림이 두 번 나가면 안 되므로). 그 결과 이 연산은 `404` 를 내지 않는다.
- **실행 내용 (되돌릴 여지를 남긴다)** — 순서는 ① 파일 보관 이동 → ② DB 갱신이다.
  1. 스토어 파일 `{bucketId}.rl` 과 링크 기록 파일 `{bucketId}.md` 를
     스토어 폴더 아래 보관 폴더 `purged/{bucketId}-{YYYYMMDDTHHMMSS}/` 로 **옮긴다**
     (`os.Rename`). 마크다운 노트·업로드 원본은 **손대지 않는다** (R-BKT-2).
  2. `bucket.state='purged'`, `purged_at=now()`, `archived_at=NULL` 로 바꾼다.
     (`bucket_archive_coherent` 제약이 `archived` 상태가 아닌 행의
     `archived_at` 을 금지하므로 비운다.)
  3. 파일 이동이 실패하면 DB를 건드리지 않는다. DB 갱신이 실패하면
     파일을 원위치로 되돌린다.
- **파일을 지우는 코드는 없다** — 이 기능 어디에도 `os.Remove`·`RemoveAll` 계열
  호출이 없다(테스트로 정적·실행 양쪽에서 확인한다).
  **보관 폴더를 비우는 작업은 사용자가 직접 수행한다.**
- 알림: 실행 성공 뒤 `bucket.purged:{bucketId}` (`info`) 1건을 발행한다.
- `purged` 버킷은 목록·검색·백링크 조회·통계·태그 재계산·재구축·백업 대상에서
  빠진다. 그 버킷을 가리키는 크로스 버킷 링크는 `dangling: true` 로 표시된다(v0.61).

**버킷 생성 (R-BKT-3)**

```
POST /api/v1/buckets
{ "name": "리서치", "ingestMode": "semi-auto" }
→ 201 { "id": "bkt-...", "name": "리서치", "ingestMode": "semi-auto", "kind": "knowledge", "sortOrder": 0, "state": "active", "createdAt": "..." }
```

> 지시 56 W2: 스토어 파일 경로는 어떤 응답에도 싣지 않는다 — 서버 정보다.
> 경로는 조립에 주입된 루트와 버킷 ID로 정해지므로 클라이언트가 알 필요가 없다.

생성 시 버킷당 새 스토어 = 새 프로세스가 초기화된다. 실패하면 롤백하고 500을 반환한다.

### 4.3 검색 (통합 검색 파사드)

| 메서드 | 경로 | 설명 | 요구사항 |
|---|---|---|---|
| GET | `/search` | 통합 검색 (파사드 fan-out + 병합) — `limit`(기본 50·최대 200)·`cursor`(§2.3). 순서: 점수 내림차순·동점이면 `gid` 오름차순 (지시 101 D-87) | R-SEA-1/2/5 |
| POST | `/search` | 조건이 복잡한 검색 | R-SEA-5 |
| GET | `/search/suggest` | 자동완성 | |

**쿼리 파라미터**

| 파라미터 | 타입 | 설명 |
|---|---|---|
| `q` | string | 검색어 |
| `buckets` | string[] | 버킷 필터 (전역 기본, Q4) |
| `confidence` | enum | `all` \| `extracted` \| `inferred` (기본: AMBIGUOUS 제외) |
| `types` | string[] | 노드 유형 |
| `tags` | string[] | 태그 필터 (R-TAG-4) |
| `limit` | integer | 기본 50 |

**응답**

```json
{
  "items": [
    {
      "gid": "ws1:personal:node-0042",
      "label": "스토어 분할 규칙",
      "type": "Decision",
      "bucketId": "bkt-...",
      "bucketName": "개인 노트",
      "confidenceTag": "EXTRACTED",
      "confidence": 1.0,
      "score": 0.94,
      "source": "아키텍처 결정록.md#L12",
      "excerpt": "프로젝트(버킷)당 Relate 스토어는 1개로 고정…"
    }
  ],
  "nextCursor": null,
  "hasMore": false,
  "meta": {
    "storesQueried": 3,
    "tookMs": 42,
    "excludedAmbiguous": 12,
    "transitioning": false,
    "transitionMigrationId": null
  }
}
```

- **R-SEA-2**: `score`는 신뢰도·최신성·버킷 우선순위 가중치로 재정렬된다.
- **R-SEA-4**: `confidenceTag=AMBIGUOUS`는 기본 결과에서 제외되고 `excludedAmbiguous`로 카운트된다.
  검수는 §4.6 검수 큐에서 한다.
- 전환 중에는 `meta.transitioning = true`이고 결과를 부분 반환할 수 있다 (R-INT-4).
- `meta.transitionMigrationId`: 진행 중(pending·running) 마이그레이션이 있으면 그 id(여럿이면
  가장 먼저 만들어진 것), 없으면 `null`이다. `transitioning`이 `true`일 때만 값이 있다 (지시 284 —
  화면 25 전환 띠가 진행 화면으로 이어 주기 위한 값).

### 4.4 노드 · 그래프 조회 (소비 계층)

| 메서드 | 경로 | 설명 | 요구사항 |
|---|---|---|---|
| GET | `/nodes/{gid}` | 노드 상세 | R-ID-1 |
| GET | `/nodes/{gid}/context` | 원문 맥락 (검수 컨텍스트) | 화면 22 |
| GET | `/nodes/{gid}/backlinks` | 역링크 — `limit`(기본 50·최대 200, 순서 정렬이 없어 커서 없음)(§2.3) | 화면 27 |
| GET | `/nodes/{gid}/links` | 나가는 링크 — `limit`(기본 50·최대 200, 순서 정렬이 없어 커서 없음)(§2.3) | |
| POST | `/nodes/{gid}/links` | 수동 링크 생성 | Q5 |
| GET | `/graph/explore` | 그래프 탐색 (노드·엣지 서브그래프) — `meta`에 `truncated`(불리언)가 있다: 조회한 스토어 가운데 하나라도 받은 노드 수가 스토어 조회 창(기본 5000)에 닿았으면 `true` — 그 버킷의 뒤쪽 노드가 빠졌을 수 있다 | R-VIS-1 |
| GET | `/graph/neighbors` | 인접 노드 (깊이 1 — 크로스 버킷은 1단계만) — `limit`(기본 50·최대 200, 순서 정렬이 없어 커서 없음)(§2.3) | R-VIS-1 |
| GET | `/graph/report` | 그래프 리포트 데이터 — meta에 `edgeTotal`(계산에 쓴 간선 수·정수)·`communityCount`(계산된 커뮤니티 수·정수)·`orphanCount`(간선이 하나도 닿지 않는 노드 수·정수)가 있다. 셋 다 리포트가 읽은 범위 안에서 센 값이다 (리포트는 버킷당 노드를 최대 200개까지만 읽는다 — 간선은 상한 없이 모은다). 단 `nodeTotal` 은 리포트의 노드 수는 워크스페이스 전체 합계다 (개요와 같은 집계 — 지시 431) | R-VIS-5 |
| GET | `/graph/communities` | 커뮤니티(서브시스템) 목록 — `limit`(기본 50·최대 200)·`cursor`(§2.3) | R-VIS-2 |
| GET | `/wiki/pages` | 위키 페이지 목록 — `limit`(기본 50·최대 200)·`cursor`(§2.3) — 항목에 `communityId` 가 있다: 페이지가 만들어진 근거 — 커뮤니티 페이지는 "c" + 번호(예: c3), 개념 페이지는 대표 노드의 gid, 값이 없으면 null | R-VIS-3 |
| GET | `/wiki/pages/{slug}` | 위키 페이지 본문 — `communityId` 를 싣는다(목록과 같은 뜻 — 페이지가 만들어진 근거, 값이 없으면 null) | R-VIS-3 |
| POST | `/wiki/generate` | 위키 생성 파이프라인 실행 (F9) | R-VIS-3 |
| GET | `/code/symbols/{gid}/calls` | 호출 체인 | R-VIS-4 |
| GET | `/code/symbols/{gid}/impact` | blast radius | R-VIS-4 |

없는 `gid`에는 노드 상세(`GET /nodes/{gid}`)와 원문 확장 컨텍스트(`GET /nodes/{gid}/context`)
모두 `404`(문서 문제 응답)를 낸다 — 지시 71 D-57에서 오픈API에 넣었다.

노드 상세(`GET /nodes/{gid}`)는 `createdAt`(문자열 또는 `null`)을 싣는다(지시 217 —
요구사항 239행 `created_at` 속성). 값은 노드가 그래프에 적재된 시각(ISO 형식)으로
스토어에 든 글자 그대로다. 적재 당시 이 속성이 없던 옛 노드는 `null`이고 키는 항상 싣는다.

**원문 확장 컨텍스트 (지시 44 D-37, 지시 46)**

`GET /nodes/{gid}/context`는 검수(화면 22)를 위해 발췌뿐 아니라 원본 앞뒤 문맥까지 돌려준다.

```json
{
  "gid": "ws01:bkt-a:01J…",
  "source": "01J…/아키텍처-결정서.md",
  "excerpt": "통합 모드는 사용자가 선택하며, 기본값은 논리적 통합이다.",
  "before": "…앞 문맥 최대 600룬",
  "after": "뒤 문맥 최대 600룬…",
  "contextAvailable": true,
  "reason": "",
  "truncatedBefore": true,
  "truncatedAfter": false
}
```

- **원본은 노드의 `source`로만 찾는다** — 요청은 경로 인자를 받지 않는다(경로 주입 차단).
- 허용 루트는 두 곳뿐이다: 노트 저장 폴더, 업로드 루트(`UPLOAD_ROOT`). 절대 경로화 → 심볼릭 링크 해소 →
  그 아래 **일반 파일**만 읽고, 루트 밖을 가리키면 읽지 않는다.
- 확장자는 `.md`·`.markdown`·`.txt`만, 크기는 5MB 상한, 내용은 유효한 UTF-8만 읽는다.
- 앞뒤는 각 **600룬**(바이트 아님)이다. 그쪽에 원문이 더 남았으면 `truncatedBefore`/`truncatedAfter`가 `true`.
- 발췌 찾기는 연속 공백·줄바꿈을 한 칸으로 보는 정규화 비교를 쓰되 잘라내는 위치는 원문 기준이다.
- 읽거나 찾지 못하면 읽지 않고 `contextAvailable=false` + 고정 문구 `reason`을 준다
  (예: `원본 파일을 찾을 수 없음`, `허용 루트 밖의 파일`, `파일 크기가 5MB 초과`,
  `유효하지 않은 UTF-8`, `허용되지 않는 확장자`, `원본에서 발췌 위치를 찾지 못함`).
- **응답·로그에 원본 절대 경로를 싣지 않는다.** `source`는 루트 기준 상대 참조만 담는다.
- 화면은 텍스트로만 렌더링한다(원문에 HTML이 있어도 태그로 만들지 않는다).

**그래프 탐색 응답 (화면 08 대응)**

```
GET /api/v1/graph/explore?buckets=bkt-a,bkt-b&confidence=all&limit=200&cursor={opaque}
```

```json
{
  "nodes": [ { "gid": "...", "type": "Concept", "label": "...", "confidenceTag": "EXTRACTED", "source": "원본.md", "communityId": "c1" } ],
  "edges": [ { "gid": "...", "sourceGid": "...", "targetGid": "...", "type": "DECIDES" } ],
  "nextCursor": "...",
  "hasMore": true,
  "meta": { "storesQueried": 2, "nodeCount": 200, "edgeCount": 340, "totalNodes": 1649, "truncated": false }
}
```

- 쿼리 인자: `buckets`(쉼표로 구분 — 없으면 전체 버킷), `confidence`(`all` 또는 그 외), `limit`(한 쪽 건수 — 이 엔드포인트의 기본값은 200이고 200을 넘으면 200으로 낮춘다, 상한은 §2.3), `cursor`(선택 — 이전 응답의 `nextCursor`이고 서버가 준 불투명 문자열이며 해석하지 않는다. 없으면 첫 쪽, 지시 245).
- 순서는 `gid` 오름차순이고 쪽은 §2.3 커서 규칙으로 나눈다(지시 245). 같은 조건의 전체 노드 수는 `meta.totalNodes`에 담는다 — `buckets`·`confidence`·외부 참조 제외 조건이 노드 목록과 같다.
- 노드의 `source`는 스토어에 든 원본 참조다 (노드 상세 `GET /nodes/{gid}`와 같은 속성). 노드에 그 속성이 없으면 빈 글자다.
- 엣지는 이번 쪽에 돌려준 노드들 사이의 것만 담는다 — 쪽 밖 노드로 향하는 간선은 제외한다.
- `meta`의 다른 칸: `storesQueried`(조회한 버킷 스토어 수), `nodeCount`(이번 쪽 노드 수), `edgeCount`(이번 쪽 엣지 수).

> 노드의 `communityId`는 선택 필드다 — Louvain 클러스터링 결과(지시 13)의 커뮤니티 번호(`c1`, `c2`, …)를 담는다.
> 클러스터링을 대체한 경우(노드 수 상한 초과)에는 생략될 수 있다. 화면은 이 값으로 커뮤니티 색을 칠한다(R-VIS-1).

> 그래프는 파생물이므로(P1) 이 응답은 캐시 후 재구축 가능해야 한다.
> 뷰어는 필수, 시각적 에디터는 보류(부록 C.3) — 따라서 노드·엣지 **생성/수정 API는 두지 않는다.**
> 예외는 수동 링크 생성(§4.4 POST)뿐이고, 이는 원본 마크다운에 기록되는 방식이다.

**크로스 버킷 링크·이웃 조회 규칙 (지시 37 D-27, 지시 38 F2)**

간선은 소스 버킷 스토어에 두고, 대상이 다른 버킷이면 소스 스토어에
`external=true`인 **외부 참조 노드**(gid만, 라벨 없음)를 만들어 간선을 잇는다.

- `/nodes/{gid}/links` · `/nodes/{gid}/backlinks` · `/graph/neighbors`는
  외부 참조 노드를 **빈 노드로 노출하지 않는다** — 대상 버킷 스토어에서
  라벨·유형·신뢰도를 읽어 채운다. 대상 버킷이 아카이브·삭제됐으면
  링크 조회는 `dangling: true`로 `200`을 돌려준다.
- 백링크는 대상 gid의 버킷 + 아카이브되지 않은 모든 버킷 스토어를 조회한다
  (병렬 동시 4개 제한, 실패한 스토어는 건너뛰고 `meta.storesQueried`·`meta.failedStores`로 알린다).
- **한계: 이웃의 크로스 버킷 확장은 1단계만 한다.** 이웃의 이웃(깊이 2)은
  같은 버킷 안에서만 조회된다. 깊이 2를 크로스 버킷으로 확장하면 버킷 수에
  비례해 조회 횟선이 늘어나므로 이번 범위에서 제외했다.
- 외부 참조 노드는 검색·통계·노드 수·그래프 탐색·태그 규칙·데이터 브라우저에서
  제외된다. 링크 조회 위 세 엔드포인트만 예외로 보여준다.

**빈 버킷 — 인제스트를 한 번도 하지 않은 상태 (지시 56 W1)**

버킷을 만들고 인제스트 전이면 스토어 파일이 아직 없다. 조회를 실패로 부르지 않는다 —
그래프가 빈 상태이지 의존성 문제가 아니므로 `503`(의존성 없음, §2 오류 표)을 쓰지 않는다.

- 노드를 가리키는 조회(`GET /nodes/{gid}`·`/nodes/{gid}/context`)는 없는 노드와 같은
  **`404 node-not-found`** 이다.
- 그래프·간선·검색·통계·리포트 조회는 **`200` + 빈 결과** 다 (노드·간선 0건,
  버킷 통계는 `graph.available=false`).
- 조회는 스토어 파일을 ** 만들지 않는다** — 없으면 중간에 멈춘다. 없던 파일이 생기면
  그 폴더를 정리하는 쪽이 깨지고 검색·통계가 활성 버킷 수만큼 파일을 늘린다.
- **응답에 스토어 폴더 경로를 싣지 않는다** (지시 56 W2) — 경로는 서버 정보다.
  필요한 경우 로그에만 남긴다. `GET /stores/{bucketId}` 응답의 `storePath` 칸은 제거했다.

**수동 링크 생성 — 기록 후 즉시 그래프 반영 (지시 36 A2)**

`POST /nodes/{gid}/links` 는 링크 기록 파일(`ws-local/links/{버킷ID}.md`)에 기록한 뒤
**같은 요청 안에서** 그래프에 간선을 삽입한다. 순서는 원본(파일) 먼저, 그래프 나중이다.

- 간선 속성: 유형(요청 `linkType`, 생략 시 `LINKS_TO`), 신뢰도 태그 `EXTRACTED`,
  신뢰도 1.0, 출처 `manual`, 생성 시각. 지시 32의 간선 쓰기(MERGE 멱등, 값은 `--param`)를 재사용한다.
- 요청 본문(지시 109 D-95): `targetGid`(필수 — 링크 대상 노드, 없으면 `400`),
  `linkType`(선택), `note`(선택). 경로의 `{gid}` 는 출발 노드다.
- 소스·대상 노드가 그래프에 없으면 `404` + 파일에 아무것도 쓰지 않는다 (없는 대상을 가리키는 링크 금지).
- 같은 소스·대상·유형이 이미 기록돼 있으면 `409` (지시 35).
- 그래프 반영에 실패하면 **파일 기록은 유지**하고 `502` +
  `detail: "기록은 저장됨, 그래프 반영 실패 — 스토어 재구축으로 반영됨"` —
  스토어 재구축 시 링크 기록 파일에서 간선을 다시 넣으므로 최종적으로 수렴한다.
- 링크 기록 파일의 줄 형식: `- 링크: {소스} → {대상} ({유형}) [{시각}] — {노트}`.
  구버전(시각 없음)도 함께 읽는다. 깨진 줄은 건너뛰고 `skippedLinks`로 센다 (삭제·덮어쓰기 금지 — 덧붙이기만).
- 재구축(`POST /stores/rebuild`)은 미리보기 노드 → 검수 승인 반영 뒤
  링크 기록 파일의 수동 링크를 다시 넣는다 (지시 36 A3). 응답에 `links`(다시 넣은 수)가 포함된다.
- 백업(§4.10)에 링크 기록 파일(`links/`)이 포함되고 복원 시 함께 복원된다 (지시 36 A4).
  물리적 통합(§4.7)은 원본 버킷들의 링크 기록을 대상 버킷 기록 파일로 이어붙인다 (지시 36 A5).

**위키 생성 파이프라인 (F9, R-VIS-3)**

```
POST /api/v1/wiki/generate
{ "bucketId": "bkt-..." }
→ 200 { "generated": 3, "pages": ["..."], "meta": { "note": "..." } }
```

- 그래프에서 마크다운 위키를 생성한다: 커뮤니티 단위 페이지 + 개념 페이지 구조.
- 커뮤니티 단위는 Louvain 모듈러리티 클러스터링 결과다(지시 13): 노드 ID 목록과 무방향 간선 목록을 받아 결정적으로 커뮤니티로 나눈다.
  커뮤니티 번호는 크기 내림차순, 동률이면 가장 작은 gid 순. 노드 수 상한(20000) 초과 시에는 기존 유형 분포 방식으로 대체한다.
- 위키는 파생물(P1) — 직접 편집하지 않고 원본 노트에서 수정한다.
- 위키 내부 링크는 gid 참조로 해석한다(R-ID-1). 그래프 갱신 시 자동 재생성된다.
  - **자동 재생성 (v0.12)**: 버킷의 그래프 내용을 바꾸는 다음 경로에서 해당 버킷의 위키를 비동기로 재생성한다.
    인제스트 커밋(`POST /ingest/jobs/{jobId}/commit`), 검수 승인·수정(`POST /review/items/{gid}/approve`, `.../edit`),
    수동 링크 생성(`POST /nodes/{gid}/links`), 스토어 재구축(`POST /stores/rebuild`).
  - **재생성 중에도 기존 페이지가 보인다 (지시 112 D-98 2번)**: 위키 재생성은 지우기와 넣기를 한 트랜잭션으로 묶는다 —
    조회는 '전부 지워진 중간 상태'를 보지 못하고, 실패하면 기존 페이지가 그대로 남는다.
    재생성은 원래 요청을 지연·실패시키지 않으며(오류는 서버 로그), 같은 버킷에 대한 연이은 요청은 한 번으로 합친다.
    위키 생성 로직은 서버 내부 서비스 함수로 분리돼 있어 수동 생성(본 엔드포인트)과 자동 재생성이 같은 경로를 쓴다.
  - 워커(Python)에서 끝나는 그래프 변경 경로는 없다 — 워커는 검수 큐(`review_item`)까지만 채우고
    실제 그래프 반영(신뢰도 승격)은 서버의 검수 승인에서 일어난다.
- `bucketId` 생략 시 전체 버킷 대상. 기존 페이지는 같은 slug로 갱신(upsert).
- **고아 페이지 정리 (v0.14)**: 생성 성공 시 같은 버킷의 페이지 중 이번 결과의 slug 집합에 없는 행을 삭제한다. 생성 실패·0건이면 정리하지 않는다.
- **노드 전부 읽기 (지시 118 D-104)**: 재생성은 버킷의 노드를 창(기본 5000)만큼씩 끝까지 따라 읽는다 — 200개에서 잘리지 않는다. 따라 읽기 도중 조회가 실패하거나 끊기면 아무것도 지우지 않고 끝낸다(기존 페이지 유지). v0.131의 트랜잭션 묶기는 이 결함의 원인이 아니었다 — 원인은 조회 상한이었다.
- **개념 페이지는 노드마다 하나 (지시 120 D-106)**: 개념 페이지는 노드마다 하나(라벨 중복은 하나 — 같은 라벨이 여럿이면 gid가 가장 작은 노드를 대표), 개수 상한은 없다. 목록은 페이지네이션으로ToJson. 재생성 중 쓰기가 하나라도 실패하면 전체를 되돌리고 기존 페이지를 유지한다.
- **스토어 조회 넷의 따라 읽기 확인 (지시 124 D-110)**: 실제 스토어에 창보다 많은 노드를 넣고 HTTP 의 `nextCursor` 를 끝까지 따라가는 조립 경로 시험이 있다 — 받은 값이 서로 다르고(중복 0), 순서가 위 결정적 순서와 같고, 응답마다 오픈API 스키마 검사를 지난다. 이 시험이 확인한 사실: 창(스토어 조회 건수 한도)이 대상보다 **클 때**는 전부 한 번씩 받고, 창보다 **작을 때**는 위 창 한계대로 잘린다(2.3절). 즉 잘림의 원인은 쪽 나누기가 아니라 스토어 조회 창이다. 제품 동작·엔드포인트·스키마는 바꾸지 않았다.

### 4.5 인제스트

| 메서드 | 경로 | 설명 | 요구사항 |
|---|---|---|---|
| POST | `/buckets/{bucketId}/ingest/repos` | 저장소 연결 + 자동 인제스트 — `Idempotency-Key` 헤더 선택(§2.5) | §5.3 |
| POST | `/buckets/{bucketId}/ingest/documents` | 문서 업로드 (멀티파트) — `Idempotency-Key` 헤더 선택(§2.5) | 화면 21 |
| POST | `/ingest/jobs/{jobId}/preview` | 시맨틱 추출 결과 미리보기 | 화면 21 |
| POST | `/ingest/jobs/{jobId}/commit` | 미리보기 확정 → 적재 | R-ING-1 |
| GET | `/ingest/jobs/{jobId}` | 잡 상태 | |
| GET | `/buckets/{bucketId}/ingest/status` | 인제스트 상태 목록 — `limit`(기본 50·최대 200)·`cursor`(§2.3) | 화면 05 |
| DELETE | `/ingest/jobs/{jobId}` | 잡 취소 | |
| POST | `/ingest/repositories` | 저장소 연결 해제 | |

**서버 재시작 정리 (지시 115 D-101)**

기동 때(요청 받기 전, 마이그레이션 정리와 같은 자리) 인제스트 잡의
running·queued 행을 failed(사유 '서버 재시작으로 중단됨')로 바꾼다.
자동으로 다시 돌리지 않는다 — 업로드 원본은 남아 사용자가 다시 올리면 된다.
preview_ready는 건드리지 않는다. 끊긴 잡마다 실패 알림 1건을 낸다.
단일 서버 프로세스 전제(§3.1 단일 사용자 서버형) — 다른 프로세스가 같은 DB에서
잡을 돌리는 경우는 다루지 않는다. 백업도 같은 자리에서 running·queued를
failed로 바꾸지만 파일·레코드는 보존한다(삭제는 사용자가).

**저장소 연결 입력 검증 (지시 37 — D-28)**

저장소 연결(`POST /buckets/{bucketId}/ingest/repos`)과 연결 해제(`POST /ingest/repositories`)는 동일한 경로 검증 규칙을 따른다:

- **원격 저장소 주소 거부**: 입력에 `://` 또는 `git@`이 포함되면 `422 `unprocessable`` (`원격 저장소 주소는 아직 지원하지 않습니다`). 현재 원격 저장소 가져오기(HTTP 클론·SSH)는 구현되지 않았다.
- **로컬 경로 제한**: 로컬 경로는 환경변수 `REPO_ROOT` 아래에만 존재해야 한다. 경로는 절대 경로화한 뒤 심링크를 해석하고(`EvalSymlinks`) 루트 아래인지 확인한다.
  - `..`로 루트 밖으로 탈출 시도 → `422 `unprocessable`` (`허용되지 않는 경로입니다`)
  - 루트 밖 절대 경로 또는 루트 밖을 가리키는 심링크 → `422 `unprocessable``
  - 존재하지 않는 경로 → `422 `unprocessable`` (`존재하지 않는 경로입니다`)
  - 디렉터리가 아닌 경로 → `422 `unprocessable`` (`디렉터리가 아닙니다`)
- **REPO_ROOT 미설정**: 환경변수가 비어 있으면 모든 입력을 `422 `unprocessable``로 거부 (`저장소 루트 미설정`).
- **저장소 인제스트 ETL (지시 42 — D-34)**: 검증을 통과하면 **잡을 만들고** `202 {jobId, status:"queued", kind:"repository"}`를 반환한다. 워커는 Graphify를 실행하지 않고, 연결 저장소 폴더 안의 사용자가 미리 만든 `{저장소}/graphify-out/graph.json`(가정한 형식 — 실제 Graphify 산출물로 확인하지 않음, networkx node-link JSON)을 표준 라이브러리로 읽어 노드·간선으로 변환한다. 파일 없으면 잡은 `failed` + 사유 `저장소에 Graphify 산출물(graphify-out/graph.json)이 없습니다` (빈 결과 성공 금지). 입력 상한: 파일 50MB·노드 20만 개·간선 100만 개, 심링크 해소 후 루트 밖이면 거부, 저장소의 다른 파일(.env 등)은 읽지 않는다. 원래 id는 노드 속성(`sourceId`)으로 남기지만 노드 적재가 gid 기준 MERGE라 재인제스트 시 자동 중복 제거는 하지 못한다(한계).
  지시 113 D-99 4번 (a): `source_file`이 내장+사용자 제외 패턴에 맞으면 그 노드는 만들지 않고 닿는 간선도 만들지 않으며, 미리보기 조회(`POST /ingest/jobs/{jobId}/preview`)의 `preview.skippedNodes`에 건너뛴 노드 수가 보인다. 패턴은 워커가 설정 `ingestExcludedPatterns`에서 읽어 넘긴다 — 설정을 못 읽으면 내장 패턴만 적용하고 warn 로그 한 줄.
- **보안**: 오류 메시지와 로그에 서버 절대 경로를 노출하지 않는다.

**문서 업로드 — 선별 적재 게이트 (R-ING-1)**

```
POST /api/v1/buckets/{bucketId}/ingest/documents
Content-Type: multipart/form-data
필드: files (반복, 파일마다 하나의 파트)
→ 202 { "jobId": "job-...", "status": "queued", "jobs": [ { "jobId": "job-...", "name": "..." } ], "skipped": [ { "name": "...", "reason": "..." } ] }
```

- **업로드 제한** (보안 가이드 §4.2 경로 순회·§4.5 악성 파일):
  - 허용 확장자: `.md` `.markdown` `.txt` — 그 외 형식은 `skipped`로 배제
  - 파일당 최대 **10MB**, 요청당 최대 **20개** 파일
  - 서버는 파일을 업로드 루트(`UPLOAD_ROOT` 환경변수 또는 저장소 루트 기준 `server/uploads/`) 아래에만 저장하고
    `source_ref`에는 업로드 루트 기준 상대 경로(`{jobId}/{파일명}`)를 저장한다
  - 클라이언트 파일명은 정리한 뒤 사용한다 (지시 56 — 구현 기준): 경로 구분자(`/`·`\`)·제어 문자·공백은 `_`로 치환하고, **확장자의 점(`.md` 등)은 보존**한다. 점까지 지우면 확장자가 사라져 원문 확장 컨텍스트(§4.4)의 확장자 검사를 통과하지 못한다. 연속된 점(`..`)은 `_`로 접혀 경로 순회(`../`)가 남지 않는다.
- 파일 N개를 보내면 잡이 N개 생긴다. 응답의 `jobs[]`에 잡별 `{jobId, name}`이 담기고,
  기존 `jobId`·`status` 필드는 유지한다(`jobId`는 첫 잡 — v0.11).
- 배제 목록은 응답의 `skipped`에 담는다(배제된 파일명과 사유). 빌드 출력·반복 문서는 후속 단계에서 자동 배제된다.
  지시 113 D-99 4번 (b): 내장+사용자 제외 패턴(설정 `ingest.excludedPatterns`)에 파일명이 맞으면 확장자 검사보다 먼저 `skipped`에 사유 **`제외 패턴`**으로 넣는다. 내장 시크릿 패턴(`.env`·`*.pem`·`*secret*` 등 13종 — 보안 규격 §4.4)은 설정으로 끌 수 없다.
- 오류: 형식 불가 `400 validation-failed`, 크기 초과 `413 upload-too-large`, 없는 버킷 `404 bucket-not-found`.
- JSON `{ "path": ... }` 입력은 받지 않는다 — `400 validation-failed` (경로 직접 지정 방식은 제거).
- 시맨틱 추출은 LLM 백엔드 설정을 쓴다. **제공자가 `none`이면 업로드는 `202`로 받고 워커는 메타데이터만 수집한다** — 업로드가 실패하지 않는다(지시 100 D-86). `503 llm-backend-unavailable`은 **요청 안에서 LLM 을 바로 불러야 하는 연산이 설정된 백엔드에 닿지 못할 때만** 낸다. 이 서버에 그런 연산은 없다 — 추출은 전부 워커(자식 프로세스)가 하고, 요청 중에는 백엔드 주소 확인(`GET /settings/llm-backend`, `POST /settings/llm-backend/test`)만 한다(그 확인은 닿지 않으면 `reachable: false`로 답하고 `200`을 낸다). 그래서 이 코드는 §2.4에서 **예약**이다.
- **R-ING-2**: LLM 백엔드는 설정에서 로컬(Ollama) 선택 가능 — §4.10.
- **노드 gid 규칙 (지시 60 D-46)**: 문서·노트 잡의 추출 노드 gid도 **결정적**이다 — 같은 문서를 다시 올리거나 같은 노트를 다시 재색인해도 같은 문장·같은 유형·같은 라벨이면 같은 gid가 나와 MERGE가 중복을 막는다(D-35의 원리를 문서·노트 잡으로 넓힌다). source_id는 `'{kind}\n{원본 식별자}\n{유형}\n{정규화한 라벨}'`이고, 원본 식별자는 노트는 `source_ref` 그대로(`{bucketId}/{noteId}.md`), 문서는 업로드 루트 기준 상대 경로(`{jobId}/{파일명}`)에서 **파일명만** 쓴다(업로드마다 잡 ID가 달라지므로). 정규화한 라벨은 유니코드 NFC·앞뒤 공백 제거·연속 공백 한 칸·casefold 결과다. 한 번의 추출 결과 안에 같은 gid가 둘 이상 나오면 첫 번째만 남긴다(로그에는 건수만). 해시·인코딩은 저장소 ETL의 결정적 gid(make_etl_gid)를 그대로 재사용한다. 이미 무작위 gid로 적재된 기존 노드는 변환·삭제하지 않는다(한계 L11).

**미리보기 → 적재 2단계 (화면 21)**

추출 결과는 즉시 적재하지 않고 미리보기로 검수한 뒤 `commit`한다.
이 단계가 없으면 LLM 추출 오류가 원본 원칙(P1)과 어긋난 파생물을 그대로 만들게 된다.

**커밋 동작 (지시 23 — D-3·D-4·D-5)**

`POST /ingest/jobs/{jobId}/commit`의 세부:

- **순서**: ① 잡이 `preview_ready`인지 확인(아니면 409/404) → ② 미리보기의 gid 전부 `is_gid` 정규식 검사(어긋나면 **400**, 아무것도 쓰지 않음) → ③ 그래프에 노드 적재 → ④ DB 트랜잭션(AMBIGUOUS 노드 검수 큐 삽입 + 잡 `committed`) → ⑤ 위키 트리거.
- **선택 적재 (지시 41 D-33)**: 요청 본문에 `{"excludedGids": ["gid1", ...]}`를 받는다. 본문이 없거나 빈 배열이면 위와 같은 전체 적재다. 검증: 각 값은 `is_gid` 형식이고 **그 잡의 미리보기에 실제로 있는 gid**여야 하며(하나라도 없으면 **422**, 아무것도 쓰지 않음), 최대 5000개, 중복은 무시한다. 전부 제외해 적재할 노드가 0이면 **422**. 제외한 노드는 그래프에도 검수 큐에도 넣지 않는다(미리보기에 간선이 있으면 그 간선도 넣지 않는다). 제외한 목록은 잡 행의 기존 `preview` JSON 열에 `excludedGids`로 함께 저장한다(열 추가 금지) — 재구축(§4.8)이 이 목록을 읽어 제외한 노드를 되살리지 않는다.
- **노드 0건 거부 (지시 432 D3)**: 만들어질 노드가 0건인 묶음은 아무것도 쓰지 않고 **422**다 (스토어 파일 없는 빈 버킷·깨진 스토어 행 방지). 세부 내용: «적재할 노드가 없습니다. 파일 내용이나 추출 설정을 확인하세요.»
- **그래프 적재**: 미리보기 노드를 Relate 스토어에 `MERGE`로 적재한다 — 같은 gid로 두 번 불러도 노드 하나(멱등). 값은 `--param`으로 넘긴다. 미리보기에 `edges`가 있으면(지시 42 D-34 — 저장소 ETL이 채움) 간선도 같은 방식으로 넣고(`graphstore.UpsertEdges`), 없으면 노드만 넣는다. 제외한 노드를 끝으로 가진 간선은 넣지 않는다(문서 잡은 간선이 없어 기존 동작 그대로). 재구축(§4.8)도 간선을 다시 넣는다.
- **검수 큐**: **AMBIGUOUS 노드만** 올린다(R-SEA-4 — 신뢰도 낮은 노드는 검수 큐로 분리). `target_kind`은 `node`, `promoted_tag`는 스키마 기본(`EXTRACTED`).
- **스토어 초기화**: 커밋 전에 버킷 스토어가 없으면 만든다. 버킷 생성 시에도 같은 함수로 스토어 행을 함께 만든다(스토어 생성 실패 시 버킷 생성도 실패).
- **실패 처리**: ③(그래프 적재)이 실패하면 잡은 `preview_ready` 그대로 두고 502/500 문제 응답. ④가 실패해도 ③은 멱등이므로 다시 커밋하면 된다.
- **응답**: 명세에 본문 정의가 없으므로 **204 No Content**를 유지한다.

### 4.6 검수 큐

| 메서드 | 경로 | 설명 | 요구사항 |
|---|---|---|---|
| GET | `/review/queue` | 검수 대상 목록 — `limit`(기본 50·최대 200)·`cursor`(§2.3). 항목마다 `label`(노드 이름)·`confidenceTag`(지금 신뢰도 표기)를 싣는다 — 그래프에서 못 읽으면 `null` | R-SEA-4 |
| GET | `/review/queue/stats` | 큐 통계 (임계 초과 여부) | R-NTF-1 |
| POST | `/review/items/{gid}/approve` | 승인 → EXTRACTED 승격 | F6 |
| POST | `/review/items/{gid}/reject` | 거부 → 큐 제외 (원본 보존) | F6 |
| POST | `/review/items/{gid}/edit` | 신뢰도·유형 수정 후 승인 | F6 |

```
POST /api/v1/review/items/{gid}/approve
→ 200 { "gid": "...", "confidenceTag": "EXTRACTED", "confidence": 1.0 }
```

- 승인 시 `INFERRED`/`AMBIGUOUS` → `EXTRACTED`로 승격되고 신뢰도가 갱된다.
- 거부는 큐에서만 제외하며 원본 데이터는 보존한다 (F6).
- 검수는 웹 전용이다 (R-APP-2: 원문 대조가 필요해 넓은 화면이 요구됨).
- **502**: 그래프 반영이 실패하면 항목은 `pending` 상태로 롤백되고 502 문제 응답을 받는다
  (지시 25 — 거짓 성공 제거, 재시도 가능).

**판정 뒤 노드 상태 (지시 69 D-55)** — 판정의 효과는 큐가 아니라 노드에서 확인한다.
`GET /nodes/{gid}` 기준으로 고정한다: 편집 승인은 `confidenceTag`=`EXTRACTED`·`confidence`=0.9로
갱신되고(200), 거부는 노드가 살아 남고(200) 태그·신뢰도가 판정 전 값 그대로다.
승인 단독 경로는 `confidence`=1.0으로 승격하고, 흐름 A가 승인 뒤 노드 상세까지 확인한다.
이미 판정된 항목에 편집·거부를 다시 보내면 `409`이고, 없는 gid에 거부를 보내면 `404`다.
통합 테스트 `TestE2EFlowDReview`가 이 네 가지를 단언한다.

**오류 응답 코드 (지시 70 D-56)** — 핸들러가 실제로 내는 코드만 적는다. 본문은 모두
`application/problem+json`(공통 문제 응답)이고 새 스키마를 만들지 않았다.

| 연산 | 성공 | 오류 코드 |
|---|---|---|
| `POST /review/items/{gid}/approve` | 200 | 400 없음 · 404 없는 항목 · 409 이미 판정됨 · 500 내부 오류 · 502 그래프 반영 실패 |
| `POST /review/items/{gid}/reject` | 204 | 404 없는 항목 · 409 이미 판정됨 · 500 내부 오류 |
| `POST /review/items/{gid}/edit` | 200 | 400 잘못된 본문·태그 없음·태그 값 오류·신뢰도 0~1 범위 밖 · 404 없는 항목 · 409 이미 판정됨 · 500 내부 오류 · 502 그래프 반영 실패 |

승인·거부·편집 모두 `401`(인증 실패)을 낼 수 있고 표에 따로 적지 않았다. 계약 검사가
통합 테스트가 받은 코드 중 문서에 없는 것을 집계하며, 검수 연산 3개는 그 코드를 받으면
실패시킨다 (나머지 연산은 목록으로만 남긴다).

### 4.7 통합 모드 마이그레이션

| 메서드 | 경로 | 설명 | 요구사항 |
|---|---|---|---|
| POST | `/migration/physical` | 논리 → 물리 (버킷 병합) — `Idempotency-Key` 헤더 선택(§2.5) | R-MIG-1 |
| POST | `/migration/restore-logical` | 물리 → 논리 (스냅샷 복원) — `Idempotency-Key` 헤더 선택(§2.5) | R-MIG-1 |
| GET | `/migration/{migrationId}` | 진행 상태 | R-INT-4 |
| GET | `/migration/snapshots` | 스냅샷 목록 — `limit`(기본 50·최대 200)·`cursor`(§2.3) | R-INT-3 |

```
POST /api/v1/migration/physical
{ "sourceBuckets": ["bkt-a", "bkt-b"], "targetBucket": "bkt-merged", "confirmToken": "..." }
→ 202 { "migrationId": "mig-...", "status": "running", "steps": [...] }
```

- **R-MIG-1**: gid 보존, 관계 재바인딩, 병합 시점 스냅샷 생성.
- **R-INT-3**: 원본 스토어는 `archived`로 보존, 삭제하지 않는다.
- 진행 중에는 검색이 `transitioning` 상태로 표시된다 (R-INT-4).

**확인 토큰 2단계 (지시 32 D-22)**

물리적 통합(`POST /migration/physical`)과 물리→논리 복원(`POST /migration/restore-logical`)은
모두 확인 토큰 2단계를 쓴다. `PUT /workspace/integration-mode`의 물리적 통합도 같은 토큰
저장소를 사용하고 내부적으로 같은 실행기를 호출한다 (`202` + 잡 ID).

1. **1차 (토큰 없음)**: 실행하지 않고 `422` 문제 응답 — 본문 확장 필드에
   일회용 `confirmToken`(유효 5분, 서버 메모리, 1회용, `sourceBuckets`·`targetBucket`
   조합에 묶임)과 미리보기(원본 버킷별 노드·간선 수, 대상 버킷 이름)를 싣는다.
   이 시점에는 마이그레이션 행이 생성되지 않는다.
2. **2차 (같은 본문 + 토큰)**: 토큰을 검증·소진한 뒤 실행 — `202` + 마이그레이션 ID,
   백그라운드 실행기 시작. 조합 불일치·만료·재사용은 `422`.

**응답 코드 (지시 72 D-58 — 핸들러 실측, 세 연산 모두 확인 토큰 2단계를 쓴다)**

| 연산 | 성공 | 오류 코드 |
|---|---|---|
| `POST /migration/physical` | 202 | 400 본문 파싱 실패·소스 2개 미만 · 404 없는 소스 버킷 · 409 진행 중 마이그레이션·원본 스토어 실행 중 · 422 확인 토큰(1차 미리보기·불일치·만료)·통합 예외 버킷 · 500 내부 오류 |
| `POST /migration/restore-logical` | 202 | 400 본문 파싱 실패·`migrationId` 없음 · 404 없는 마이그레이션 · 409 완료되지 않은 잡·진행 중 잡 있음 · 422 확인 토큰(1차 미리보기·불일치·만료)·스냅샷 없음 · 500 내부 오류 |
| `GET /migration/{migrationId}` | 200 | 404 없는 마이그레이션 · 500 내부 오류 |

세 연산 모두 `401`(인증 실패)을 낼 수 있고 표에 따로 적지 않았다. 오픈API는 이 표와
같고, 1차 `422` 본문은 `ConfirmTokenProblem` 스키마를 참조한다 — 문제 응답 표준 필드에
`confirmToken`·`expiresIn`(항상 300)·`preview`를 더한 형태다. 확장 멤버는 `required`가
아니다: 2차의 토큰 불일치·만료는 표준 필드만 싣기 때문이다. 토큰을 실제로 소진해
실행하는 2차 요청은 통합 테스트가 부르지 않는다(통합 모드를 실제로 바꾼다) — 1차와
거부 경로만 흐름 E가 단언한다.

대상 버킷: `PUT /workspace/integration-mode` 의 `targetBuckets` 는 병합할 원본 버킷 목록이다.
이 경로의 대상은 항상 첫 원본 버킷 이름 + `-merged`로 새로 만드는 버킷이다(지시 480).
`POST /migration/physical` 은 요청에 대상 버킷이 있으면 그것, 없으면 같은 규칙으로 새 버킷을 만든다.
스토어 파일이 아직 없는 버킷은 노드·간선 0건으로 본다.

**논리 → 물리 6단계 (지시 32 D-23)** — 각 단계마다 `migration.steps`·`state`를 DB에 기록한다.

| 단계 | 이름 | 내용 |
|---|---|---|
| ① | `validate` | 원본 2개 이상·존재·아카이브 아님·통합 예외 아님 아니면 `422`, 원본 스토어 실행 중 `409`, 진행 중 마이그레이션 `409` |
| ② | `snapshot` | 백업 실행기로 스냅샷 생성 후 `succeeded` 확인, `snapshot_backup_id` 연결 (실패 시 `failed`·무변경) |
| ③ | `prepare-target` | 대상 스토어 준비 (없으면 생성, 있으면 비어 있어야 — 노드 있으면 `422`) |
| ④ | `copy-graph` | 원본 스토어마다 노드를 읽어 대상에 Upsert (gid 보존), 간선은 양 끝 gid로 재바인딩. 복사되는 속성은 라벨·유형·발췌·출처·신뢰도 표기·신뢰도·생성 시각 전부다(지시 48 K1) — 검수 승인으로 바뀐 신뢰도 표기도 대상에 그대로 간다. `n.bucketId`는 대상 버킷 ID로 바뀐다(노드가 사는 스토어 = 그 버킷) |
| ⑤ | `verify-integrity` | gid 집합 합집합 일치·간선 수 일치·중복 0 확인 (어긋나면 `failed` + 대상 스토어 `.failed-{시각}` 보관, 삭제 금지) |
| ⑥ | `finalize` | 원본 버킷 `archived`, 스토어 파일 그대로, `integration_mode='physical'`, 마이그레이션 `succeeded`, 알림 |

**물리 → 논리 복원 (지시 32 D-24)** — `POST /migration/restore-logical`.
스냅샷에서 원본 버킷 스토어를 복원하고, 원본 `active`·대상 `archived`·모드 `logical`로 되돌린다.
병합 이후 대상 버킷에만 추가된 노드는 원본으로 돌아가지 않는다 — 미리보기에
"병합 이후 추가된 노드는 대상 버킷 아카이브에만 남습니다"를 싣는다.

**한계 (지시 32)**
- 논리 → 물리(D-23)는 완성되었다. 물리 → 논리(D-24)도 스냅샷 복원 기반이다.
- `tag_assignment`·`review_item`은 gid로 연결되므로 미변경이다.
- `review_item`의 원본 버킷 ID는 복원 후에도 잔존할 수 있다 (한계 — 문서화).

**오류**
- `422`: 확인 토큰 없음·유효하지 않음 (확장 필드 `confirmToken` + 미리보기).
- `409`: 원본 스토어 실행 중·진행 중 마이그레이션 존재.
- `404`: 없는 버킷·마이그레이션.

### 4.8 스토어 관리

| 메서드 | 경로 | 설명 | 요구사항 |
|---|---|---|---|
| GET | `/stores` | 스토어 목록 + 프로세스 상태 — `limit`(기본 50·최대 200)·`cursor`(§2.3) | F5 |
| GET | `/stores/{bucketId}` | 스토어 상세 (상태·저장 경로) | 화면 13 |
| POST | `/stores/{bucketId}/start` | 기동 | F5 |
| POST | `/stores/{bucketId}/stop` | 중지 | F5 |
| POST | `/stores/{bucketId}/restart` | 재시작 | F5 |
| POST | `/stores/rebuild` | 그래프 재구축 (파생물, 지시 31) | P1 |

- 스토어 제어는 웹 전용이다 (R-APP-2).
- **기동·중지는 상태 전이다 (지시 38 G2 확정).** relate 는 파일 기반 명령줄 도구라
  상주 리스닝 프로세스가 없고, 쿼리는 호출 때마다 `relate query` 가 스토어 파일을 연다.
  따라서 별도 PID가 없고 `pid` 응답 값은 API 서버 자기 자신의 PID다.
  스키마 제약 `store_running_needs_pid` (`state = 'running'`이면 `pid IS NOT NULL`)
  때문에 스키마 변경 없이 이 값을 비울 수 없으므로 응답 필드는 그대로 두고,
  화면은 프로세스가 없음을 표시한다.
- `rebuild`는 그래프를 다시 만든다. 원본 마크다운(P1)은 건드리지 않는다.
- **재구축은 버킷 단위다** — 경로에 버킷 ID가 없으므로 요청 본문으로 받는다:
  `{ "bucketId": "bkt-..." }`. 없는 버킷은 404, 스토어 실행 중이면 409.
- 절차 (지시 31 D-21): 현재 스토어 파일을 지우지 않고
  `stores/{bucketId}.rl.pre-rebuild-{시각}`으로 이름을 바꿔 보관 →
  그 버킷의 **committed 인제스트 잡 미리보기를 시간순으로 다시 UpsertNodes**
  → 미리보기에 `edges`가 있으면 간선도 다시 UpsertEdges(지시 42 D-34 —
  제외한 노드에 닿는 간선은 넣지 않음) →
  검수 승인(approved) 결과를 반영(노드 신뢰도 태그를 `promoted_tag`로 승격) →
  실패하면 새 파일을 치우고 보관본을 원래 이름으로 되돌린다.
  끝나면 위키 트리거와 태그 재계산을 요청한다.
- 2마디 gid(콜론 1개, v0.45 이전 형식)가 든 옛 미리보기는 건너뛰고 `skippedJobs`로 센다.
- **재구축하면 v0.68 이전에 커밋된 노드의 유형·버킷·발췌가 채워진다** (지시 45 (A)) —
  그 이전 커밋은 미리보기의 유형·발췌를 스토어에 쓰지 않았으므로 재구축 전까지만 보면
  `/nodes/{gid}`의 유형·발췌와 원문 컨텍스트(§4.4)가 비어 있다.
  단 재구축은 **이 버킷의** 잡 미리보기만 다시 읽으므로(`WHERE bucket_id = 이 버킷`),
  물리 병합으로 다른 버킷에서 들어온 노드는 이 버킷 재구축으로 채워지지 않는다 —
  그 노드는 병합 복사가 속성을 그대로 옮긴다(지시 48 K1).
- 보관본(pre-rebuild)은 자동 정리하지 않는다 — 사용자가 직접 지운다.
- **한계**: 검수 수정(edit)으로 바꾼 신뢰도 값은 `review_item`에 남지 않는다 —
  재구축 시에는 태그(`promoted_tag`)만 복원되고 신뢰도는 승인 규칙(1.0)으로 되돌아간다.
- 응답: `200 { bucketId, jobs, nodes, skippedJobs, promoted, links, skippedLinks }`
  (`jobs` 재적재한 잡 수, `nodes` 재적재한 노드 수, `skippedJobs` 건너뛴 잡 수, `promoted` 검수 반영 수,
  `links` 다시 넣은 수동 링크 수(지시 36 A3), `skippedLinks` 링크 기록에서 건너뛴 깨진 줄 수).

### 4.9 태그 · 알림

| 메서드 | 경로 | 설명 | 요구사항 |
|---|---|---|---|
| GET | `/tags` | 태그 목록 (사용 수 usageCount · 수동 부여 수 manualCount · 자동 부여 수 autoCount 포함) — `limit`(기본 50·최대 200)·`cursor`(§2.3) | R-TAG-1 |
| POST | `/tags` | 태그 정의 | R-TAG-1 |
| PATCH | `/tags/{tagId}` | 이름·색 변경 | |
| DELETE | `/tags/{tagId}` | 태그 삭제 (노드 부여는 해제) | R-TAG-3 |
| POST | `/tags/bulk` | 일괄 부여·해제 | R-TAG-5 |
| POST | `/tags/recalculate` | 자동 태그 재계산 | R-TAG-2 |
| GET | `/tags/rules` | 태그 규칙 목록 | R-TAG-2 |
| POST | `/tags/rules` | 태그 규칙 생성 | R-TAG-2 |
| PATCH | `/tags/rules/{ruleId}` | 규칙 이름·표현식·켜짐 부분 수정 | R-TAG-2 |
| DELETE | `/tags/rules/{ruleId}` | 규칙 삭제 (auto 부여는 CASCADE 로 사라짐) | R-TAG-2 |
| GET | `/notifications` | 알림 목록 — `limit`(기본 50·최대 200)·`cursor`(§2.3) | R-NTF-1 |
| GET | `/notifications/unread-count` | 미읽음 수 (내비 배지) | R-NAV-5 |
| POST | `/notifications/{id}/read` | 읽음 처리 | |
| POST | `/notifications/read-all` | 전체 읽음 | |
| POST | `/notifications/rebuild` | 알림 재구축 (파생물 재생성, 지시 31) | R-NTF-3 |
| DELETE | `/notifications/purge` | 보관 기간 경과분 정리 | R-NTF-4 |

**발행 이벤트 (지시 26 D-7)**

알림은 아래 이벤트에서 발행된다. 발행 실패는 본 작업을 실패시키지 않는다 (D-8 — 알림은 파생물).

| 이벤트 | eventKey | severity | targetScreen |
|---|---|---|---|
| 인제스트 커밋 성공 (N1) | `ingest.committed:{jobId}` | `info` | 검수 대기가 1건 이상이면 `/review`, 아니면 `/ingest` |
| 인제스트 잡 실패 (N2) | `ingest.failed:{jobId}` | `action-required` | `/ingest` |
| 백업 성공 (N3) | `backup.succeeded:{backupId}` | `info` | `/backups` |
| 백업 실패 (N3) | `backup.failed:{backupId}` | `action-required` | `/backups` |
| 검수 큐 임계 초과 (N4) | `review.threshold:{버킷ID}:{YYYY-MM-DD}` | `action-required` | `/review` |

- 인제스트 실패 본문은 `error_detail`의 짧은 사유만 싣는다 (접속 문자열·경로 금지).
- 검수 큐 임계는 `GET /review/queue/stats`의 규칙을 재사용한다 (기본 10건). 하루 한 번만 발행 (eventKey에 날짜 포함).
- 마이그레이션 결과·스토어 프로세스 이상 알림은 만들지 않는다 (원천 기능이 미구현).

**태그 규칙 관리 (지시 30 D-18)**

자동 태그 규칙(tag_rule)의 CRUD다. R-TAG-2 "규칙 변경 시 재계산된다"를 완성한다.

| 메서드 | 경로 | 동작 |
|---|---|---|
| GET | `/tags/rules` | 규칙 목록 `{ rules: [{id, name, expression, tagId, enabled, lastRecalculatedAt}] }` |
| POST | `/tags/rules` | 생성 `{name, expression, tagId, enabled?}` → 201 + 규칙 |
| PATCH | `/tags/rules/{ruleId}` | name·expression·enabled 부분 수정 → 200 + 규칙 |
| DELETE | `/tags/rules/{ruleId}` | 삭제 → 204. 그 규칙의 auto 부여는 FK CASCADE 로 사라진다. manual 부여는 불변 |

동작 규칙:

- 생성·수정 시 `expression` 을 §4.9 표현식 문법(D-12)으로 검증한다. 틀리면 **400** —
  문제 응답 `detail` 에 어느 부분이 틀렸는지 싣는다.
- `tagId` 가 없는 태그를 참조하면 **422** (validation-failed — 형식은 맞지만 참조가 잘못됨).
- 이름 중복은 **409** (tag_rule_name_unique).
- 없는 `ruleId` 삭제는 **204** (멱등 — 지시 90 D-76, §2.5).
- id 는 스키마 제약대로 `trr-` + ULID(크록포드 26자).
- 생성·수정·삭제 성공 뒤에는 태그 재계산을 한 번 요청한다 (D-15 트리거 재사용 — 비동기, 실패는 로그만).
- 세션 인증은 다른 변경 엔드포인트와 동일하게 적용된다 (세션 없으면 401).

**태그 자동 규칙 재계산 (지시 28 D-12·D-13)**

`POST /tags/recalculate`는 실제로 자동 태그를 재계산하고 결과를 반환한다.

```json
{
  "ruleCount": 2,
  "recalculated": true,
  "results": [
    { "ruleId": "trr-...", "matched": 3, "added": 2, "removed": 1, "skippedManual": 0 }
  ]
}
```

- 표현식이 틀린 규칙은 그 규칙만 `error`로 표시하고 나머지는 계속한다.
- 각 규칙은 트랜잭션 하나로 처리된다. 끝나면 `last_recalculated_at`이 갱신된다.
- 꺼진 규칙의 기존 auto 부여는 지워진다.
- 같은 `(tag, gid)`에 manual 부여가 있으면 auto를 넣지 않고 `skippedManual`에 센다
  (UNIQUE 충돌 방지 — manual은 절대 건드리지 않는다).

**규칙 표현식 문법 (D-12)**

`필드=값` 조건을 ` AND ` 로 이은 형태다. 필드는 세 개뿐이다:

| 필드 | 의미 | 대조 |
|---|---|---|
| `kind` | 노드 유형 | 완전 일치 |
| `confidenceTag` | `EXTRACTED` \| `INFERRED` \| `AMBIGUOUS` | 완전 일치 |
| `sourcePrefix` | 노드 `source`가 이 값으로 시작 | 접두어 일치 |

예: `kind=concept AND confidenceTag=EXTRACTED`, `sourcePrefix=uploads/`

- 대소문자를 구분한다. 값 양끝 공백은 제거한다.
- 같은 필드 중복, 모르는 필드, 빈 값, `OR`, 괄호, `=` 없음은 오류다.
- **AMBIGUOUS 노드 (D-14)**: 규칙에 `confidenceTag=AMBIGUOUS`가 명시된 경우에만 대상이 된다.
  명시하지 않은 규칙은 AMBIGUOUS 노드에 걸지 않는다 (기본 조회 정책 R-SEA-4).
- 파서는 `server/internal/tagrule` 패키지에 있다 (나중에 넓힐 수 있게 분리).

**재계산 요청 시점 (D-15)**

인제스트 커밋 성공 뒤와 검수 판정 성공 뒤에 재계산을 한 번 요청한다. 위키 트리거와
같은 방식의 비동기·중복 합치기(전역 1건)이고, 실패는 로그만 남긴다 — 태그는 파생물이다.

- **R-TAG-3**: 태그 정의는 버킷 삭제(아카이브)와 무관하게 보존된다.
- **R-TAG-5**: 일괄 작업은 대상 수를 먼저 반환하는 `?dryRun=true`를 지원한다.
- **R-NTF-2**: `severity`는 `action-required` \& `info` 두 값뿐이다.
  완료형(인제스트·백업 완료)은 `info`로만 오고 배지를 붙이지 않는다.

**알림은 파생물이다 (R-NTF-3)**

알림은 그래프와 마찬가지로 파생 데이터다. 유실되면 원본·그래프는 정상이므로
`POST /notifications/rebuild`로 언제든 재구축할 수 있어야 한다. 이 엔드포인트가 없으면
알림 손실이 데이터 손실처럼 보여 재구축 경로가 막힌다.

재구축 (지시 31 D-20) = 원천 테이블을 다시 훑어 지시 26의 이벤트 키와 똑같은 키로
Publish를 다시 호출한다. Publish는 `event_key` 중복이면 건너뛰므로 멱등하다.

- 재구축 대상 원천: 인제스트 잡 `committed` → `ingest.committed:{jobId}`,
  인제스트 잡 `failed` → `ingest.failed:{jobId}`, 백업 `succeeded` → `backup.succeeded:{backupId}`,
  백업 `failed` → `backup.failed:{backupId}`.
- 검수 큐 임계·복원 완료 알림은 원천 기록이 없으므로 재구축 대상이 **아니다**.
- 보관 기간(retentionDays)보다 오래된 원천은 건너뛴다(`skipped`에 포함).
- 기존 알림 행은 지우지 않는다 — 이미 읽은 알림의 읽음 상태가 보존된다.

응답 (지시 31 — 명세 예시의 `202 { jobId, status: queued }`를 개정):

```
POST /api/v1/notifications/rebuild
→ 200 { "scanned": 7, "created": 5, "skipped": 2 }
```

사유: 단일 사용자·소량 데이터라 동기로 처리해도 충분하고, 클라이언트가 결과를
즉시 확인할 수 있다. 비동기 작업 큐를 도입할 이점이 없다 (변경 이력 0.25 참조).

**보관 기간 (R-NTF-4)**

이력 보관 기간은 기본 30일이고 설정에서 조정한다 (§4.10 `settings.notifications.retentionDays`).
경과분 정리는 `DELETE /notifications/purge`다.

알림 항목은 클릭 시 해당 화면으로 이동하는데, 이동 대상은 클라이언트가 해석한다.
서버는 `targetScreen` + `targetParams`만 제공한다.

```json
{
  "id": "ntf-01J8ZK8S4X",
  "severity": "action-required",
  "title": "검수 큐 임계 초과",
  "body": "AMBIGUOUS 11건이 기준(10건)을 넘었습니다. 기본 쿼리에서 제외 중입니다.",
  "targetScreen": "review-queue",
  "targetParams": { "confidence": "AMBIGUOUS" },
  "read": false,
  "createdAt": "2026-12-26T09:14:03Z",
  "expiresAt": "2027-01-25T09:14:03Z"
}
```

### 4.10 설정 · 백업

| 메서드 | 경로 | 설명 | 요구사항 |
|---|---|---|---|
| GET | `/settings` | 전체 설정 조회 | 화면 15 |
| PUT | `/settings` | 설정 변경 | |
| GET | `/settings/llm-backend` | LLM 백엔드 상태 | R-ING-2 |
| POST | `/settings/llm-backend/test` | 연결 테스트 | R-ING-2 |
| GET | `/backups` | 백업 목록 — `limit`(기본 50·최대 200)·`cursor`(§2.3) | 화면 14 |
| POST | `/backups` | 백업 생성 — `Idempotency-Key` 헤더 선택(§2.5) | |
| POST | `/backups/{backupId}/restore` | 복원 | 지시 27 D-11 |
| DELETE | `/backups/{backupId}` | 백업 삭제 | |
| GET | `/backups/archives` | 아카이브 조회 (복원 원본) — `limit`(기본 50·최대 200)·`cursor`(§2.3) | R-BKT-4 |

- 설정은 웹 전용이다 (R-APP-2).
- 백업 목록(`GET /backups`)의 각 항목은 `sizeBytes`(정수 또는 `null`)를 싣는다
  (지시 214 — 화면 14 「크기」 열). 값은 백업이 성공했을 때 기록한 크기다
  (바이트, 백업 폴더 안 일반 파일의 합 — 그래프 스토어(includesGraph 시)·노트·
  업로드·링크 기록 폴더의 일반 파일이며 심볼릭 링크와 매니페스트는 제외,
  출처 `backup.byte_size`). 아직 끝나지 않았거나 실패한 백업은 `null`이다.
  단건(`POST /backups` 202)도 같은 모양이다.
- 백업 대상은 마크다운 원본(P1) + 그래프 스토어 파일이다 (지시 27 D-10).
  기본은 원본(노트·업로드)만 담고, `includeGraph`로 그래프 스토어 파일을 포함한다.
  DB 덤프는 하지 않는다(접속 정보를 다뤄야 하므로 범위 밖).
- 복원은 백업 폴더의 내용을 제자리로 되돌린다 (지시 27 D-11). 현재 파일은 지우지 않고
  `backups/{id}/pre-restore-{시각}/` 보관 폴더로 옮긴 뒤 백업본을 복사하고, 실패하면
  보관해 둔 것을 되돌린다. 대상 스토어가 실행 중이면 409(자동으로 멈추지 않는다).
  매니페스트 해시 불일치면 422. 완료되지 않은 백업 복원도 409.
  백업 뒤에 새로 생긴 파일은 매니페스트에 없으므로 제자리에 남는다 (복원이 지우지 않음).
- 복원 무결성 대조 순서 (지시 122 D-108): 복원은 매니페스트를 읽자마자, 파일별 대조보다
  먼저 **매니페스트 파일 바이트의 SHA-256**을 `backup.content_hash`와 대조한다
  (상수 시간 비교). 다르면 기존 '매니페스트 불일치' 응답(422)으로 거부하고 아무것도
  바꾸지 않는다 — 그래서 백업 안 파일과 매니페스트를 함께 고쳐도 통과할 수 없다.
  백업이 성공으로 끝날 때 같은 UPDATE 문에서 이 해시를 기록한다.
  **해시가 없는 이전 백업**(이 수정 전에 만든 것)은 복원을 막지 않는다 — 막으면
  그때까지 만든 백업이 전부 쓸모없어진다. 대신 파일별 대조만 하고 경고 로그 한 줄을
  남긴다(백업 ID 외 다른 값은 싣지 않는다). `content_hash`는 목록·단건 응답에
  싣지 않는다 (응답 모양을 바꾸지 않음).
- 서버 재시작 정리 (지시 115 D-101): 기동 때 백업의 running·queued 행을
  failed(사유 '서버 재시작으로 중단됨')로 바꾼다. 파일·레코드는 보존하고
  삭제는 사용자가 결정한다 — 끊긴 뒤에는 상태가 failed라 DELETE로 지울 수 있다.
  단일 서버 프로세스 전제(§3.1).

**PUT /settings 요청 본문**

- `GET /settings`가 돌려주는 것과 같은 **중첩 형태**를 받는다. 기존 점 표기 평탄 키
  (`"llmBackend.provider"`)도 계속 받는다.
- 알 수 없는 키, 타입·범위가 틀린 값은 무시하지 않고 **400 validation-failed**를
  돌려준다. 예외: `onboarding.completed` 는 불리언만 받으며 위반은 **422**
  (지시 50 D-39).
- 시드 행이 없는 DB에서도 저장이 유실되지 않도록 저장은 UPSERT다
  (`INSERT … ON CONFLICT (key) DO UPDATE`). 기존 `UPDATE`는 행이 없으면 0행이라
  저장이 조용히 사라졌다.

**온보딩 완료 (`onboarding.completed`, 지시 50 D-39 — 한계 L9 해소)**

```json
GET /settings → { …, "onboarding": { "completed": false } }
PUT  /settings ← { "onboarding": { "completed": true } }
```

- 불리언만 받는다. 그 외(문자열·숫자·`null`·배열)는 `422` 이고 값을 바꾸지 않는다.
- 기본값은 `false`(시드 행). `true → false` 되돌림도 허용한다 — 설정 화면의
  '온보딩 다시 보기'가 이 경로다.
- 판정 규칙(SDD §4.2): 로그인 직후 **완료 + 버킷 수**로 정한다.
  미완료이면서 버킷이 0개일 때만 온보딩으로 보내고, 미완료인데 버킷이 1개 이상이면
  홈으로 보내면서 그 자리에서 `true`로 저장한다(기존 사용자가 끌려가지 않게 — 한 번만).
  설정 조회가 실패하면 홈으로 보낸다(로그인을 막지 않는다).
- 이 값은 서버에만 있다. 브라우저 저장소에 남기지 않는다.

```json
PUT /api/v1/settings
{
  "notifications": { "retentionDays": 45 },
  "search": { "excludeAmbiguous": true },
  "session": { "timeoutMinutes": 30 },
  "llmBackend": { "provider": "ollama", "endpoint": "http://127.0.0.1:11434", "model": "" },
  "onboarding": { "completed": true }
}
```

**GET /settings/llm-backend 응답**

```json
{
  "provider": "ollama",
  "endpoint": "http://127.0.0.1:11434",
  "model": "",
  "configured": true,
  "reachable": true
}
```

- `configured`: 프로바이더와 엔드포인트가 모두 설정되었는지 여부.
- `reachable`: 엔드포인트에 실제 도달 가능한지 여부 — 2초 타임아웃의 HTTP 요청으로
  확인한다. 도달 확인 실패는 `false`다.
- 엔드포인트 URL은 서버 로그에 싣지 않는다.

**엔드포인트 규칙 (지시 20)**

- 허용 스킴: `http`, `https` 만. 그 외(`ftp`, `file` 등)는 저장·호출 모두 거부.
- 호스트가 비어 있으면 거부.
- URL에 사용자정보(`user:pass@`)가 있으면 거부.
- 저장(`PUT /settings`) 시 위반은 400. 호출(상태·시험) 시 위반이면 요청을 보내지
  않고 `reachable=false`.
- 리다이렉트는 추종하지 않는다 — 3xx는 `reachable=false`.
- 프로바이더별 확인 경로:
  - `ollama`: `GET {endpoint}/api/tags`
  - `openai-compatible`: `GET {endpoint}/v1/models` (endpoint가 `/v1`로 끝나면
    `GET {endpoint}/models`)
  - 200이면 `reachable=true`.
- 로컬 LLM(Ollama)이 제품 전제이므로 루프백·사설 대역은 제한하지 않는다
  (대역 제한은 사용자 결정 대기).
- 인증 키는 다루지 않는다 (키 저장은 범위 밖).

**워커의 프로바이더별 동작 (지시 116 D-102)**

- 워커(인제스트 파이프라인)의 추출은 `ollama`와 `openai-compatible`를 처리한다.
  `openai-compatible`는 `POST {endpoint}/v1/chat/completions`를 호출한다
  (endpoint가 이미 `/v1`로 끝나면 덧붙이지 않는다 — 위 확인 경로의 규칙과 같게).
  요청 본문은 `model`·`messages`(system+user, 본문은 ollama와 같은 12000자 한도)·
  `temperature 0.1`·`stream false`이고, 응답은 `choices[0].message.content`를
  기존 추출 파싱에 그대로 넘긴다.
- `openai-compatible`에서 모델 설정(`llmBackendModel`)이 비어 있으면 호출하지
  않고 '모델명이 필요합니다' 오류로 skipped 처리한다 — 기본 모델 `llama3.1`은
  ollama 전용 이름이라 대체하지 않는다.
- **키가 필요한 서비스는 미지원** — 워커는 인증 헤더를 보내지 않는다
  (키 없는 로컬 서버: llama.cpp·LM Studio·vLLM 등). 키 설정은 시크릿 저장이
  따르는 별도 결정이다.
- 워커의 모든 LLM 요청은 서버와 같은 방어(스킴 http·https, 리다이렉트 미추종,
  고정 오류 사유)를 쓴다 — 보안 규격 §4.2 SSRF 행.

**백업 생성 · 복원 응답 (지시 27)**

- `POST /backups` — `202 Accepted` + 백업 레코드. 비동기이므로 진행은 폴링한다.
  백업 범위는 원본 노트 폴더 + 업로드 폴더 + (선택) 그래프 스토어 파일이다.
  담을 것이 하나도 없으면 `failed`로 기록된다.
- `POST /backups/{backupId}/restore` — `202 Accepted` + 복원 결과:

```json
{ "id": "bkp-...", "restoredFiles": 4 }
```

- 복원 오류:

| 상태 | 조건 |
|---|---|
| 404 | 백업 없음 |
| 409 | 완료되지 않은 백업(`succeeded` 아님) 또는 대상 스토어 실행 중 |
| 422 | 매니페스트 없음·해시 불일치(백업 파일 변조) |
| 500 | 기타 실패 |

**설정 스키마 (주요 항목)**

| 경로 | 타입 | 기본값 | 요구사항 |
|---|---|---|---|
| `integrationMode` | `logical` \| `physical` | `logical` | R-INT-2 |
| `llmBackend.provider` | `ollama` \| `openai-compatible` \| `none` | `none` | R-ING-2 |

`PUT /settings` 는 '이번 요청으로 바뀐 뒤의 값'이 `provider=openai-compatible`
이고 `model` 이 빈 값이면 저장하지 않고 `400 validation-failed` 를 돌려준다
(지시 117 D-103 결정 6 — 워커가 처리하지 못하는 조합의 저장을 막는다).
이미 그런 조합이 저장돼 있어도 `GET` 은 그대로 돌려준다.
| `llmBackend.endpoint` | string | — | R-ING-2 |
| `llmBackend.model` | string (1~200자, 제어문자 불가) | `""` (빈 값) | 지시 38 D-31 |
| `notifications.retentionDays` | integer (1~365) | `30` | R-NTF-4 |
| `search.excludeAmbiguous` | boolean | `true` | R-SEA-4 |
| `session.timeoutMinutes` | integer (1~1440 — 지시 112 D-98 1번, 범위 밖 저장은 설정 PUT이 400으로 거절) | `30` | §5 |
| `ingest.excludedPatterns` | string[] (지시 113 D-99 5번 — 항목 50개 이하, 각 항목 앞뒤 공백 뗀 길이 1~200, 제어 문자 없음. 어기면 400 validation-failed) | 빌드 출력·반복 문서 | R-ING-1 |

`llmBackend.model` (지시 38 D-31): 인제스트 시맨틱 추출에 쓸 백엔드 모델명이다.
빈 값이면 백엔드 기본 모델을 쓴다. 설정 테이블이 키-값 구조라 DDL 변경 없이
추가했다(시드 행만 추가). 인제스트 워커가 이 키를 읽어 `LlmClient`에 넘긴다.

### 4.11 노트 (마크다운 원본)

| 메서드 | 경로 | 설명 | 요구사항 |
|---|---|---|---|
| GET | `/notes` | 노트 목록 (버킷 필터·검색) — `limit`(기본 50·최대 200)·`cursor`(§2.3) | 화면 04, P1 |
| GET | `/notes/{noteId}` | 노트 본문 조회 | 화면 04 |
| PUT | `/notes/{noteId}` | 노트 저장 (마크다운) | P1, 화면 04 |
| POST | `/notes` | 새 노트 생성 | 화면 04 |
| POST | `/notes/{noteId}/reindex` | 재색인 (인제스트 잡 생성) | 화면 04 |

- 노트는 마크다운 원본이다 — 원본 원칙(P1): 노트가 원본이고 그래프는 파생물이다.
- 노트 원본은 파일 시스템에 보관한다 (`ws-local/notes/` — `NOTES_ROOT` 로 재정의, §부록 환경변수 표). DB에는 메타데이터만 (**노트 테이블은 없다**).
- 재색인은 인제스트 잡(`kind=note`)을 생성하고 jobId를 반환한다 (202).
- 재색인 잡의 실행은 지시 58 D-44를 따른다: 조립이 정한 노트 루트를 절대 경로로 실행기에 주입하고, 실행기는 워커 환경에 `NOTES_ROOT`를 **항상** 넘긴다 — 서버 환경변수 유무와 무관하게 워커는 서버가 실제로 쓰는 노트 폴더를 본다. 워커 기본값(단독 실행용)도 서버 기본값과 같은 폴더(`server/ws-local/notes`)다.
- 재색인은 인제스트 잡을 만든 뒤 **곧바로 워커를 시작한다** (지시 59 D-45) — 문서 업로드와 같은 방식이다. 조립이 노트 핸들러에 실행기를 연결하고, 실행기가 없으면(조립 없이 쓰는 경우) 잡은 `queued`로 남는다. 아직 끝나지 않은 재색인 잡을 막는 정책은 문서 업로드 쪽에도 없다 — 그대로 새 잡을 만든다.
- 본문 한도 1MiB (D6 — 위키와 동일 정책).
- 노트 삭제는 하지 않는다 — 아카이브 정책은 버킷 삭제와 동일한 절차로 후속 (Q1).
- 요청 본문(지시 109 D-95): 생성(`POST /notes`)은 `bucketId`·`title`(필수, 없으면 `400`)·`body`(선택).
  저장(`PUT /notes/{noteId}`)은 `body` 한 필드다. 필드 이름은 서버 구조체(`body`)를 따르며
  `bodyMarkdown` 은 위키 페이지 응답의 필드다 — 노트 요청이 아니다.

**제목 규칙 (지시 57 D-43)**

노트 테이블이 없으므로 제목은 원본인 본문에서 계산한다 — 목록·조회·생성·저장이 같은 규칙을 쓴다.

1. 본문에서 처음 나오는 **ATX 1단계 제목 줄**(`# ` 로 시작하는 줄, 코드 펜스(``` · `~~~`) 안은 제외)의 글자(앞뒤 공백 제거).
2. 그런 줄이 없으면 본문의 **첫 비어 있지 않은 줄** (최대 80룬).
3. 본문이 비어 있으면 **노트 ID**.

제목 글자의 제어 문자는 제거한다. 목록에서 파일을 읽을 때는 파일당 **앞 64KiB**만 읽는다(1MiB 본문 × 노트 수를 통째로 읽지 않으려고).

생성(`POST /notes`)은 제목을 받아 검증하지만 제목의 원본은 본문이므로 파일을 쓸 때 맞춰 쓴다:
본문이 비어 있으면 `# {title}` 한 줄로 시작하고, 본문이 있는데 1단계 제목 줄이 없으면 맨 앞에
`# {title}` 과 빈 줄을 붙인다. 이미 있으면 본문 그대로 둔다. 저장(`PUT /notes/{noteId}`)은 본문을
그대로 쓰고 응답 `title` 을 위 규칙으로 다시 계산한다 — 제목 줄을 바꾸면 제목이 바뀐다. 목록의
`q` 검색은 이 제목에 대해 동작한다.

**`path` 형식 (지시 57 D-43)**

모든 노트 응답(목록·조회·생성·저장)의 `path` 는 노트 루트 기준 **상대 경로** `{bucketId}/{noteId}.md`
(슬래시 구분)다. 서버 절대 경로와 노트 루트 자체는 응답에 싣지 않는다 — 재색인 잡의 `source_ref`도
이 형식이고 워커가 노트 루트와 조인해 읽는다(루트 밖·심링크는 거부).

**노트 응답 형식**

```json
GET /api/v1/notes/note-01J8ZK4N2R
{
  "id": "note-...",
  "bucketId": "bkt-...",
  "title": "아키텍처 결정록",
  "path": "bkt-01J8ZK4N2R/note-01J8ZK4N2R.md",
  "sizeBytes": 4210,
  "body": "# 아키텍처 결정록\n...",
  "updatedAt": "2026-12-25T10:00:00Z"
}
```

---

## 5. 인증 · 세션

단일 사용자 전제(§1.3)이므로 인증은 단순하다.

| 항목 | 정책 |
|---|---|
| 방식 | 서버 세션 쿠키 (`HttpOnly`, `Secure`, `SameSite=Strict`) |
| 계정 생성 | `POST /api/v1/auth/setup` (최초 1회 — 미설정 상태에서만, 이후 409. 온보딩 1단계, R-AUTH-5) |
| 로그인 | `POST /api/v1/auth/login` (비밀번호 1개 — 연속 실패 잠금 §5.11) |
| 로그아웃 | `POST /api/v1/auth/logout` (설정 화면 세션 섹션 버튼, R-AUTH-7) |
| 비밀번호 변경 | `POST /api/v1/auth/password` (유효한 세션 필요 — 세션 없으면 비밀번호를 대조하기 전에 `401`. 현재 비밀번호 확인 후 교체 — **모든 세션(바꾼 쪽 포함)** 만료, R-AUTH-6. 현재 비밀번호 틀림은 로그인과 같은 연속 실패 계수기에 넣어 잠금 중이면 `429` + `Retry-After`) |
| 현재 세션 | `GET /api/v1/auth/session` — 응답에 `setupRequired`(불리언, 필수)가 있다: 계정(`app_user`)이 하나도 없으면 `true`, 있으면 `false`. 로그인 여부와 무관하게 항상 실린다(지시 125 D-111) |
| 만료 | 미활동 `sessionTimeoutMinutes` 분(기본 30, 설정 화면에서 조정 — 다음 요청부터 적용)와 절대 만료 24시간 중 **먼저 닿는 쪽** (지시 111 D-97) |

- 멀티유저 인증은 §6 보류 범위다. RBAC을 설계하지 않는다.
- **공개 연산 (지시 110 D-96, 지시 111 D-97 개정)**: 인증 라우트 4종(`POST /auth/setup`·
  `POST /auth/login`·`POST /auth/logout`·`GET /auth/session`)은 세션 없이 열린다 —
  오픈API에서 각 연산에 빈 `security: []`로 선언한다. `POST /auth/password` 는
  지시 111 에서 보호 연산이 됐다 — 유효한 세션이 없으면 비밀번호를 대조하기 전에
  `401` 이고, 현재 비밀번호 틀림은 로그인과 같은 잠금 대상이다. 그 외 전부 보호다
  (최상위 `security`로 세션 쿠키 기본 적용). 미들웨어의 공개 경로(`authmw.isPublic`)와
  이 목록이 서로 다르면 조립 경로 시험(인증 훑기)이 실패한다 — 라우터에 연산을 더하면
  인증 훑기가 자동으로 확인한다.
- 계정(비밀번호 해시)은 `app_user` 테이블 행 1개에 보관한다 — 토큰과 같은
  해시-전용 원칙(R-AUTH-3, DB 스키마 §4 app_user·app_session 해시 CHECK).
- **계정 미설정 안내 (지시 125 D-111)**: 계정이 하나도 없는 상태에서 웹 첫 화면을
  열면 로그인 화면에는 계정을 만들 길이 없어서 사용자가 주소창에 경로를 직접 쳐야
  했다(실제로 계정 설정에서 막혔다). 그래서 세션 조회 응답에 `setupRequired` 를
  더했고 웹은 그 값으로 화면을 고른다 — 계정이 없으면 설정 화면으로, 이미 계정이
  있으면(설정 화면에서) 로그인으로 보낸다. 계정 유무는 `POST /auth/setup` 의 `409` 로
  누구나 이미 알 수 있는 정보라 새로 드러나는 것이 없고, 이 연산은 이미 공개 연산이다
  (서버형 단일 사용자·`127.0.0.1` 바인딩 전제). 계정 유무 조회가 실패하면 `500` 을
  내지 않고 `setupRequired=false` 로 답하고 warn 로그를 남긴다 — 로그인 화면이
  죽지 않게 하려고다(로그에 접속 정보는 싣지 않는다). 설정 화면은 실패 시 서버
  problem 응답의 `detail` 을 보여 주고(예: `비밀번호는 8자 이상이어야 합니다.`),
  `detail` 이 없을 때만 일반 문구를 쓴다. 비밀번호 최소 길이(8자) 안내와 버튼
  비활성은 화면 보조다 — 서버 검사는 그대로다. 엔드포인트 수는 87 그대로다.
- 로컬 네트워크 대역 외 접근은 리버스 프록시에서 차단하는 것을 전제로 한다.
  앱은 동일 기기 또는 LAN 한정이라는 전제(§5.10 R-APP-4)를 서버 측에서도 강제해야 한다.
- **호스트·Origin 검사 (지시 62 D-48, 지시 63 D-49, R-AUTH-4)**: 모든 요청에 대해 `Host`·`Origin`
  헤더를 검사한다. 기본 허용 목록은 `localhost`·`127.0.0.1`·`[::1]`(대소문자 무시)이고,
  환경변수 `ALLOWED_HOSTS`(쉼표 구분, 포트 없이)로 더할 수 있다. `Host`가 비었거나
  허용 목록에 없으면, 또는 `Origin`이 있되 같은 목록에 없으면(스킴은 `http`·`https`만)
  `403 host-not-allowed`를 반환한다 — 응답 본문에 요청이 보낸 Host·Origin 값을 싣지
  않는다. 리버스 프록시를 쓰는 경우를 대비한 검사다(루프백 바인딩만으로는 DNS 리바인딩을
  막지 못함). **웹을 `localhost`가 아닌 주소(LAN 주소·프록시 도메인)로 열면 그 호스트
  이름을 `ALLOWED_HOSTS`에 넣어야 한다** — 브라우저의 Origin 헤더가 백엔드까지
  전달되기 때문이다.

### 5.11 로그인 연속 실패 잠금 (지시 100 D-86)

보안 규격 §4.1 '무차별 대입' 완화책이다. 단일 사용자(§1.3)이므로 연속 실패 수를
전역 하나로 센다 — 주소별로 나누지 않는다.

| 항목 | 정책 |
|---|---|
| 세는 것 | 비밀번호 대조 실패(`401`)만 센다. 요청 본문이 형식이 틀린 `400`은 세지 않는다 |
| 잠금 문 | 연속 실패 `n`이 **3 이상**이면 잠금 시간 = `2^(n-3)` 초, 상한 **60초** |
| 잠금 중 응답 | 비밀번호를 검사하지 않고 `429 rate-limited` + `Retry-After` 헤더(남은 초, 올림, 최소 1) |
| 잠금 중 시도 | 연속 실패 수를 **늘리지 않는다** — 잠긴 뒤의 시도가 잠금을 스스로 연장하지 못한다 |
| 성공 | 연속 실패 수를 **0**으로 되돌린다 |
| 재기동 | 서버를 다시 띄우면 초기화된다(메모리에만 둔다 — 테이블을 만들지 않는다) |
| 본문 | 잠금 응답과 일반 `401` 모두 계정 존재 여부가 드러나지 않는다(기존 문구 그대로) |
| 로그 | 실패마다 `warn` 한 줄 — 연속 실패 수와 잠금 초만. 비밀번호·입력값·`Host`는 싣지 않는다 |

연결을 붙잡고 기다리는 방식(`sleep`) 대신 `429`로 답한다 — 명세 §2.4의 `429` 행과
보안 규격의 지수 백오프를 모두 만족하고, 상한이 60초라 본인도 오래 잠기지 않는다.
`Retry-After`는 클라이언트가 다시 시도할 시점을 알려준다(웹은 이 값으로 안내 문구를 만든다).

**비밀번호 변경도 같은 계수기를 쓴다 (지시 111 D-97)**: `POST /auth/password` 의 현재
비밀번호 대조 실패도 이 계수에 오른다 — 로그인 방어(지시 100)을 돌아서 비밀번호를
무제한으로 대입하는 길을 막는다. 잠금 중에는 대조 전에 `429` + `Retry-After` 를 낸다.
이 연산은 더 이상 공개가 아니다 — 유효한 세션이 없으면 비밀번호를 대조하기 전에 `401` 이다.

---

## 6. OpenAPI 구성

### 6.1 작성 원칙

v0.7에서 스프링도크(springdoc)를 제거했다. OpenAPI 문서는 **Go API 서버가 단일 소스로
수동 작성·서빙**한다. Python·Rust는 자체 OpenAPI 문서를 두지 않고, 노출 엔드포인트는
전부 Go API 서버 경유이므로 문서도 Go 한 곳에서 관리한다.

- 문서 형식: OpenAPI 3.1 JSON (`/api/v1/openapi.json`)
- 작성: Go 핸들러와 별도 파일로 유지하거나, 핸들러 어노테이션 주석에서 생성
- 서빙: Go API 서버가 정적/동적으로 반환, 인증 세션 필요
- 프런트 타입 생성은 이 문서를 원천으로 한다 (§7.2)

### 6.2 응답 스키마와 계약 검사

응답 스키마는 **추측이 아니라 실제 응답**으로 채운다 (지시 66 D-52).

- **웹 클라이언트 대조 검사도 스키마와 같은 기준을 쓴다** (지시 80 D-66). 웹은 호출마다
  응답 타입을 손으로 적고 그 타입이 스키마와 어긋나도 아무도 몰랐다. 지시 79가 대조
  테스트를 만들어 어긋남 5건을 뽑았고, 지시 80이 그 전부를 해소하고 검사를 실패 처리로
  올렸다. 판정 기준은 서버가 실제로 보내는 본문이다 — 서버가 안 보낸 필드는 웹에서
  지우거나 선택으로 바꾸고(`GET /nodes/{gid}`의 `bucketName`, 저장소 연결 응답의 `path`,
  노트 생성 응답의 `updatedAt`, 코드 심볼 호출 체인 항목의 `resolution`), 서버가 조건부로
  보내는 필드는 웹 타입을 선택으로 바꾼다(`WikiPageDetail`·`WikiPageItem`의 `bucketId`,
  서버는 빈 값이면 생략). 서버가 항상 보내는데 스키마에 `required`가 없던 한 건은
  스키마를 고쳤다 — 검수 큐 항목 `ReviewItem`의 `confidenceAtSubmit`(서버는 포인터지만
  키를 항상 싣고 값이 없으면 `null`이다). 이 연산은 통합 테스트가 부른다(흐름 A·D의
  검수 큐 조회). 웹 타입을 고친 화면의 테스트는 가짜 응답을 서버 실제에 맞게 정정했다.
  검사는 최상위 속성과 그 안 한 단계(객체·객체 배열 내부)까지 본다.

- 근거: 핸들러의 응답 구조체(JSON 태그)와 통합 테스트가 실제로 받은 본문.
  스키마에는 서버가 실제로 내보내는 필드만 넣고, 없는 필드를 미리 적지 않는다.
- 적용 범위: 통합 테스트가 부르는 연산 전부에 2xx JSON 스키마를 둔다.
  본문을 내보내지 않는 `204`는 스키마 대상이 아니다.
  지시 67에서 2차분(흐름 D)까지 붙여 **부르는 연산 62개 전부에 2xx 스키마**를 가졌다.
  지시 74에서 나머지 본문 있는 연산까지 붙여, 지금은 **본문이 있는 2xx 76개 전부에
  2xx 스키마**를 가졌다 (총 87개 중). 남은 11개는 전부 `204`(본문 없음)라 붙일 것이
  없다 — 아래 '스키마를 붙이지 않은 연산' 표가 그 목록과 같다.
- 같은 모양은 `components.schemas`에 PascalCase로 넣고 `$ref`로 참조한다.
- nullable 필드는 `nullable: true`로 표시한다 (검사기가 이 형태를 읽는다).
- 계약 검사: 통합 테스트의 정리 단계가 호출 기록(메서드·경로·상태·본문)을
  모으고, 그중 2xx JSON 응답 전부를 위 스키마로 검사한다.
  스키마가 없는 연산을 부르면 실패하고, 스키마에 없는 필드·타입 불일치·필수 누락도 실패다.
  실패 문구는 `메서드 경로: 필드 경로 — 사유` 형식이고 값 원문은 80자로 자른다.
- 서버 응답을 바꾸거나 스키마를 느슨하게 만들어 통과시키지 않는다.
  어긋난 것은 서버가 아니라 스키마를 실제에 맞춰 고친다.
- **통합 테스트가 받은 응답 코드는 오픈API에 있어야 한다** (지시 71 D-57 (다)).
  문서 응답 표에 없는 코드를 받으면 실패하고, 문서가 본문 스키마를 적어 둔 4xx·5xx를
  받은 본문을 그 스키마로 검사해 어기면 실패한다. 지시 70에서는 검수 연산 3개만
  실패시키고 나머지는 목록으로 뒀지만, 그 목록을 채웠으므로 지금은 예외 목록이 없고
  모든 연산이 실패 대상이다. 목록으로 숨기는 경로는 만들지 않는다.
  지시 70이 남긴 불일치 두 종은 이렇게 해소했다 — 없는 `gid`의 노드 상세·컨텍스트
  `404`를 문서에 넣었고(§3.4), 완전 삭제 확인 `422`의 확장 멤버를
  `PurgeConfirmProblem` 스키마로 적었다(§4.2). 두 건 모두 서버는 실제 동작이 맞았고
  문서를 실제에 맞췄다.
- **통합 모드·마이그레이션은 확인 토큰 1차 단계까지 검사한다** (지시 72 D-58).
  새 흐름 E(`cmd/studio/e2e_flow_e_test.go`)가 물리 통합 `PUT`·병합 `POST`의 토큰 없는
  요청(`422` + `confirmToken`·`expiresIn`·`preview`), 소스 2개 미만의 `400`, 틀린 토큰의
  `422`, 없는 마이그레이션 ID의 복원·조회 `404`를 부른다. 토큰을 소진해 실행하는 2차
  요청은 부르지 않는다 — 통합 모드를 실제로 바꾸고 다른 테스트의 버킷에 닿는다.
  1차 요청 뒤 통합 모드 값이 그대로인 것도 확인한다(1차는 실행하지 않는다).
  이 경로의 성공 코드는 문서에 `200`으로 남아 있었는데 핸들러는 전부 `202`를 내보냈다
  — 명세 본문(§4.3·§4.7)이 `202`와 같으므로 오픈API를 `202`에 맞췄고 서버는 그대로다.
  1차 `422` 본문은 새 스키마 컴포넌트 `ConfirmTokenProblem`을 참조한다(§4.7).
- **문서 응답 코드는 핸들러 실측으로 정한다** (지시 67 D-53). 핸들러가 `204`만
  내보내는데 문서에 `200`이 남아 있던 연산 12개를 `204`로 정정했다
  (`POST /backups`·`/buckets`·`/nodes/{gid}/links`·`/tags`의 남아 있던 `200` 항목 삭제,
  로그아웃·비밀번호 변경·알림 읽음·검수 거부·태그 수정·태그 삭제·인제스트 잡 취소·인제스트
  커밋·백업 삭제를 `204`로 교체). 근거는 각 핸들러의 `WriteHeader` 호출 지점이며,
  서버 동작은 바뀌지 않았다.
- **문서 자체의 구조도 검사한다** (지시 73 D-59). 위 계약 검사는 서버가 실제로 *낸*
  응답만 보기 때문에, 테스트가 부르지 않는 응답은 아무도 읽지 않는다. 그 사이새
  `202` 세 건에 존재하지 않는 스키마 이름 `job`이 `$ref`로 들어갔고 통합 테스트는
  통과했다. 그래서 서버를 띄우지 않는 단위 테스트
  (`server/internal/openapi/structure_test.go`)로 문서 구조를 네 가지 검사한다:
  1. 모든 `$ref`가 `#/components/schemas/이름` 형식이고 그 이름이 `components.schemas`에 있다.
  2. `2xx` 응답의 본문 형식에 `application/problem+json`이 없다 — 성공이 오류 형식이면 어긋난 것이다.
  3. `4xx`·`5xx` 응답에 본문이 있으면 형식이 `application/problem+json`이다.
  4. `components.schemas`의 모든 스키마가 어딘가에서 참조된다 — 쓰이지 않는 스키마를 두지 않는다.
  검사는 문서 사본에 위반을 주입해 실제로 잡는지도 함께 단언한다(검사를 쓰기만 하고
  타지 않은 채로 "통과"라고 우기지 않기 위해). 위반이 있으면 실패하고 전부 출력한다.
  이 검사가 처음 잡은 위반은 6건이었다 — 깨진 `$ref` 3건과 그 세 곳의 `2xx` 문제
  형식 3건. 세 곳 모두 성공 응답인데 오류 형식으로 적고 스키마 이름도 없어
  (`$ref: "job"`) 오픈API를 고쳤다: 형식을 `application/json`으로, 스키마를
  처리기가 `202` 뒤에 실제로 쓰는 JSON에서 읽은 `WorkspaceSwitchJob`(통합 모드
  전환)·`MigrationJobStart`(병합·복원 잡 시작)로 바꿨다. 서버는 그대로다.
- **본문이 있는 연산에는 예외 없이 2xx 스키마를 붙인다** (지시 74 D-60). 위 구조
  검사는 깨진 참조와 형식만 보므로 '성공 코드는 있는데 본문 스키마가 아예 없다'는
  못 본다. 그 사이새 응답 코드가 실제와 어긋난 곳도 있었다. 그래서 처리기를 한 건씩
  끝까지 읽고 연산 11개의 성공 코드·본문·오류 코드를 실측해 오픈API에 적었다.
  - **실행으로 검증한 네 개** (새 흐름 F `cmd/studio/e2e_flow_f_test.go`, 자기
    버킷·자기 테스트 세션만 사용):
    `PATCH /buckets/{bucketId}` 200(이름 변경과 목록 재조회 일치, 수정할 열 없는
    요청 `400`), `POST /buckets/{bucketId}/restore` 200(아카이브 뒤 복원과 재조회,
    활성 버킷·없는 버킷 `404`), `POST /ingest/repositories` 200(원격 주소 `422`,
    필수 칸 없음 `400`, 임시 저장소 루트 아래 폴더로 성공), `POST /auth/login` 401
    (틀린 비밀번호 — 하네스는 세션을 DB에 직접 만들어 로그인을 호출하지 않으므로
    이 한 건이 유일한 로그인 기록이다). 로그인 시도 횟수 제한·잠금은 코드에 없다
    (`authstore.Login`은 대조 실패 시 `ErrInvalidCredentials`만 반환하고 세션을
    만들지 않는다) 그래서 다른 테스트의 로그인에 영향이 없다.
  - **코드 읽기로 적은 일곱 개** (전역 상태·외부 호출이라 부르지 않음):
    `POST /auth/setup`·`PATCH /workspace`·`DELETE /notifications/purge`·
    `POST /notifications/read-all`·`POST /backups/{backupId}/restore`·
    `PUT /settings`·`POST /settings/llm-backend/test`.
    → 지시 87 D-73에서 이 일곱 개 중 여섯 개(`POST /auth/setup`·
    `DELETE /notifications/purge`·`POST /notifications/read-all`·
    `PUT /settings`·`POST /settings/llm-backend/test`·`DELETE /buckets/{bucketId}/purge`)를
    새 통합 테스트 흐름 G(`cmd/studio/e2e_flow_g_test.go`, 무작위 이름의 격리
    스키마에서 실행)로 실행 검증했다. 지시 89 D-75에서 남은 것
    (`POST /backups/{backupId}/restore`·`DELETE /backups/{backupId}`)를
    흐름 I(격리 스키마 + 임시 폴더)로 실행 검증했다 — 복원은 파일만 다루고
    DB 행을 덮어쓰지 않으므로 임시 폴더에서 안전하다.
    `PATCH /workspace`는 지시 84에서 이미 실행 검증했다(아래).
  - **응답 코드를 정정한 두 곳**: `POST /auth/setup`은 문서에 `200`이 있었으나
    핸들러가 `201`을 낸다(명세 본문도 성공 코드를 적지 않고 '이후 409'만 적으므로
    서버가 맞다) → 오픈API를 `201`로 고쳤다. 그리고 `401`을 삭제했다 — 핸들러가
    `401`을 내지 않고, 미들웨어가 `/api/v1/auth/*` 전체를 면제하므로(`authmw.go`
    59행) 이 연산은 `401`을 낼 수 없다. `POST /ingest/repositories`의 명세 `202
    {jobId, status, kind}` 문구는 **연결**(`POST /buckets/{bucketId}/ingest/repos`)
    쪽 것이고 연결 해제는 `200`이 맞으므로 코드는 그대로다. 두 건 모두 서버는 실제
    동작이 맞았고 문서를 실제에 맞췄다.
  - 스키마는 처리기가 실제로 싣는 키로 적었다. 버킷 수정 응답은 기존 `Bucket`과
    모양이 같아 재사용했고, 워크스페이스 수정은 기존 `Workspace`를 재사용했다.
- **표에서 구분한다 — 실행 검증과 코드 읽기**: 아래 표의 '검증' 열이 `실행`이면
  통합 테스트가 실제로 불러서 확인한 것이고, `코드`이면 처리기를 읽고 적은 것이다.
  후자는 서버 동작을 바꾸지 않는 범위에서 한계가 있다(실제로 내보내지 않은 응답을
  검사기가 읽지 않으므로).

스키마를 붙이지 않은 연산 — 전부 `204`(본문 없음)라 붙일 것이 없는 11개:

| 연산 | 성공 코드 | 검증 | 붙이지 않는 이유 |
|---|---|---|---|
| `POST /auth/logout`·`POST /auth/password` | `204` | 실행 | 본문이 없음 |
| `POST /ingest/jobs/{jobId}/commit`·`DELETE /ingest/jobs/{jobId}` | `204` | 실행 | 본문이 없음 |
| `POST /review/items/{gid}/reject` | `204` | 실행 | 본문이 없음 |
| `PATCH /tags/{tagId}`·`DELETE /tags/{tagId}`·`DELETE /tags/rules/{ruleId}` | `204` | 실행 | 본문이 없음 |
| `POST /notifications/{id}/read` | `204` | 실행 | 본문이 없음 |
| `DELETE /buckets/{bucketId}/purge` | `204` | 실행 | 본문이 없음 |
| `DELETE /backups/{backupId}` | `204` | 실행 | 본문이 없음 |

지시 74로 붙인 연산 11개와 검증 방식:

| 연산 | 성공 코드 | 검증 | 본문 스키마 |
|---|---|---|---|
| `PATCH /buckets/{bucketId}` | `200` | 실행 | `Bucket` (기존 재사용) |
| `POST /buckets/{bucketId}/restore` | `200` | 실행 | `BucketRestoreResult` |
| `POST /ingest/repositories` | `200` | 실행 | `RepoDisconnectResult` |
| `POST /auth/login` | `200` | 실행 | `LoginResult` |
| `POST /auth/setup` | `201` (정정) | 실행 | `AccountCreateResult` |
| `PATCH /workspace` | `200` | 실행 | `Workspace` (기존 재사용) |
| `DELETE /notifications/purge` | `200` | 실행 | `NotificationPurgeResult` |
| `POST /notifications/read-all` | `200` | 실행 | `NotificationReadAllResult` |
| `POST /backups/{backupId}/restore` | `202` | 실행 | `BackupRestoreResult` |
| `PUT /settings` | `200` | 실행 | `SettingsUpdateResult` |
| `POST /settings/llm-backend/test` | `200` | 실행 | `LlmBackendTestResult` |

본문은 있는데 스키마가 없던 연산은 **없다**. 위 일곱 개 중 여섯 개('코드')는 전역
상태·외부 호출(설정, 전체 알림, 원본 파일 되돌림, 최초 계정 생성)이라 통합 테스트로
부르지 않는다 — 응답 모양은 처리기 코드의 실측이지만 실행 검증은 받지 못했다.
→ 지시 87 D-73에서 이 여섯 개 중 다섯 개(`POST /auth/setup`·
`DELETE /notifications/purge`·`POST /notifications/read-all`·`PUT /settings`·
`POST /settings/llm-backend/test`)와 `DELETE /buckets/{bucketId}/purge`(204)를
흐름 G(격리 스키마)로 실행 검증했다. 지시 89 D-75에서 남은 두 개
(`POST /backups/{backupId}/restore`·`DELETE /backups/{backupId}`)를
흐름 I(격리 스키마 + 임시 폴더)로 실행 검증했다 — 복원은 파일만 다루고(DB 행을
덮어쓰지 않음), 삭제는 백업 레코드와 폴더만 지우므로 임시 폴더에서 안전하다.

**두 건은 실행으로 검증했다** (지시 84 D-70): 위 표의 `PATCH /workspace` 는 흐름
E가 현재 이름을 읽어 **같은 값을 되쓰기**로 부른다(처리기가 받는 필드는 `name`
하나 — `workspacehandler.go:367` `updateWorkspaceRequest`이고 `UPDATE`도 `name`과
`updated_at`뿐이라 통합 모드 등 다른 전역 상태를 건드리지 않는다). 확인 것은
200 + 응답 `name`이 되쓴 값과 같음 + 재조회 일치 + 빈 이름 `400` 한 건이다.
`GET /migration/snapshots`(위 일곱 개 밖 — 그동안 흐름 D가 상태만 확인)도 흐름 E에
구조 단언 단계를 추가했다: 200 + 상위 키 `items`·`count` + 항목 키
`id`·`state`·`byteSize`·`createdAt`, 계약 검사가 이 응답을 `SnapshotList`로 검사한다.

**공유 스키마를 연산별로 나눈다** (지시 75 D-61). 위 표의 알림 두 연산은 처음에 한
스키마(`NotificationBatchResult`)를 공유했는데, 두 처리기가 각자 다른 키 하나만
싣는다(`DELETE /notifications/purge` 는 `purged`, `POST /notifications/read-all` 은
`markedRead`). 그러므로 두 칸 모두 `required`로 둘 수 없어 비워 두었는데, 그건
'한쪽만 있어도 통과'라는 뜻이라 계약 검사가 약해진다. 지시 74가 남긴 결함이다.
연산별 스키마 `NotificationPurgeResult`(`purged`)·`NotificationReadAllResult`
(`markedRead`)로 나누고 각각 그 키를 `required`에 넣었다. 기존 공유 스키마는
삭제했다 — `components.schemas`는 80개에서 81개다.

### 6.3 경로와 접근

```
OpenAPI JSON: /api/v1/openapi.json
문서 UI:      인증 세션 필요 (단일 사용자)
기본 media:   application/json
서버 URL:     /api/v1
```

문서 접근은 인증 세션을 요구한다 — 무인증 노출 금지(보안 가이드 §4.3).

### 6.4 태그 규칙 (문서 그룹)

| 태그 | 대상 | 요구사항 |
|---|---|---|
| `workspace` | 워크스페이스·통합 모드 | R-INT |
| `buckets` | 버킷 관리 | R-BKT, R-CONF |
| `search` | 통합 검색 파사드 | R-SEA |
| `graph` | 그래프·위키·코드 뷰어 | R-VIS |
| `ingest` | 인제스트 파이프라인 | R-ING |
| `review` | 검수 큐 | R-SEA-4, F6 |
| `migration` | 통합 모드 마이그레이션 | R-MIG |
| `stores` | 스토어 오케스트레이션 | F5 |
| `tags` | 태그 인덱스 | R-TAG |
| `notifications` | 알림 | R-NTF |
| `settings` | 설정·백업 | R-ING-2 |

---

## 7. 프런트엔드 연동 (Next.js 16.5.3)

### 7.1 데이터 페칭

- 서버 컴포넌트에서 `fetch`로 직접 호출한다. 브라우저에서 API를 직접 부르지 않는다.
- 검색·그래프 응답은 캐시하지 않는다 (`cache: 'no-store'`) — 그래프는 인제스트 즉시 바뀌므로.
- 통계·설정만 `revalidate` 대상.

### 7.2 타입 생성

OpenAPI JSON에서 타입을 생성한다. 수동 타입 정의는 drift가 생기므로 쓰지 않는다.

```
# pnpm 기반 (사용자 확정 스택)
pnpm add -D openapi-typescript
pnpm exec openapi-typescript http://localhost:8080/api/v1/openapi.json -o src/api/schema.d.ts
```

### 7.3 화면 ↔ API 매핑

| 화면 | 주요 호출 |
|---|---|
| 01 버킷 개요 | `GET /buckets`, `GET /workspace/stats` |
| 02 코드 버킷 대시보드 | `GET /buckets/{bucketId}/stats`, `GET /buckets/{bucketId}/ingest/status` |
| 03 지식 버킷 대시보드 | `GET /buckets/{bucketId}/stats`, `GET /buckets/{bucketId}/ingest/status` |
| 04 개인 노트 | `GET /notes`, `GET/PUT /notes/{noteId}`, `POST /notes`, `POST /notes/{noteId}/reindex` |
| 06 검수 큐 | `GET /review/queue`, `POST /review/items/{gid}/approve` |
| 07 통합 검색 | `GET /search` |
| 11 태그 관리 | `GET /tags`, `POST /tags/bulk` |
| 12 버킷 관리 | `GET/PATCH/DELETE /buckets` |
| 15 설정 | `GET/PUT /settings` (알림 보관 기간·세션 만료 포함) |
| 16 알림 | `GET /notifications`, `GET /notifications/unread-count` |
| 08 그래프 탐색기 | `GET /graph/explore`, `GET /graph/communities` |
| 10 그래프 리포트 | `GET /graph/report` |
| 24 데이터 브라우저 | `GET /nodes/{gid}`, `GET /graph/explore`, Cypher 콘솔은 별도 (아래 주석) |
| 09 위키 뷰 | `GET /wiki/pages`, `GET /wiki/pages/{slug}`, `POST /wiki/generate` |
| 26 온보딩 | `POST /auth/setup` (1단계 계정 생성, §5) |
| 30 로그인 | `POST /auth/login`, `POST /auth/logout`, `POST /auth/password`, `GET /auth/session` (§5) |

> **데이터 브라우저의 Cypher 콘솔(화면 24)** — Relate에 직접 쿼리를 보내는 기능이다.
> 이건 REST로 감싸기 어렵다. 두 선택지가 있다:
> ① `POST /graph/cypher` 로 원시 쿼리를 받아 중계 (편리하나 Cypher 노출 = 주입 위험)
> ② 화이트리스트된 뷰 쿼리만 노출 (안전하나 기능 제한)
> 본 문서는 **②를 권장**한다. 단일 사용자라도 스토어 손상은 되돌리기 어렵기 때문이다.
> 결정 전까지 이 엔드포인트는 미정으로 둔다.

---

## 8. 요구사항 ↔ 엔드포인트 추적 매트릭스

| 요구사항 | 내용 | 엔드포인트 |
|---|---|---|
| R-CONF | 버킷은 가변 컬렉션 | §4.2 전체 |
| R-STORE | 버킷당 스토어 1개 | §4.2 생성, §4.8 |
| R-INT-1/2 | 통합 모드 토글·기본값 | §4.1 PUT integration-mode |
| R-INT-3 | 아카이브 보존 | §4.7, §4.2 DELETE |
| R-INT-4 | 전환 중 상태 표시 | §4.1 응답 meta, §4.7 |
| R-ID-1 | 전역 gid 불변 | §2.2, §4.4 |
| R-MIG-1 | 마이그레이션기 | §4.7 |
| R-ING-1 | 선별 적재 게이트 | §4.5 문서 업로드 |
| R-ING-2 | 로컬 LLM 백엔드 | §4.10 llm-backend |
| R-SEA-1/2 | 파사드·재정렬 | §4.3 GET/POST search |
| R-SEA-4 | AMBIGUOUS 분리 | §4.3 meta, §4.6 검수 큐 |
| R-SEA-5 | 전역 검색 + 버킷 필터 | §4.3 버킷 파라미터 |
| R-BKT-1~4 | 버킷 관리·삭제 정책 | §4.2 |
| R-VIS-1~5 | 소비 계층 열람 | §4.4 전체 |
| R-TAG-1~5 | 태그 | §4.9 태그 |
| R-NTF-1~2 | 알림 등급·정책 | §4.9 알림 |
| R-NTF-3 | 알림 재구축 (파생물) | `POST /notifications/rebuild` |
| R-NTF-4 | 알림 보관 기간·정리 | `DELETE /notifications/purge`, `settings.notifications.retentionDays` |
| R-NAV-5 | 내비 배지 | `GET /notifications/unread-count` |
| R-AUTH-1~4 | 인증·세션 (요구사항 §5.12 신설) | §5 인증·세션 전체, 화면 30 |
| R-AUTH-5 | 계정 최초 생성 (온보딩 1단계) | `POST /auth/setup` (§5), 화면 26 |
| R-AUTH-6 | 비밀번호 변경 | `POST /auth/password` (§5), 화면 15 세션 섹션 |
| R-AUTH-7 | 로그아웃 (설정 세션 섹션 버튼) | `POST /auth/logout` (§5), 화면 15 세션 섹션 |
| R-APP-2 | 웹 전용 작업 | 검수·스토어·설정 API는 웹 세션 필요 |
| F5 | 스토어 오케스트레이션 | §4.8 |
| F6 | 검수 워크플로 | §4.6 |
| F11 | 태그 인덱스 | §4.9 |
| F12 | 알림 파이프라인 | §4.9 알림 |

### 8.1 API 대상이 아닌 요구사항

아래 요구사항은 의도적으로 엔드포인트를 갖지 않는다. 누락이 아니라 범위 밖이므로 명시한다.

| 요구사항 | 내용 | 근거 |
|---|---|---|
| R-APP-1 | 앱은 소비 중심 (검색·상세·역링크·위키·읽기 전용 그래프·알림) | 제공해야 할 읽기 엔드포인트를 §4.3~4.4, §4.9에 이미 정의. 앱 전용 엔드포인트는 만들지 않는다 (R-APP-3) |
| R-APP-3 | 앱은 웹 검색 파사드(F2) 위에 얹는 클라이언트, 별도 데이터 계층 없음 | 앱은 `/search`·`/graph/*`를 그대로 호출한다. 앱 전용 API를 두면 별도 데이터 계층이 생기므로 금지 |
| R-NAV-1 | 전역 내비 좌측 220px 상주 | 좌측 내비는 프런트엔드 레이아웃 규격이다 (`MOCKUPS/NAV-MODEL.md`). 내비가 읽는 데이터는 버킷 목록(§4.2)뿐이며 별도 엔드포인트가 필요하지 않다 |
| R-NAV-2 | 내비 항목은 화면 번호가 아닌 기능 단위 | 내비 항목 → 화면 매핑은 `NAV-MODEL.md`가 단일 진실이다. 서버는 기능 단위 엔드포인트만 제공 |
| R-NAV-3 | 내비 다음 단(2단)은 화면 컨텍스트 담당 | 컨텍스트 패널의 데이터는 각 리소스 목록 엔드포인트가 제공 (§4.2·4.3·4.9) |
| R-NAV-3-1 | 내비 항목이 아닌 화면은 상위 화면의 버튼·클릭으로 도달 | 내비 항목 16개·진입 경로 8종·예외 6종의 분할은 `NAV-MODEL.md`가 단일 진실이다. 진입 버튼·클릭·이벤트는 프런트엔드 라우팅이며 서버는 기능 단위 엔드포인트만 제공 |
| R-NAV-4 | 내비 생략은 열거된 예외만 | 열거는 `MOCKUPS/NAV-MODEL.md` (§5.11). API와 무관 |

> 내비게이션의 서버 측 관여는 미읽음 배지 하나뿐이고 이는 R-NAV-5로 §4.9에 정의되어 있다.

---

## 9. 미결정 항목

문서를 작성하면서 드러났지만 아직 확정되지 않은 사항이다. 임의로 채우지 않고 남긴다.

| # | 쟁점 | 상태 | 해소 |
|---|---|---|---|
| U1 | Cypher 콘솔 노출 방식 | **미결정** | 원시 중계 vs 화이트리스트 뷰 (§7.3). 보안·기능 제한 영향 |
| U2 | 포스트그레SQL 스키마 상세 | **해소** | [[`KNOWLEDGE-STUDIO-DB-SCHEMA.md`](KNOWLEDGE-STUDIO-DB-SCHEMA.html)](KNOWLEDGE-STUDIO-DB-SCHEMA.html) v0.3 — 테이블 17개·열거형 14종·인덱스 44종. PostgreSQL 18.7 적용 검증 + 제약 49건 대조 완료 |
| U3 | 대용량 노드 검색 인덱스 | **범위 이동** | 포스트그레SQL 전문 검색은 범위에서 제외. 검색은 Relate가 담당하며 노드 미러를 두지 않는다 (DB 스키마 §2.1). 검색 성능 이슈는 Relate 측 결정 사항으로 남김 |
| U4 | 정적 자산(마크다운 원본) 저장 위치 | **해소** | 파일 시스템 확정. 마크다운 본문은 DB에 저장하지 않고 `document` 테이블에 경로·해시만 둔다 (DB 스키마 §2.2). 위키 본문만 예외로 DB에 둠(파생물) |
| U5 | WebSocket/SSE 사용 여부 | **미결정** | 인제스트 진행 실시간 push vs 폴링. 화면 05 갱신 방식 영향 |
| U6 | 멀티유저 전환 시점 | **미결정** | §6 보류 유지 vs 재평가. 전환 시 워크스페이스 행 1개 제약 제거 필요 (DB 스키마 §8 D7) |

### 9.1 해소된 항목의 파급

U2·U4가 해소되면서 이 문서의 다른 절도 함께 확정됐다.

**U2 해소의 파급**

- §4 엔드포인트의 응답 스키마가 실제 컬럼과 일치한다. 특히 검수 큐(`review_item`)와
  태그 부여(`tag_assignment`)는 노드를 외래 키로 참조하지 않고 `target_gid` 문자열만 가진다.
- 검수 항목은 대상당 미결 1건이 부분 유일 인덱스로 강제되지만, 거부 이력은 누적된다.
  즉 같은 노드가 다시 검수 큐에 들어올 수 있다.
- 통합 모드 기본값은 워크스페이스 행과 설정 시드 양쪽에 `logical`로 고정된다.

**U4 해소의 파급**

- 마크다운 원본은 백업 대상이다. DB 덤프만으로는 원본이 복구되지 않으므로
  파일 시스템 백업이 별개로 필요하다 (§4.8 백업).
- 문서 업로드 화면(화면 21)의 시맨틱 추출 미리보기는 DB의 `ingest_job.preview`에
  저장되지만, 원본 자체는 파일로 남는다.

**U3 범위 이동의 파급**

- 포스트그레SQL에 전문 검색 인덱스를 두지 않으므로 검색 성능은 Relate 스토어
  구성에 의존한다. 이는 이 문서의 범위가 아니며, 검색 파사드(F2) 설계 시
  Relate 쪽에서 결정해야 한다.
- 태그 필터 검색은 교차 경로가 필요하다. 태그 부여는 포스트그레SQL에 있고 노드는
  Relate에 있으므로, "태그 집합을 쿼리에서 뽑아 Relate에 주입"하는 방식이 된다
  (DB 스키마 §8 D2). 검색 파사드 구현 복잡도의 실제 원천이다.

---

## 10. 알려진 한계

구현에 남아 있는 한계를 코드 위치와 함께 적는다. 고치지 않고 문서로 남긴다 —
각 항목은 사용자 결정이나 별도 지시를 기다린다.

| # | 한계 | 코드 위치 | 설명 |
|---|---|---|---|
| L1 | ~~원문 확장 컨텍스트 미연동~~ **해소 — v0.69** | `graphhandler.go` (`/nodes/{gid}/context`) | 지시 44 D-37·지시 46으로 해소: 노드 `source`로 원본(노트 저장 폴더·업로드 루트 아래 `.md`/`.markdown`/`.txt`, 5MB, UTF-8)을 읽어 발췌 앞뒤 각 600룬을 `before`/`after`로 돌려준다. 읽지 못하면 `contextAvailable=false` + 고정 문구 `reason`. 번호 유지(참조 보호) |
| L2 | 심볼 해소 방식 구분 미표시 | `graphhandler.go:1304`·`1363` (`/code/symbols/{gid}/calls`·`impact`) | 각 홉이 tree-sitter·LSP 결정적 해소인지 추론 계약 매칭인지 구분하지 않는다. 호출자·피호출 목록은 `CALLS` 엣지 메타만 반환한다 (R-VIS-4). 해소 방식은 인제스트가 엣지에 실어야 하므로 워커 측 작업이다. |
| L3 | 저장소 인제스트 한계 (지시 43 갱신) | `repo_etl.py`, `worker.py` (`_extract_repo`) | 저장소(repository) 잡은 사용자가 미리 만든 `{저장소}/graphify-out/graph.json`을 읽어 변환한다(가정한 형식 — 실제 Graphify 산출물로 확인하지 않음). **원격 저장소·Gortex·실시간 감시·Graphify 자동 실행은 미지원** — 산출물 파일이 없으면 잡은 failed다. 재인제스트는 결정적 gid(D-35)로 추가·갱신만 하고 **삭제는 하지 않는다** — 새 산출물에서 사라진 노드는 자동 삭제하지 않는다. 검수 결과가 되돌려지지 않는 것은 지시 43에서 확인·보장했다. 저장소 안 문서의 시맨틱 추출은 하지 않는다. |
| L4 | 화면 28 일부 탭 비활성 | `web/app/code-graph/page.tsx` (경로·테스트·계약 탭) | 경로 뷰·테스트 매칭·크로스레포 계약 탭은 대응 API가 없어 선택해도 본문 안내만 표시한다. 호출자·피호출·영향 범위 탭은 정상 동작한다. |
| L5 | 모바일 앱 미구현 | — (화면 29) | 목업 명시: 앱은 별도 단계(Q2 확정) — 웹과 동일 데이터, 읽기·검색 중심. 반응형도 별도 앱도 현재 없음. Q2 범위 확정 후 작업한다. |
| L6 | 스토어 PID가 API 서버 자신 (지시 43 명기) | `storesvc`, `runner.go` | 기동 스토어의 PID는 API 서버 프로세스 자신으로 기록된다. 이유: Relate는 임베디드 단일 프로세스 라이브러리라 별도 데몬이 없고, 쿼리는 API 서버가 `relate` CLI 자식으로 실행한다. 스토어 전용 감시 프로세스가 없으므로 "스토어 프로세스가 죽었다"를 감시할 수 없다 — 스토어 열기 실패는 쿼리 시점에 드러난다. |
| L7 | 추천 질문 미지원 | `reporthandler.go` | 리포트의 추천 질문(다음에 볼 질문 제안)은 미지원이다. API 스키마에 필드만 있고 내용은 비어 있다 (지시 38 D-30에서 규칙만 확정). |
| L8 | ~~버킷 영구 삭제 화면 미연결~~ **해소 — v0.73** | 지시 51 D-40 | 해소: 완전 삭제에 2단계 확인 절차를 붙이고 화면 12 에 연결했다. 1차(`DELETE /buckets/{id}/purge`, 토큰 없음)는 아무것도 바꾸지 않고 422 + 일회용 `confirmToken` + 미리보기(버킷 이름·노드·링크 수·원본 보존·되돌릴 수 없음 경고)를 돌려주고, 2차(같은 토큰 + 다시 입력한 버킷 이름)가 실행한다. 토큰은 `conftoken`(32바이트·1회용·만료)이고 버킷 ID 에 묶인다. 실행은 스토어·링크 파일을 **보관 폴더로 옮기고** DB 상태를 `purged` 로 바꾼다 — 파일을 지우는 코드는 없다. 번호는 유지한다. |
| L9 | ~~온보딩 완료 값 부재~~ **해소 — v0.72** | `setting` 테이블 키 `onboardingCompleted` (지시 50 D-39) | 해소: 설정에 키를 더했다(DDL 변경 없음 — 시드 행 1건). API 표기는 `onboarding.completed`(불리언, 기본 `false`), `GET`/`PUT /settings` 로 읽고 쓴다. 로그인 직후 판정은 '완료 + 버킷 수'로 바뀌었고(미완료·버킷 0개만 온보딩), 설정 화면의 '온보딩 다시 보기'로 `false` 로 되돌릴 수 있다. 번호는 유지한다. |
| L10 | ~~노트·원본 폴더는 실행 폴더 기준 상대 경로~~ **해소 — v0.76** | 지시 56 D-42 | 해소: 노트·링크·스토어·백업 폴더 경로를 환경변수(`NOTES_ROOT`·`LINKS_ROOT`·`STORES_ROOT`·`BACKUPS_ROOT`)로 옮겼다. 값이 비어 있으면 기존 기본값(동작 변화 없음), 값이 있으면 절대 경로여야 하고 상대 경로는 기동을 거부한다. 환경변수 읽기는 `cmd/studio/main.go` 한 곳에서만 하고 오류 문구에 값은 싣지 않는다. 다른 작업 폴더에서 띄워도 노트와 원본을 찾는다. 번호는 유지한다. |
| L11 | 문서·노트 재색인도 옛 노드는 남는다 (지시 60 D-46) | `worker.py` (`make_doc_gid`) | 문서·노트 잡의 gid도 결정적(D-46)이 됐지만 두 가지가 남아 있다: ① **이전 무작위 gid로 적재된 기존 노드는 변환·삭제하지 않는다** — 다음 재색인부터 결정적 gid로 새 노드가 생기고 예전 노드는 그대로 남는다(중복처럼 보인다). ② **원본에서 사라진 개념의 노드는 재색인해도 지워지지 않는다** — 저장소 잡과 같은 한계(L3)다. 재색인은 추가·갱신만 한다. 번호는 새겼다(L11). |
| L12 | 노드 유형은 요구사항 열거형과 다르다 (지시 84 D-70) | `llm.py:48`, `repo_etl.py:243` | 요구사항 5.5는 노드 유형을 `Concept, Decision, Symbol, Document, Person, System, Note, Task, Topic, Resource` 10종으로 열거하지만 "10개 내외로 제한"이라는 **초안** 표현이다. 실제 값은 세 곳에서 갈린다: ① LLM 추출 프롬프트는 한글 5종 `개념\|결정\|사실\|작업\|인물`을 강제한다(`llm.py:48`), ② 저장소 ETL은 원본 유형(`file_type`·`type`)을 그대로 싣고 없으면 `node`를 기본값으로 쓴다(`repo_etl.py:243`), ③ 서버·웹은 유형 값을 열거형으로 검사하지 않는다(자유 문자열 저장·표시). 문서 노드의 gid는 유형을 재료로 계산하므로 유형 표기를 바꾸면 기존 노드의 gid가 전부 달라진다. 그래서 지금은 **열거형에 맞추지 않는다** — 표기를 요구사항 열거형으로 바꾸는 일은 사용자 결정 전까지 하지 않는다. |

이 표에 없는 "후속" 표기는 고쳤거나 삭제했다.

---

## 부록. 변경 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| 0.1 | 2026-12-26 | 최초 작성 — 기술 스택 확정(넥스트JS 16.5.3·pnpm·부트 4.2.1·포스트그레SQL 18.7·스프링도크 3.3.1), 배포 형상 서버형 전환(P6' 개정), 그래프는 Relate 유지·포스트그레SQL은 메타데이터 확정, 리소스 모델·엔드포인트·추적 매트릭스·미결정 6건 |
| 0.2 | 2026-12-26 | 요구사항 전수 대조 반영 — 원본 R-xxx 40건 중 누락 8건 확인. R-NTF-3(알림 재구축)·R-NTF-4(보관 기간·정리)에 실제 엔드포인트 2종 추가(`POST /notifications/rebuild`, `DELETE /notifications/purge`) 및 알림 스키마(`targetScreen`/`targetParams`) 명문화, 설정 스키마 표 추가(R-NTF-4 `retentionDays` 포함). R-APP-1·R-APP-3·R-NAV-1~4는 API 대상이 아님을 §8.1로 명시. 표기 오류 수정(한자 혼입 2건, 헤딩 공백 1건, 오타 1건) |
| 0.3 | 2026-12-26 | 미결정 항목 정리 — U2(포스트그레SQL 스키마)를 [[`KNOWLEDGE-STUDIO-DB-SCHEMA.md`](KNOWLEDGE-STUDIO-DB-SCHEMA.html)](KNOWLEDGE-STUDIO-DB-SCHEMA.html) v0.1로 해소, U4(마크다운 원본 저장 위치)를 파일 시스템 결정으로 해소, U3(노드 검색 인덱스)는 Relate 담당으로 범위 이동. 세 항목의 파급을 §9.1에 명문화. 미결정은 U1·U5·U6 세 건으로 축소 |
| 0.4 | 2026-12-26 | 요구사항 v0.8 동기화 — 상위 문서 버전 표기 갱신(v0.8), §7.3 화면 매핑에 화면 14 설정·화면 28 로그인 행 추가, §8 추적 매트릭스에 R-AUTH-1~4 행 추가(요구사항 §5.12 신설분) |
| 0.5 | 2026-12-26 | 요구사항 v0.9 동기화 — §7.3 화면 매핑에 버킷 대시보드 화면 29·30 행 추가(요구사항 부록 C.5, 내비 버킷 항목 전용 화면) |
| 0.6 | 2026-12-26 | 요구사항 v1.1 동기화 — 계정 관리 공백 보완(요구사항 부록 C.6): §5 인증 표에 계정 생성(POST /auth/setup)·비밀번호 변경(POST /auth/password) 행 추가, 로그아웃에 화면 위치 명시. §7.3 화면 매핑 표를 재부여 신번호로 재작성하고 온보딩(26) 행 추가. §8 추적 매트릭스에 R-AUTH-5~7 행 추가 |
| 0.7 | 2026-12-27 | **백엔드 스택 개편 (사용자 확정 2026-12-27)** — 스프링 부트(단일 JVM)·스프링도크를 제거하고 경량 멀티 언어로 재구성: §1.2 스택 표를 **Go(API 서버)·Python(인제스트 파이프라인)·Rust(고성능 쿼리)** 3행으로 교체, §1.3 배포 형상도를 멀티 프로세스 구조로 갱신, §6을 스프링도크 의존성·설정 제거 후 "Go가 서빙하는 수동 작성 OpenAPI" 절로 대체, §2.1 경로·§2.4 에러·§7.2 타입 생성 경로를 신 스택에 맞게 갱신. 대상 독자 문구·하위 문서 참조 정리. 기술 스택 문서([[`KNOWLEDGE-STUDIO-TECH-STACK.md`]]) v0.2와 동기화 |
| 0.8 | 2026-12-27 | 노트 절 §4.11 신설 — 마크다운 원본 CRUD 4종 + 재색인 1종(`GET /notes`, `GET/PUT /notes/{noteId}`, `POST /notes`, `POST /notes/{noteId}/reindex`). 원본은 파일 시스템 소유(G-1 공백 해소) |
| 0.9 | 2026-12-28 | 위키 생성 파이프라인 엔드포인트 추가(F9, R-VIS-3) — `POST /wiki/generate`: 그래프 → 마크다운 위키 변환(커뮤니티 페이지 + 개념 페이지, 동일 slug upsert). §7.3 위키 행 갱신 |
| 0.10 | 2026-12-28 | §4.5 문서 업로드를 멀티파트로 명문화 — 필드 `files`(반복), 허용 확장자 `.md .markdown .txt`, 파일당 10MB·요청당 20개 제한, 응답 202에 `skipped[]`(배제 파일명+사유), 오류 400/413/404. 서버 업로드 루트(`uploads/{jobId}/`)·상대 경로 `source_ref`·파일명 정리 규칙 명기. JSON `{path}` 입력 폐기. §2.4 오타 정정(페이드→페이로드). 엔드포인트 수는 그대로 83 |
| 0.11 | 2026-12-28 | §4.5 응답에 `jobs[]`(잡별 `{jobId, name}`) 추가 — 파일 N개면 잡 N개, 기존 `jobId`·`status`는 첫 잡 유지. 업로드 루트를 `UPLOAD_ROOT` 환경변수 또는 저장소 루트 기준 `server/uploads/`로 명확화(서버·워커 동일 폴더). `source_ref` 형식 `{jobId}/{파일명}` 명기 |
| 0.12 | 2026-12-28 | §4.4 그래프 갱신 시 자동 재생성 조건 명문화 — 인제스트 커밋·검수 승인·수정·수동 링크 생성·스토어 재구축 경로에서 해당 버킷 위키를 비동기 재생성(원 요청 비차단, 오류 로그, 버킷별 병합). 위키 생성 로직을 서비스 함수로 분리. 워커에는 그래프 변경 경로 없음(검수 큐까지만 채움)을 명기. 새 엔드포인트 추가 없음 |
| 0.13 | 2026-12-28 | §4.4 위키 생성 파이프라인 보강 — 커뮤니티 단위를 Louvain 모듈러리티 클러스터링 결과로 정의(지시 13). 노드 ID 목록과 무방향 간선 목록을 받아 결정적 커뮤니티로 분류, 커뮤니티 번호는 크기 내림차순·동률이면 최소 gid 순. 노드 수 상한(20000) 초과 시 기존 유형 분포 방식으로 대체. 그래프 탐색 응답 노드에 선택 필드 `communityId` 추가(화면 커뮤니티 색칠용, R-VIS-1). 새 엔드포인트 추가 없음 |
| 0.14 | 2026-12-28 | §4.4 위키 생성 시 고아 페이지 정리 명문화(지시 15-A) — 생성 성공 시 같은 버킷의 페이지 중 이번 결과 slug 집합에 없는 행을 삭제. 생성 실패·0건이면 정리하지 않음. 새 엔드포인트 추가 없음 |
| 0.15 | 2026-12-28 | §4.10에 PUT /settings 요청 본문 명문화(지시 18-3·19) — 중첩 형태 허용(점 표기 평탄 키 병행), 알 수 없는 키·타입·범위 오류는 400 validation-failed. GET /settings/llm-backend 응답에 `configured`·`reachable` 필드 명기(지시 17-B) — 도달 확인은 2초 타임아웃 HTTP, 엔드포인트 URL 로그 금지. 새 엔드포인트 추가 없음 |
| 0.16 | 2026-12-28 | §4.10 엔드포인트 안전화(지시 20) — 허용 스킴 http·https, 사용자정보·빈 호스트 거부, 리다이렉트 미추종(3xx→false), 프로바이더별 확인 경로(ollama→/api/tags, openai-compatible→/v1/models). 프로바이더 열거형 `openai`→`openai-compatible` 정정. 알림 응답 `level`→`severity` 정합(명세 §4.9) — 웹 API 타입 동기화. 새 엔드포인트 추가 없음 |
| 0.17 | 2026-12-28 | 커밋 시 그래프 적재 명문화(지시 23) — §4.5 커밋 동작 신설: 적재 순서(상태 확인→gid 검사→그래프 적재→검수 큐·상태 전이→위키 트리거), AMBIGUOUS 노드만 검수 큐(R-SEA-4), 잘못된 gid 400, 멱등 MERGE, 스토어 초기화. 워커는 추출·미리보기까지만(커밋 하위 명령 삭제). 새 엔드포인트 추가 없음(83 유지) |
| 0.18 | 2026-12-28 | 거짓 성공 제거(지시 24 D-6) — 복원·재구축·물리적 통합 등 실제 구현 없이 2xx를 반환하던 엔드포인트를 501(not-implemented)로 변경. §2.4 오류 코드 표에 501 행 추가, 해당 엔드포인트 설명에 "미구현 — 501" 명기. 엔드포인트 보존(83 유지). 백업 생성도 그래프 제외 시 0바이트 성공 대신 failed 처리 |
| 0.19 | 2026-12-28 | 검수 승인·편집의 원자성(지시 25) — §4.6에 502 명문화(그래프 반영 실패 시 항목은 pending 유지, 재시도 가능). 오픈API에 검수 approve·edit의 502, 복원·재구축·통합 모드의 501 응답 추가. 웹 복원 화면은 501을 "아직 지원하지 않는 기능입니다"로 표시 |
| 0.20 | 2026-12-28 | 알림 발행 연결(지시 26) — §4.9에 발행 이벤트 표 추가(인제스트 커밋·실패, 백업 성공·실패, 검수 큐 임계). 발행 실패는 본 작업 실패시키지 않음(D-8). 보관 기간은 설정에서 읽음(D-9) |
| 0.21 | 2026-12-28 | 백업 범위 확대 + 복원 구현(지시 27) — 백업에 원본 노트·업로드 폴더 포함(D-10), 그래프 제외 시에도 원본을 담으므로 succeeded. 복원(POST /backups/{backupId}/restore)은 501을 걷어내고 실제 복원(D-11): 현재 파일을 pre-restore 보관 폴더로 옮긴 뒤 복사, 실패 시 되돌림. 매니페스트 해시 불일치 422, 스토어 실행 중 409. 엔드포인트 83 유지 |
| 0.22 | 2026-12-28 | 태그 자동 규칙 재계산 구현(지시 28) — 표현식 문법(D-12: kind·confidenceTag·sourcePrefix, AND 연결), 재계산 의미(D-13: auto 부여를 조건 집합과 동기화, manual 불변), AMBIGUOUS 정책(D-14), 인제스트 커밋·검수 판정 뒤 재계산 요청(D-15). §4.9에 재계산 응답·표현식 문법 표 추가. 엔드포인트 83 유지 |
| 0.23 | 2026-12-28 | 웹 테스트 도구 도입(지시 29 D-16·D-17) — §1.2 스택 표에 Vitest + @testing-library/react(+user-event, jest-dom) + jsdom 행 추가. 단위·컴포넌트 테스트, 브라우저 E2E 제외. 기술 스택 문서 v0.8과 동시 개정 |
| 0.24 | 2026-12-28 | 태그 규칙 관리 엔드포인트 4종 추가(지시 30 D-18) — GET/POST /tags/rules, PATCH/DELETE /tags/rules/{ruleId}. 생성·수정 시 표현식 검증(틀리면 400), 없는 tagId 422, 이름 중복 409, 없는 ruleId 404. 성공 뒤 재계산 요청(D-15 재사용). 삭제 시 auto 부여는 FK CASCADE, manual 불변. 엔드포인트 83→87종(표 78→82) |
| 0.25 | 2026-12-28 | 미구현(501) 2종 구현(지시 31) — 알림 재구축(§4.9): 원천 테이블(인제스트 잡·백업)을 훑어 지시 26 이벤트 키로 멱등 재발행, 검수 큐 임계·복원 완료는 대상 아님, 보관 기간 경과 원천 skip, 읽음 상태 보존. 응답을 `202 {jobId,status}` → `200 {scanned,created,skipped}`로 개정(단일 사용자·소량 데이터라 동기 처리). 스토어 재구축(§4.8): 버킷 단위(요청 본문 bucketId), 현재 스토어를 pre-rebuild-{시각}으로 보관 후 committed 잡 미리보기를 시간순 재적재, 검수 승인 반영(promoted_tag 승격), 2마디 gid 잡 skip, 실패 시 롤백, 수정(edit) 신뢰도는 review_item에 없어 태그만 복원하는 한계 명기. 물리적 통합(PUT /workspace/integration-mode의 physical)은 501 유지. 엔드포인트 수 87 유지 |
| 0.26 | 2026-12-28 | 통합 모드 마이그레이션 실행기 구현(지시 32) — 물리적 통합(§4.1 PUT /workspace/integration-mode의 physical)과 마이그레이션(§4.7)의 확인 토큰 2단계(D-22): 토큰 없으면 422 + 확장 필드(일회용 토큰·미리보기), 있으면 실행(202 + 잡 ID). 물리적 통합 501 제거. 논리→물리 6단계(D-23): 검증·스냅샷·대상 준비·복사(gid 보존·관계 재바인딩)·무결성 검증·확정. 물리→논리 복원(D-24): 스냅샷 복원, 병합 이후 추가 노드는 대상 아카이브에만 남음. 백그라운드 실행(D-25), 검색 meta 전환 중 표시(D-26). 엔드포인트 수 87 유지 |
| 0.27 | 2026-12-28 | 수동 링크의 그래프 반영(지시 36 A) — §4.4에 '기록 후 즉시 그래프 반영, 실패 시 502 + 재구축으로 수렴' 명문화: 링크 기록 파일에 쓴 뒤 같은 요청 안에서 간선 삽입(속성: 유형·EXTRACTED·1.0·출처 manual·생성 시각), 노드 없으면 404+미기록, 그래프 실패는 파일 유지+502. 링크 기록 줄 형식에 시각 추가(구버전 호환, 깨진 줄 skip). 재구축(§4.8)에 링크 다시 넣기 단계(미리보기 노드→승인→수동 링크 순)·응답 links/skippedLinks 추가. 백업에 링크 기록 포함·복원(§4.10). 물리적 통합은 원본 링크 기록을 대상 버킷으로 이어붙임(§4.7). 엔드포인트 수 87 유지 |
| 0.29 | 2026-12-28 | 지시 38 정리 — 크로스 버킷 링크·이웃 조회 규칙 명문화(§4.4), 스토어 기동·중지 PID 설명 수정(§4.8), 설정 키 `llmBackend.model` 추가(§4.10 D-31), 리포트 놀라운 연결·추천 질문 규칙(§4.4 D-30), 알려진 한계 절 신설(§10, L1~L4). 엔드포인트 수 87 유지 |
| 0.30 | 2026-12-28 | 지시 40 — 알려진 한계 2건 추가(§10): L5 문서 업로드 일부만 적재 미지원(커밋이 미리보기 전체 적재, 본문 미열람 — 화면도 '전체 적재'만), L6 모바일 앱 미구현(목업 명시 별도 앱, Q2 확정). 엔드포인트 수 87 유지 |
| 0.31 | 2026-12-28 | 지시 41 D-33 — 선택 적재 구현(§4.5): 커밋이 `{"excludedGids": [...]}` 본문을 받는다(없거나 빈 배열이면 전체 적재). 검증: `is_gid` 형식·미리보기 실존·최대 5000개·중복 무시, 없는 gid·전부 제외는 422. 제외한 노드는 그래프·검수 큐에서 빠지고 미리보기 JSON의 `excludedGids`에 저장된다(열 추가 금지). 재구축(§4.8)이 이 목록을 읽어 되살림 방지. 한계 L5 삭제. 엔드포인트 수 87 유지 |
| 0.32 | 2026-12-28 | 지시 42 D-34 — 저장소 인제스트 ETL(부록 F1): 저장소 연결이 501을 풀고 잡 생성 + 202(§4.5). 워커는 `{저장소}/graphify-out/graph.json`(가정한 형식, networkx node-link JSON)을 읽어 노드·간선 변환 — Graphify 자동 실행·Gortex·실시간 감시는 미지원. 미리보기 JSON에 `edges` 추가, 커밋·재구축이 간선을 적재(제외 노드에 닿는 간선은 제외). 입력 상한 50MB·노드 20만·간선 100만. 한계 L3 갱신(산출물만 지원·재인제스트 중복 방지 못 함). 화면 20 제출 활성화. 엔드포인트 수 87 유지 |
| 0.33 | 2026-12-28 | 지시 43 — 알려진 한계 절(§10) 재정비: 남은 항목 전부 번호화(L1 원문 확장 컨텍스트, L2 심볼 해소 방식, L3 저장소 — 원격·Gortex·실시간 감시·자동 실행·삭제 미반영, L4 화면 28 미지원 탭, L5 모바일 앱, L6 스토어 PID가 API 서버 자신인 점과 이유, L7 추천 질문 미지원, L8 버킷 영구 삭제 화면 미연결(결정 대기), L9 온보딩 완료 값 부재). 해소된 항목 없음 — L3의 재인제스트 중복은 지시 43 D-35로 해소돼 갱신(추가·갱신만, 삭제 안 함). 엔드포인트 수 87 유지 |
| 0.34 | 2026-12-28 | 지시 44 D-37·지시 46 — 원문 확장 컨텍스트(§4.4): `/nodes/{gid}/context`가 발췌 앞뒤 각 600룬(`before`/`after`)과 `contextAvailable`·`reason`·`truncatedBefore`·`truncatedAfter`를 돌려준다. 원본은 노드 `source`로만 찾고(요청 인자 경로 없음) 노트 저장 폴더·업로드 루트 아래 일반 파일만 읽는다(`.md`/`.markdown`/`.txt`, 5MB, UTF-8). 한계 L1 해소(번호 유지), 재구축 절에 v0.68 이전 커밋 노드의 유형·버킷·발췌 채워짐 한 줄 추가. 엔드포인트 수 87 유지 |
| 0.35 | 2026-12-28 | 지시 48 — 물리 병합 복사 속성 보강·원본 읽기 루트 보강: ④단계(`copy-graph`)가 소스 노드의 라벨·유형·발췌·출처·신뢰도 표기·신뢰도·생성 시각을 빠짐없이 복사(이전엔 발췌·생성 시각이 빠져 병합으로 온 노드의 원문 컨텍스트가 비어 있었다), 재구축 절에 '이 버킷 잡만 다시 읽으므로 병합으로 온 노드는 재구축으로 채워지지 않는다' 명기, 알려진 한계 L10 추가(노트·원본 폴더는 실행 폴더 기준 상대 경로). 엔드포인트 수 87 유지 |
| 0.36 | 2026-12-28 | 지시 50 D-39 — 온보딩 완료 값(한계 L9 해소): 설정에 키 `onboardingCompleted`를 더했다(DDL 변경 없음 — 시드 행 1건, 마이그레이션 000002). API 표기는 `onboarding.completed`(불리언, 기본 `false`)로 `GET`/`PUT /settings` 에 추가하고 불리언 아닌 값은 422, 저장은 UPSERT로 고쳤다(시드 행이 없던 DB에서 저장이 유실되던 것). 로그인 직후 판정은 '완료 + 버킷 수'로 바뀌고(미완료·버킷 0개만 온보딩, 미완료·버킷 있음은 홈+저장), 설정 화면에 '온보딩 다시 보기'가 생겼다. 엔드포인트 수 87 유지 |
| 0.37 | 2026-12-28 | 지시 51 D-40 — 버킷 완전 삭제 확인 절차(한계 L8 해소): `DELETE /buckets/{id}/purge` 를 2단계 확인으로 바꿨다. 1차(토큰 없음)는 422 + 일회용 `confirmToken`(conftoken 재사용, 32바이트·1회용·5분·버킷 ID 묶임) + 미리보기(버킷 이름·노드·링크 수·`notesPreserved`·되돌릴 수 없음 경고), 2차(같은 토큰 + 재입력 버킷 이름)가 실행한다. 이름·토큰 불일치·만료·재사용은 422이고 불변, 활성 버킷·마이그레이션 진행 중은 409. 실행은 스토어·링크 파일을 보관 폴더(`purged/{bucketId}-{타임스탬프}/`)로 옮긴 뒤 `state='purged'`·`purged_at=now()`·`archived_at=NULL` 로 바꾼다 — 파일을 지우는 코드는 없다(보관 폴더 비우기는 사용자가 직접). 노트·업로드 원본은 보존(R-BKT-2). 엔드포인트 87 유지, DDL 변경 없음 |
| 0.38 | 2026-12-28 | 지시 56 — 빈 버킷 조회·경로 비노출·폴더 환경변수: ① 인제스트 0회 버킷(스토어 파일 없음)의 조회를 명세대로 고쳤다 — 노드 조회는 없는 노드와 같은 `404 node-not-found`, 그래프·간선·검색·통계·리포트는 `200` + 빈 결과(통계는 `graph.available=false`). 기존에는 조회 실패로 `503`(의존성 없음)이 나 명세 §2 오류 표와 어긋났다. 조회는 스토어 파일을 만들지 않는다(지시 55에서 추가) ② 응답에 스토어 폴더 경로를 싣지 않는다(W2) — `GET /stores/{bucketId}` 의 `storePath` 칸을 제거했고 버킷 응답에도 없다(§2 Bucket 표·§4.1 예시 정정) ③ 폴더 경로 환경변수 4종(D-42, 한계 L10 해소) — `STORES_ROOT`·`NOTES_ROOT`·`LINKS_ROOT`·`BACKUPS_ROOT`, 값이 비어 있으면 기본값, 있으면 절대 경로만 허용(상대 경로는 기동 거부, 오류 문구에 값 없음). 읽기는 `cmd/studio/main.go` 한 곳 ④ §4.5 파일명 규칙을 구현대로 명시 — 확장자의 점 보존, 연속된 점(`..`)은 `_`로 접음. 엔드포인트 87 유지, DDL 변경 없음 |
| 0.39 | 2026-12-28 | 지시 57 D-43 — 노트 제목·경로: ① 노트 테이블이 없으므로 제목의 원본은 본문이다. 제목 = 본문의 첫 ATX 1단계 제목 줄(코드 펜스 안 제외) 글자 → 없으면 첫 비어 있지 않은 줄(80룬) → 본문이 비면 노트 ID. 제어 문자 제거, 목록은 파일당 앞 64KiB만 읽는다. 생성은 본문에 제목 줄을 맞춰 쓰고, 저장은 본문 그대로 쓰고 제목을 다시 계산한다. 목록 `q` 는 이 제목에 대해 동작한다 ② 모든 노트 응답의 `path` 는 노트 루트 기준 상대 경로 `{bucketId}/{noteId}.md` 로 바꿨다(§4.11 예시 정정). 재색인 잡의 `source_ref`도 이 형식이고 워커는 노트 루트와 조인해 읽는다(루트 밖·심링크 거부) — 서버 절대 경로는 어떤 노트 응답에도 싣지 않는다. 엔드포인트 87 유지, DDL 변경 없음 |
| 0.40 | 2026-12-28 | 지시 58 D-44 — 노트 재색인 노트 루트 정렬: 서버 기본 노트 루트(실행 폴더 기준 `ws-local/notes`)와 워커 기본값(저장소 루트 기준)이 달라 노트 재색인이 다른 노트 폴더를 볼 수 있었다. 조립이 정한 노트 루트를 절대 경로로 실행기에 주입하고 실행기가 워커 환경에 `NOTES_ROOT`를 항상 넘긴다(업로드 루트 주입과 같은 자리·같은 방식 — 서버 환경변수 유무와 무관). 워커 기본값(단독 실행용)도 서버 기본값과 같은 폴더(`server/ws-local/notes`)로 맞췄다. 환경변수 값·절대 경로는 로그·응답에 싣지 않는다. 통합 테스트 흐름 C 신설(노트 재색인 — 실제 워커). 엔드포인트 87 유지, DDL 변경 없음 |
| 0.41 | 2026-12-28 | 지시 59 D-45 — 노트 재색인이 워커를 실제로 띄운다: 재색인 핸들러는 잡 행(`kind=note`, `queued`)을 넣은 뒤 문서 업로드와 같은 방식으로 워커 실행기를 바로 부른다(`Start(jobId)`). 조립은 문서 업로드와 같은 실행기를 노트 핸들러에도 연결한다 — 이 연결이 없던 동안 재색인 잡은 실제로는 `queued`로 영원히 남는 결함이 있었다. 실행기가 없으면 기존처럼 `queued`로 둔다. 아직 끝나지 않은 재색인 잡을 막는 정책은 문서 업로드에도 없다 — 그대로 새 잡을 만든다. 노트 루트 전달(지시 58 D-44)은 유지. 통합 테스트 흐름 C 2종(가짜 실행기·실제 워커). 엔드포인트 87 유지, DDL 변경 없음 |
| 0.42 | 2026-12-28 | 지시 60 D-46 — 문서·노트 추출 노드 gid 결정적화: 같은 문서를 다시 올리거나 같은 노트를 다시 재색인해도 같은 문장·유형·라벨이면 같은 gid가 나와 MERGE가 중복을 막는다(D-35의 원리를 문서·노트 잡으로 넓힘). source_id는 `'{kind}\n{원본 식별자}\n{유형}\n{정규화한 라벨}'` — 노트는 source_ref 그대로, 문서는 파일명(잡 ID 제외). 라벨 정규화는 NFC·공백 압축·casefold. 해시·인코딩은 저장소 ETL(make_etl_gid) 재사용. 한 추출 결과 안 중복은 첫 번째만(로그에 건수만). 기존 무작위 gid 노드는 변환·삭제하지 않고 원본에서 사라진 개념도 재색인으로 지워지지 않는다 — 알려진 한계 L11로 명기. 인제스트 절(§4.5)에 gid 규칙 명문화. 엔드포인트 87 유지, DDL 변경 없음 |
| 0.43 | 2026-12-28 | 지시 62 D-48 — 호스트·Origin 검사(R-AUTH-4): 모든 요청에 대해 `Host`·`Origin` 헤더를 검사하는 미들웨어를 추가했다. 기본 허용 목록은 `localhost`·`127.0.0.1`·`[::1]`(대소문자 무시)이고 환경변수 `ALLOWED_HOSTS`(쉼표 구분, 포트 없이, 스킴·경로·와일드카드 금지)로 더할 수 있다. `Host`가 비었거나 허용 목록에 없으면, 또는 `Origin`이 있되 같은 목록에 없으면(스킴은 `http`·`https`만) `403 forbidden`을 반환한다 — 응답 본문에 요청이 보낸 Host·Origin 값을 싣지 않는다. 루프백 바인딩만으로는 DNS 리바인딩을 막지 못하므로 리버스 프록시를 쓰는 경우를 대비한 검사다. §5에 명기, 오류 표에 `forbidden` 추가. 엔드포인트 87 유지, DDL 변경 없음 |
| 0.44 | 2026-12-29 | 지시 63 D-49 — 호스트 가드 마무리: ① 거부 응답이 문제 패키지의 표준 형식이 되고 코드가 `host-not-allowed`(403)다 — 다른 403(`single-user-locked`)과 구분된다. 본문에 요청이 보낸 Host·Origin 값은 여전히 싣지 않는다. 오류 표 갱신 ② 웹을 `localhost`가 아닌 주소로 열면 브라우저의 Origin 헤더가 백엔드까지 전달되므로 그 호스트 이름을 `ALLOWED_HOSTS`에 넣어야 한다(§5에 주의 명기, 웹은 이 경우 안내 문구를 보여준다) ③ `ALLOWED_HOSTS` 읽기는 `main.go` 한 곳으로 옮겼다 — 조립은 검증된 목록을 설정으로 받는다(통합 테스트가 실행 환경에 좌우되지 않는다). 엔드포인트 87 유지, DDL 변경 없음 |
| 0.45 | 2026-12-29 | 지시 64 D-50 — 검수 승인 등 스토어 연산의 잠김 재시도 누락 수정: 스토어에 닿는 공개 메서드 전부(Promote·EnsureExternalRef·ListEdges·CountEdges)가 잠김(ErrStoreBusy)에 대해 같은 재시도를 거치게 했다 — 커밋 직후 비동기 태그 재계산·위키 재생성이 스토어를 잡은 동안 검수 승인이 들어오면 502가 되던 결함을 막는다. 각 연산이 멱등임을 확인하고 주석에 근거를 적었다(읽기·MERGE·SET). 재시도 횟수·대기 시간은 바꾸지 않았다. §2.4 오류 표의 `store-busy` 설명을 '짧은 재시도 뒤에도 잠겨 있을 때'로 사실에 맞게 다듬었다. 엔드포인트 87 유지, DDL 변경 없음 |
| 0.46 | 2026-12-29 | 지시 66 D-52 — 응답 스키마를 실제 응답으로 채우고 계약 검사로 묶었다: §6.2 '응답 스키마와 계약 검사' 절 신설. 하네스 클라이언트가 호출마다 (메서드·경로 패턴·상태·본문)을 기록하고, 통합 테스트 5개 흐름의 정리 단계가 그 기록의 2xx JSON 응답 전부를 `openapi.json` 스키마로 검사한다. 부른 연산 38개(총 87개 중) 전부 2xx 스키마를 가졌고, 공통 응답 모양은 `components.schemas` 45개로 모았다(기존 2개에서 43개 추가). 스키마 없는 연산을 부르면 실패하고, 스키마에 없는 필드·타입 불일치·필수 누락도 실패다(실패 문구 `메서드 경로: 필드 경로 — 사유`, 값 원문 80자). 기존 스키마와 어긋난 것은 서버가 아니라 스키마를 실제에 맞췄다 — `GET /notes`는 배열이 아니라 `{count, items}` 객체였다. `204`(버킷 영구 삭제·인제스트 커밋)는 본문이 없어 검사 대상이 아니다. 남은 49개 연산은 통합 테스트가 아직 부르지 않는다. 서버 응답·핸들러 동작·엔드포인트·필드·테이블·열은 그대로이고 새 의존성도 없다. 엔드포인트 87 유지, DDL 변경 없음 |
| 0.47 | 2026-12-29 | 지시 67 D-53 — 응답 스키마 2차분과 응답 코드 정정: 흐름 D(`cmd/studio/e2e_flow_d_test.go`, 주제별 함수 — 태그·워크스페이스·설정·검수·알림·백업·스토어·인제스트·세션·심볼·위키·마이그레이션)를 추가해 부르는 연산을 38개에서 62개로 넓혔고, 새 연산 24개의 2xx 스키마를 실제 응답으로 채웠다(`components.schemas` 45개에서 68개로 23개 추가). 계약 검사가 검사하는 응답은 93개에서 140개로 늘었다. 붙이지 않은 25개와 그 이유는 §6.2 표에 적었다(실제 비밀번호 필요, 전역 행 변경, 외부 도구·네트워크, 원본 파일 되돌리기). 응답 코드는 핸들러 실측으로 정정했다 — 핸들러가 `204`만 내보내는데 문서에 `200`이 남아 있던 12개 연산(POST `/backups`·`/buckets`·`/nodes/{gid}/links`·`/tags`의 남는 `200` 삭제, 로그아웃·비밀번호 변경·알림 읽음·검수 거부·태그 수정·태그 삭제·인제스트 잡 취소·인제스트 커밋·백업 삭제를 `204`로 교체). `NodeContext`의 항상 나오는 9칸을 `required`로. 서버 응답·핸들러 동작·엔드포인트·필드·테이블·열은 그대로이고 새 의존성도 없다. 엔드포인트 87 유지, DDL 변경 없음 |
| 0.48 | 2026-12-29 | 지시 69 D-55 — 검수 판정이 그래프 스토어에 반영되는지 통합 테스트로 묶었다: §4.6에 '판정 뒤 노드 상태'를 명문화했다. 판정의 효과는 큐가 아니라 노드에서 확인한다 — 편집 승인 뒤 `GET /nodes/{gid}`는 200이고 `confidenceTag`=EXTRACTED·`confidence`=0.9로 갱신되고(가), 거부 뒤에는 노드가 살아 남고(200) 태그·신뢰도가 판정 전 값 그대로다(나, 요구사항 F6 원본 보존). 이미 판정된 항목에 편집·거부를 다시 보내면 409(다), 없는 gid에 거부를 보내면 404(라)다. 통합 테스트 `TestE2EFlowDReview`가 이 네 가지를 단언한다 — 판정 전 태그·신뢰도를 노드 상세로 읽어 두고 비교하고, 기존 단언은 지우거나 약하게 바꾸지 않았다. 서버 응답·핸들러 동작은 바꾸지 않았다(네 기대가 처음부터 성립했다). 엔드포인트·필드·테이블·열·설정 키 추가 없음, 새 의존성 없음. 엔드포인트 87 유지, DDL 변경 없음 |
| 0.49 | 2026-12-29 | 지시 70 D-56 — 검수 연산의 오류 응답 코드를 openapi에 적고 계약 검사가 '문서에 없는 응답 코드'를 집계하게 했다: 오픈API의 검수 3개 연산에 핸들러 실측 오류 코드를 넣었다 — `/review/items/{gid}/approve`에 404·409·500, `/review/items/{gid}/reject`에 404·409·500, `/review/items/{gid}/edit`에 400·404·409·500을 추가했다(기존 200·201·204·401·502는 그대로). 본문은 다른 연산의 401·502가 쓰는 `Problem` 스키마를 그대로 참조했고 새 스키마 컴포넌트는 없다. §4.6에 오류 응답 코드 표와 승인 단독 경로의 신뢰도 1.0 확인을 적었다. 계약 검사에 두 가지를 더했다 — 통합 테스트가 받은 (메서드, 경로, 상태 코드) 중 문서 응답 표에 없는 것을 집계해 정렬해 출력하고(검수 연산 3개는 실패), 문서가 문제 응답 본문을 적어 둔 4xx·5xx를 `Problem` 스키마로 검사한다(검수 연산만 실패). 흐름 A의 승인 단계가 승인 뒤 노드 상세의 `confidenceTag`=EXTRACTED·`confidence`=1.0까지 확인한다. 서버 응답·핸들러 동작은 바꾸지 않았다. 엔드포인트(경로·메서드)·테이블·열·설정 키 추가 없음, 새 의존성 없음. 엔드포인트 87 유지, DDL 변경 없음 |
| 0.50 | 2026-12-29 | 지시 71 D-57 — 지시 70이 집계한 문서 불일치를 해소하고 계약 검사를 모든 연산으로 올렸다: 없는 `gid`에 노드 상세·원문 확장 컨텍스트가 내는 `404`를 오픈API에 넣었다(§3.4). 완전 삭제 확인 `422`는 확장 멤버 `confirmToken`·`expiresAt`·`preview`를 싣는데 문서의 그 422는 평범한 문제 응답을 참조했으므로, 새 스키마 컴포넌트 `PurgeConfirmProblem` 하나를 추가해 참조하게 했다(§4.2) — 문제 응답 표준 필드에 위 세 개를 더한 형태이고 `preview` 내부는 핸들러 `purgePreview` 구조와 단위 테스트가 고정한 값이다. 서버 응답은 바꾸지 않았다(서버가 실제 동작이 맞고 문서를 실제에 맞췄다). 계약 검사(§6.2)는 문서에 없는 응답 코드와 오류 본문 불일치를 모든 연산에서 실패로 처리하고 예외 목록을 없앴다. `components.schemas` 68개에서 69개로 한 개 늘었고 연산 87개·경로 72개는 그대로다. 엔드포인트(경로·메서드)·테이블·열·설정 키 추가 없음, 새 의존성 없음. 엔드포인트 87 유지, DDL 변경 없음 |
| 0.51 | 2026-12-29 | 지시 72 D-58 — 통합 모드·마이그레이션의 확인 토큰 1차 단계를 통합 테스트로 부르고 오픈API를 실제 응답에 맞췄다: 세 연산(`PUT /workspace/integration-mode`·`POST /migration/physical`·`POST /migration/restore-logical`)의 성공 코드가 오픈API에는 `200`인데 핸들러는 전부 `202`를 내보냈다 — 명세 본문(§4.3·§4.7)이 `202`와 같으므로 오픈API를 맞췄고 서버는 그대로다. 핸들러를 끝까지 읽고 내는 코드 전부를 적었다 — 통합 모드 변경에 `400`·`500`, 물리 통합에 `400`·`404`·`409`·`422`·`500`, 복원에 같은.setCode, 진행 상태 조회에 `404`·`500`. 내지 않는 코드는 적지 않았다. 토큰 1차 `422` 본문은 새 스키마 컴포넌트 `ConfirmTokenProblem` 하나를 추가해 참조한다 — 문제 응답 표준 필드에 `confirmToken`·`expiresIn`(항상 300)·`preview`를 더한 형태고, `preview`는 세 연산이 싣는 키의 합집합이며 공통 키만 `required`로 두었다(2차의 토큰 불일치·만료는 확장 멤버 없이 표준 필드만 싣는다). 새 통합 테스트 흐름 E(`cmd/studio/e2e_flow_e_test.go`)가 토큰 없는 물리 통합 `422`와 세 필드, 소스 2개 미만의 `400`, 틀린 토큰의 `422`, 없는 마이그레이션 ID의 복원·조회 `404`를 단언하고, 1차 뒤 통합 모드 값이 그대로인 것도 확인한다. 토큰을 소진해 실행하는 2차 요청은 부르지 않는다(통합 모드를 실제로 바꾼다). `components.schemas` 69개에서 70개로 한 개 늘었고 연산 87개·경로 72개는 그대로다. 서버 응답·핸들러 동작은 바꾸지 않았다. 엔드포인트(경로·메서드)·테이블·열·설정 키 추가 없음, 새 의존성 없음. 엔드포인트 87 유지, DDL 변경 없음 |
| 0.52 | 2026-12-29 | 지시 73 D-59 — 오픈API에 들어 있던 깨진 참조 세 건을 고치고 문서 자체의 구조 검사를 단위 테스트로 묶었다: `PUT /workspace/integration-mode`·`POST /migration/physical`·`POST /migration/restore-logical` 의 `202`가 본문 형식 `application/problem+json`에 스키마 `$ref: "job"`으로 적혀 있었다 — `job`은 `components.schemas`에 없는 이름이고 접두도 없는 깨진 참조이며, 성공 응답인데 오류 형식이란 것도 어긋나다. 통합 테스트가 토큰을 소진하지 않는 2차 요청을 부르지 않아 계약 검사가 이 응답을 읽지 못했으므로 아무 테스트도 잡지 못했다. 형식을 `application/json`으로, 스키마를 처리기가 `202` 뒤에 실제로 쓰는 JSON에서 읽은 `WorkspaceSwitchJob`(통합 모드 전환 — workspacehandler 160행 논리 분기는 jobId·status·mode, 222행 물리 분기는 거기에 migrationId)·`MigrationJobStart`(병합 246행은 migrationId·status·snapshotId·sourceBucket·targetBucket·steps, 복원 577행은 migrationId·status·snapshotId·restores)로 바꿨다. 서버는 그대로다. 새 스키마 컴포넌트는 이 둘뿐이고 `components.schemas`는 70개에서 72개다. 새 단위 테스트 `server/internal/openapi/structure_test.go`가 문서 구조를 네 가지로 검사한다(서버를 띄우지 않음, DB 불필요) — ① 모든 `$ref`가 `#/components/schemas/이름` 형식이고 그 이름이 문서에 있다, ② `2xx` 응답 본문 형식에 `application/problem+json`이 없다, ③ `4xx`·`5xx` 응답에 본문이 있으면 형식이 `application/problem+json`이다, ④ `components.schemas`의 모든 스키마가 어딘가에서 참조된다. 검사가 처음 잡은 위반은 6건(깨진 참조 3 + 그 세 곳의 2xx 문제 형식 3)이었고 ③④는 위반 0건이었다. 검사는 문서 사본에 위반을 주입해 실제로 잡는지도 함께 단언한다 — 검사를 쓰기만 하고 타지 않은 채로 통과라고 우기지 않기 위해서다. 엔드포인트(경로·메서드)·테이블·열·설정 키 추가 없음, 새 의존성 없음, 서버 응답 변경 없음. 엔드포인트 87 유지 |
| 0.53 | 2026-12-29 | 지시 74 D-60 — 본문이 있는데 2xx 스키마가 없던 연산에 스키마를 붙이고 응답 코드를 실측에 맞췄다: 처리기를 한 건씩 끝까지 읽고 연산 11개의 성공 코드·본문·오류 코드를 적었다. 실행으로 검증한 네 개는 새 통합 테스트 흐름 F(`cmd/studio/e2e_flow_f_test.go`, 자기 버킷·자기 테스트 세션만 사용)가 부른다 — `PATCH /buckets/{bucketId}` 200(이름 변경과 목록 재조회 일치, 수정할 열 없는 요청 `400`), `POST /buckets/{bucketId}/restore` 200(아카이브 뒤 복원과 재조회, 활성 버킷·없는 버킷 `404`), `POST /ingest/repositories` 200(원격 주소 `422`, 필수 칸 없음 `400`, 임시 저장소 루트 아래 폴더로 성공), `POST /auth/login` 401(틀린 비밀번호 — 하네스는 세션을 DB에 직접 만들어 로그인을 호출하지 않으므로 이 한 건이 유일한 로그인 기록이다. 시도 횟수 제한·잠금은 코드에 없고 대조 실패 시 세션을 만들지 않으므로 다른 테스트에 영향이 없다). 코드 읽기로 적은 일곱 개는 전역 상태·외부 호출이라 부르지 않았다 — `POST /auth/setup`·`PATCH /workspace`·`DELETE /notifications/purge`·`POST /notifications/read-all`·`POST /backups/{backupId}/restore`·`PUT /settings`·`POST /settings/llm-backend/test`. 응답 코드를 정정한 두 곳: `POST /auth/setup`은 오픈API에 `200`이 있었으나 핸들러가 `201`을 내보낸다(명세 본문도 성공 코드를 적지 않고 '이후 409'만 적으므로 서버가 맞다) → 오픈API를 `201`로 고쳤고, 내지 않는 `401`을 삭제했다(미들웨어가 `/api/v1/auth/*` 전체를 면제하므로 이 연산은 `401`을 낼 수 없다). 명세의 `POST /ingest/repositories` `202 {jobId, status, kind}` 문구는 연결(`POST /buckets/{bucketId}/ingest/repos`) 쪽 것이므로 연결 해제의 `200`은 그대로다. 두 건 모두 서버는 실제 동작이 맞았고 문서를 실제에 맞췄다. 스키마는 기존 것 두 개(`Bucket`·`Workspace`)를 재사용하고 새 여덟 개를 추가했다(`BucketRestoreResult`·`RepoDisconnectResult`·`LoginResult`·`AccountCreateResult`·`NotificationBatchResult`·`BackupRestoreResult`·`SettingsUpdateResult`·`LlmBackendTestResult`) — `components.schemas`는 72개에서 80개다. 연산 87개·경로 72개 유지, 서버 응답·핸들러 동작 변경 없음, 엔드포인트(경로·메서드)·테이블·열·설정 키 추가 없음, 새 의존성 없음. §6.2의 '스키마 미부착' 표는 본문 없는 `204` 11개로 줄었고 실행 검증과 코드 읽기를 열로 구분해 적었다 |
| 0.54 | 2026-12-29 | 지시 75 D-61 — 공유하던 알림 스키마를 연산별로 나눴다: 지시 74가 붙인 `NotificationBatchResult` 를 `DELETE /notifications/purge` 와 `POST /notifications/read-all` 이 공유했는데 두 처리기가 각자 다른 키 하나만 싣는다(ntfhandler Purge 149행 `purged`, MarkAllRead 120행 `markedRead`). 그러므로 두 칸 모두 `required`로 둘 수 없어 비워 두었는데 그건 '한쪽만 있어도 통과'라는 뜻이라 계약 검사가 약해진다. 연산별 스키마 `NotificationPurgeResult`(`purged`)·`NotificationReadAllResult`(`markedRead`)로 나누고 각각 그 키를 `required`에 넣었다 — 기존 공유 스키마는 삭제했고 새 스키마는 이 둘뿐이다. `components.schemas`는 80개에서 81개, 연산 87개·경로 72개 유지. 서버 응답·핸들러 동작 변경 없음, 엔드포인트(경로·메서드)·테이블·열·설정 키 추가 없음, 새 의존성 없음 |
| 0.55 | 2026-12-29 | 지시 80 D-66 — 검수 큐 항목 스키마 `ReviewItem`의 `required`에 `confidenceAtSubmit`을 넣었다(reviewhandler `itemResponse`의 포인터 필드 — 값이 없어도 키를 항상 싣고 없으면 `null`이다). 웹 대조 검사의 B(웹 필수·스키마 선택)가 이 한 건에서 잡았고 판정 기준(서버 실제)으로 필수로 정했다. 이 연산(`GET /review/queue`)은 통합 테스트가 부른다(흐름 A·D). 웹 대조 검사기 자체도 함께 넓었다 — 응답 필드 어긋남을 실패 처리로 올리고, 검사를 최상위 안 한 단계(객체·객체 배열 내부)까지 넓혔고, 직접 `fetch` 호출도 경로 대조에 넣었다. 그 결과 지시 79가 뽑은 5건과 깊이 확장분의 4건(`callees[]`·`callers[]`의 `resolution`, 위키 목록 항목 `bucketId` 포함)을 웹 쪽에서 해소했다 — 서버 응답 필드 추가·삭제는 없다. 스키마 변경은 위 한 건뿐이고 키 순서는 보존했다. 연산 87개·경로 72개 유지, 엔드포인트·테이블·열·설정 키 추가 없음, 새 의존성 없음 |
| 0.56 | 2026-12-29 | 지시 84 D-70 — 노드 유형 표기 차이를 한계 L12로 기록하고, 코드 읽기로만 적었던 연산 둘을 실행으로 검증했다: ① §10 알려진 한계에 L12를 추가했다 — 요구사항 5.5의 열거형(Concept 등 10종)은 '초안' 표현이고 실제 값은 LLM 프롬프트 한글 5종(`llm.py:48`), 저장소 ETL 원본 유형·기본값 `node`(`repo_etl.py:243`)로 갈리며 서버·웹은 열거형 검사를 하지 않는다. 유형 문구를 바꾸면 결정적 gid 계산이 바뀌어 기존 노드 gid가 전부 달라지므로 열거형을 맞추지 않는다. §3 Node 표 `type` 행에 'L12 참조'를 덧붙였다(행 내용 유지). 코드 변경 없다. ② 흐름 E(`cmd/studio/e2e_flow_e_test.go`)에 단계를 둘 추가했다 — `GET /migration/snapshots` 200 + 구조 단언(상위 키 `items`·`count`, 항목 키 `id`·`state`·`byteSize`·`createdAt`, 계약 검사가 `SnapshotList`로 검사)와 `PATCH /workspace` 같은 값 되쓰기(GET으로 현재 이름 읽기 → 같은 이름 PATCH → 200 + 응답 이름 일치 + 재조회 일치 + 빈 이름 400). 처리기가 받는 필드는 `name` 하나이고 `UPDATE`도 `name`·`updated_at`뿐이라 다른 전역 상태를 건드리지 않는다. 명세 §6.2 표의 `PATCH /workspace` 검증 열을 실행으로 바꾸고 나머지 여섯 개는 코드 읽기 유지로 적었다. 스키마 변경 없음(`SnapshotList`·`Workspace`가 실제 응답과 이미 일치), 서버 응답·핸들러 동작 변경 없음, 연산 87개·경로 72개·테이블·열·설정 키 추가 없음, 새 의존성 없음 |
| 0.57 | 2026-12-29 | 지시 85 D-71 — 깨진 문장 세 곳과 한자 2건을 고쳤다: ① L12의 영어 접속어 오용 1건을 '열거하지만'으로, '유형 문구가gid 계산에 바뀌면' 이하를 '문서 노드의 gid는 유형을 재료로 계산하므로 유형 표기를 바꾸면 기존 노드의 gid가 전부 달라진다. 그래서 지금은 열거형에 맞추지 않는다'로 다듬었다(뜻은 그대로). ② §1.3 배포 형상도의 한자 단어 1건(세 글자)을 '고성능'으로 고쳤다(TECH-STACK 문서의 같은 문구도 함께). 새 도구 `tools/CHECK-DOC-CHARS.js`(문자 검사)와 `tools/CHECK-SCHEMA-DOC.js`(스키마 문서 ↔ 마이그레이션 정적 대조)를 추가했고 이 문서는 둘을 통과한다. 스키마 대조 결과 차이는 0건(테이블 17·열 137·열거형 14·인덱스 20·이름 붙은 CONSTRAINT 54). 엔드포인트 87 유지, DDL 변경 없음, 새 의존성 없음 |
| 0.58 | 2026-12-29 | 지시 87 D-73 — 전역 상태를 바꾸는 연산 여섯 개를 격리 스키마 통합 테스트 흐름 G(`cmd/studio/e2e_flow_g_test.go`)로 실행 검증하고 검증 열을 '실행'으로 고쳤다: `POST /auth/setup` 201·같은 요청 409, `POST /auth/login` 200(세션 쿠키), `PUT /settings` 200·잘못된 본문 400, 알림 직접 심기 후 `POST /notifications/read-all` 200·`DELETE /notifications/purge` 200·목록 재조회, `POST /settings/llm-backend/test` 200(가짜 서버 주소 — 외부 호출 없음), `DELETE /buckets/{bucketId}/purge` 아카이브(200) 뒤 확인 절차 422·실행 204. 부르지 않는 것은 `POST /backups/{backupId}/restore`·`DELETE /backups/{backupId}` 하나씩 남아 있다(복원은 파일·DB 전체 — 다음 지시 근거로 restore.go 조사 결과를 §6.2에 적었다). 명세 본문과 서버가 어긋난 곳은 없었다(아카이브 200이 표와 일치). 새 오픈API 스키마·엔드포인트·테이블·열·설정 키 추가 없음, 새 의존성 없음 |
| 0.59 | 2026-12-29 | 지시 88 D-74 — 서버가 시작 때 워크스페이스 행을 보장한다: 행이 하나도 없으면 이름 '기본 워크스페이스'·id `ws-`+ULID·통합 모드 열 기본값으로 한 행을 만들고, 있으면 아무것도 하지 않는다(기존 값 보호). 유일 인덱스가 동시 시작을 막는다(ON CONFLICT DO NOTHING). §4.1에 사실 3줄을 추가했다. 워크스페이스 행을 만드는 곳은 `db/seeds/001_workspace.sql` 한 곳뿐이었고 그 파일은 문서 절차(D4)에 없었다 — 문서대로 설치한 새 DB에서 버킷 생성이 500이 되던 첫 실행 결함을 서버가 스스로 메운다. 새 통합 테스트 흐름 H(`e2e_flow_h_test.go`)가 빈 스키마 첫 실행 경로를 검증한다. 새 오픈API 스키마·엔드포인트·테이블·열·설정 키 추가 없음 |
| 0.60 | 2026-12-29 | 지시 89 D-75 — 백업 복원·삭제를 격리 스키마 + 임시 폴더에서 실행 검증하고 검증 열을 '실행'으로 고쳤다: 새 통합 테스트 흐름 I(`cmd/studio/e2e_flow_i_test.go`)가 버킷 생성 후 노트·업로드·링크·스토어 파일 심기 → 백업 생성(succeeded 확인) → 파일 수정·삭제·추가 → 복원 202 + 파일 단언(수정본 되돌아옴·삭제본 복원됨·새 파일은 제자리) → 없는 id 404 → 스토어 실행 중 409 → 매니페스트 불일치 422 → 삭제 204 + 목록에서 사라짐 + 폴더 삭제. 명세 본문과 서버가 다른 한 건을 발견했다 — 없는 백업 삭제 시 서버는 404를 내지만 명세 §2.5는 멱등(204)을 말한다(보고만 하고 고치지 않음). 백업 뒤에 새로 생긴 파일은 매니페스트에 없으므로 제자리에 남는다(복원이 지우지 않음)는 사실을 §4.10에 한 줄 추가했다. 검증 열을 '실행'으로 바꾼 것은 `POST /backups/{backupId}/restore`·`DELETE /backups/{backupId}` 둘이다. 오픈API에 `DELETE /backups/{backupId}`의 404가 없는데 서버가 내므로 계약 검사가 미문서 코드로 잡을 수 있어 직접 요청으로 우회했다(호출 기록에 남기지 않음 — 보고 대상). 새 오픈API 스키마·엔드포인트·테이블·열·설정 키 추가 없음, 새 의존성 없음 |
| 0.61 | 2026-12-29 | 지시 90 D-76 — DELETE 연산을 명세 §2.5(멱등)에 맞췄다: 없는 대상을 지우는 DELETE는 성공 코드를 그대로 낸다(본문 없는 연산은 204). 고친 서버 — 태그 삭제·태그 규칙 삭제·백업 삭제·인제스트 잡 취소가 없는 id에 204를 낸다(이전 404). 버킷 아카이브(본문 있는 삭제)는 이미 아카이브된 버킷에 200과 현재 상태 본문을, 아예 없는 버킷에 404를 낸다 — 이 예외를 §2.5에 한 줄로 적었다. purge는 확인 토큰 2단계 연산이라 고치지 않고 보고만 했다(없는 버킷 404, 토큰 재사용 422 — 기존과 동일). 오픈API — `DELETE /buckets/{bucketId}`에 404를 추가했다(없는 버킷), `DELETE /tags/rules/{ruleId}`에서 404를 뺐다(멱등). 기존 단위 테스트 중 삭제 404를 기대하던 넷을 204로 바꿨다(`backuphandler_test.go` TestDeleteNotFound, `ingesthandler_test.go` TestCancelJobNotFound, `taghandler_test.go` TestDeleteNotFound, `taghandler/rules_test.go` TestDeleteRuleNotFound) — 지시 (라)에서 허용한 기대값 변경이다. 새 통합 테스트 흐름 J(`e2e_flow_j_test.go`)가 연산별 멱등성을 확인한다(있는 대상 삭제 → 성공 코드, 같은 id 다시 삭제 → 같은 성공 코드, 없는 id 삭제 → 규칙대로). 조립에 백업 스토어 루트 주입(`SetBackupRoot`)은 v0.108에서 추가한 운영 결함 수정이다 — 백업 루트를 환경으로 바꾸면 삭제가 다른 폴더를 봤다. 새 오픈API 스키마 컴포넌트·엔드포인트·테이블·열·설정 키 추가 없음, 새 의존성 없음 |
| 0.62 | 2026-12-29 | 지시 91 D-77 — 버킷 완전 삭제(purge)의 멱등 동작을 정하고 흐름 J를 단언으로 바꿨다: ① purge 멱등 — 대상이 없거나 이미 완전 삭제됐으면(`state='purged'`) 확인 토큰을 묻지 않고 204를 낸다(§4.2 대상 조건 자리에 한 줄). 지울 것이 없으므로 확인할 것도 없고, 이 경로는 파일 이동·알림 발행·상태 변경을 하지 않는다(알림이 두 번 나가면 안 되므로). 그 결과 purge는 404를 내지 않게 됐고 오픈API 응답 코드 [204,401,409,422]가 실제와 같아졌다 — 오픈API 응답 코드는 고칠 것이 없었다. 확인 2단계는 그대로다(아카이브된 버킷은 여전히 토큰과 이름이 맞아야만 지워진다). ② 오픈API 정정 — `PurgeConfirmProblem`의 `required`에서 `confirmToken`·`expiresAt`·`preview`를 뺐다. 그 세 개는 1차 미리보기에서만 나오는 확장 멤버이고 확인 실패(이름 불일치·토큰 불일치·만료·재사용)의 422는 싣지 않는다. 기존 `required`가 두 형태를 한 스키마로 덮어 써서 확인 실패 422가 '필수 필드 누락'으로 오검출됐다(형제 `ConfirmTokenProblem`은 처음부터 세 필드를 필수로 두지 않았다). 컴포넌트 수 81 유지, 새 스키마 없음. ③ 버킷 아카이브 결함 수정 — 첫 호출의 `archived_at`(TIMESTAMPTZ)을 `string`으로 스캔하면 실패하고 그 오류가 무시되어 `archivedAt`이 빈 문자열로 나가면서 멱등 경로와 값이 달랐다. 같은 타입으로 읽어 두 경로가 같은 모양의 시각을 낸다. ④ 인제스트 잡 취소 — 이미 취소된 잡(`cancelled`)의 재호출이 204다. 지시 90의 '상태 조건 409 유지'와 지시 91 (나)의 '같은 id 다시 = 204'가 충돌해 지시 91을 골랐다. 실행 중(`running`) 잡의 409는 그대로다. ⑤ 흐름 J(`e2e_flow_j_test.go`)를 기록(t.Logf)에서 단언(t.Errorf)으로 다시 썼다 — 단계 이름에서 '고치기 전'을 뺐고, 계약 검사 제외 코드를 지워 모든 호출이 검사를 탄다(미문서 응답 코드 0건, 오류 본문 불일치 0건). 삭제 효과(목록·단건 조회·백업 폴더)와 없는 id 삭제가 다른 행을 건드리지 않음(목록 건수·대조군)도 단언한다. 단위 테스트에 재계산 요청 횟수를 세는 가짜 요청기로 '실제 삭제에만 재계산'을 확인하는 테스트를 하나 더했다. 기존 테스트 기대값을 바꾼 것은 없다 |
| 0.63 | 2026-12-29 | 지시 93 D-79 — §2.6에 '초 단위, 소수 초·오프셋 없음'을 명시하고 시각을 바꾸는 자리가 서버 공용 함수 하나로 정해졌음을 적었다. 서버가 내보내던 시각 모양이 자리마다 갈려 있었다(공백 구분 `+09`, ISO `+09:00`, 소수 초 있는 형태) — 전부 UTC 초 단위 `…Z` 한 모양으로 맞췄다. 값이 없는 시각의 표현은 그대로다. 오픈API에 `format: date-time`을 채웠다(이름이 `At`으로 끝나는 문자열 속성 24개) — 새 스키마 컴포넌트는 없고 컴포넌트 수 81 유지다. 엔드포인트·테이블·열·설정 키 추가 없음, 페이지네이션 변경 없음 |
| 0.64 | 2026-12-29 | 지시 94 (바) — 버킷 생성(`POST /buckets`) 응답의 `createdAt`이 빈 문자열로 나 갔었다. 이 필드는 필수·비널 불가인데 값을 채우지 않아 계약 검사가 잡지 못한 채로 지나갔고, 이제 생성 열의 반환값으로 채운다. 같은 응답의 통합 예외도 반환값을 쓰게 했다 |\n
| 0.65 | 2026-12-29 | 지시 96 D-82 — 명세 §2.3(커서 기반 페이지네이션)을 1단계로 좁혔다. 공용 도우미 `internal/pagination` 한 곳이 요청 규칙을 정한다: `limit` 없으면 50, 정수가 아니거나 1 미만이면 400(validation-failed), 200을 넘으면 200으로 낮춘다(오류 아님). `cursor`는 서버가 준 불투명 문자열(정렬 키+식별자를 URL 안전 base64로 감싼 것)이고 해석할 수 없으면 400. 오프셋이 아니라 키셋이고, 정렬 순서는 예전 그대로이며 정렬 키가 유일하지 않으면 식별자를 결정 키로 덧붙인다. 초과분 대신 쪽의 마지막 행으로 커서를 만든다(초과분 행을 쓰면 그 행이 다음 쪽에서 빠진다). 적용 여섯 — `/notifications`·`/review/queue`·`/wiki/pages`·`/backups`·`/buckets/{bucketId}/ingest/status`·`/notes`. 기존 키(`items`·`count` 등)는 그대로 두고 `nextCursor`(문자열 또는 null)·`hasMore`(불리언)을 덧붙이고 두 칸을 필수로 넣었다. `count`의 뜻은 여섯 곳 모두 그대로다 — 전부 이 쪽에 담은 건수. 기존 기본값·상한을 명세에 맞춘 곳: 위키 목록은 `LIMIT 200`이 하드코딩돼 있고 파라미터가 없었고, 백업 목록은 건수 제한이 없었으며, 검수 큐와 버킷 인제스트 상태는 상한이 없었다 — 네 곳 모두 기본 50·최대 200으로 맞췄다. 노트 목록은 테이블이 없어(결정 D-43) 파일 이름이 곧 정렬 키다 — 버킷 폴더 이름과 파일 이름으로 커서를 만든다. 오픈API에 여섯 연산의 `limit`·`cursor` 파라미터와 여섯 목록 스키마의 두 필드를 넣고 `components.schemas`는 81개 그대로다. 웹은 여섯 응답 타입에 두 칸을 추가하고 목록을 끝까지 받아오는 도우미 하나를 붙였다 — 화면 구조와 '더 보기'는 없다. 검증: 도우미 단위 테스트와 격리 스키마 통합 흐름 K(`cmd/studio/e2e_flow_k_test.go`)가 여섯 연산의 쪽 크기·식별자 집합·순서·마지막 쪽·잘못된 limit·깨진 커서·끼워 넣기를 확인한다. 적용하지 않은 목록(`/buckets`·`/stores`·`/tags`·`/migration/snapshots`·`/backups/archives`·`/graph/*`·`/nodes/*`·`/search`)은 다음 단계이다. 엔드포인트·테이블·열·설정 키 추가 없음, 마이그레이션 변경 없음, 새 외부 의존성 없음. 엔드포인트 87 유지 |
| 0.66 | 2026-12-29 | 지시 97 D-83 — 페이지네이션 2단계: 목록 연산 전부에 §2.3 규칙을 옮겼다. 작은 목록 여섯(`/buckets`·`/stores`·`/tags`·`/migration/snapshots`·`/backups/archives`·`/graph/communities`)은 앞의 여섯과 같은 규칙(기존 키 유지 + `nextCursor`·`hasMore`, `limit` 기본 50·최대 200, 불투명 커서, 키셋, 정렬 유지 + 결정 키)으로 자른다. 커뮤니티는 계산 결과를 식별자로 자르고, 폴백 경로(노드 수 초과 시 유형 분포)의 순서는 맵 반복이라 실행마다 달랐음 — 유형 이름 오름차순으로 고정했다(같은 입력에서 결정적). 주 경로의 라벨 선택도 식별자 비교로 명시했다. 스토어 조회 넷(`/search`·`/graph/neighbors`·`/nodes/{gid}/backlinks`·`/nodes/{gid}/links`)은 조회에 정렬이 없어 순서가 결정적이지 않다 — 커서로 자를 수 없으므로 `limit` 규칙(기본 50·최대 200·1 미만·비정수 400)만 맞추고 `nextCursor`는 항상 `null`, 잘렸는지로만 `hasMore`을 내보낸다. 검색의 예전 동작 중 200을 넘는 `limit`을 조용히 50으로 되돌리던 부분은 명세대로 200으로 낮춘다. 기존 기본값·상한을 맞춘 곳: 버킷·스토어·태그 목록(제한 없음), 스냅숏 목록(`LIMIT 100` 하드코딩), 아카이브 목록(제한 없음) — 다섯 곳 모두 기본 50·최대 200. 스토어 조회 넷의 예전 한도 해석(비정수·0을 조용히 무시)도 400으로 맞췄다. 오픈API에 열 연산의 `limit`·`cursor` 파라미터와 목록 스키마의 두 필드를 넣고 `components.schemas`는 81개 그대로다. 구조 검사에 영구 검사를 넣었다 — `items` 배열을 돌려주는 GET은 `limit` 파라미터와 두 필드(필수)를 가져야 한다(예외 목록 없음). 집계: 대상 16개 전부 충족. 웹은 버킷·스토어·태그·스냅숏·아카이브·커뮤니티 목록을 끝까지 받아오게 했고, 목록 쪽 나누기 도우미의 단위 테스트를 여섯 경우로 지켰다 — 한 쪽으로 끝남, 세 쪽 이어붙임, 더 있다고 하면서 커서 없음(오류), 같은 커서 반복(오류), 쪽 수 상한(오류), 중간 쪽 오류 전파. 반쯤 받은 목록을 성공처럼 내보내지 않는다. 검증: 격리 스키마 통합 흐름 K에 버킷·태그·스토어·스냅숏·아카이브 다섯 단계를 추가했다. 커뮤니티 쪽 나누기는 임시 스토어가 필요한 계산이라 단위 테스트로 지켰다(결정적 순서·쪽 자르기·`limit` 규칙). 엔드포인트·테이블·열·설정 키 추가 없음, 마이그레이션 변경 없음, 새 외부 의존성 없음. 엔드포인트 87 유지 |
| 0.67 | 2026-12-29 | 지시 98 D-84 — §2.5의 `Idempotency-Key`를 실제로 구현했다. 종이에만 있던 약속이었다 (Go 코드와 오픈API에 그 헤더가 0건이었다). 대상은 새로 잡 행을 만드는 `202` 연산 다섯 — `POST /buckets/{bucketId}/ingest/documents`·`/ingest/repos`·`POST /migration/physical`·`/migration/restore-logical`·`POST /backups`. 헤더는 없으면 기존과 완전히 같은 동작, 있으면 길이 1~128에 영문·숫자·밑줄·하이픈·마침표·쌍점만 쓰고 어기면 400. 같은 키 재전송은 새 행을 만들지 않고 202와 기존 잡의 현재 상태를 돌려주고, 문서 업로드의 두 번째 파일은 저장하지 않는다. 같은 키인데 대상(인제스트는 버킷·종류)이 다르면 409(idempotency-key-conflict) — §2.4 표의 409 줄에 이 코드를 더했다. 한계를 적었다: 본문 내용이 같은지는 비교하지 않고, 키는 만료하지 않는다. 저장은 새 테이블 없이 세 테이블의 nullable 열과 부분 유니크 인덱스로 한다(DB 스키마 문서 0.11). `POST /backups/{backupId}/restore`와 `POST /notes/{noteId}/reindex`도 새 행을 만들지만 이번에는 손대지 않았다. 오픈API에 다섯 연산의 헤더 매개변수와 409를 넣었다. 엔드포인트·설정 키 추가 없음 |
| 0.68 | 2026-12-29 | 지시 100 D-86 — §2.4 오류 코드 표를 실제 동작에 맞췄다. `rate-limited`(429)는 지시 100으로 실제로 내기 시작한다(`POST /auth/login` 한 곳). `not-implemented`(501)·`single-user-locked`(403)·`llm-backend-unavailable`(503) 세 개는 **예약 — 현재 내는 연산 없음**으로 표시하고 지우지 않는다(이름 자리 보존 — 이 사실은 문제 패키지 검사가 표와 코드 중 하나에 속는지 확인). §5.11 로그인 연속 실패 잠금을 새 절로 추가했다: 연속 실패 3회부터 `2^(n-3)` 초(상한 60초) 잠금, 잠금 중에는 비밀번호를 검사하지 않고 429 + `Retry-After`(남은 초), 잠금 중 시도는 횟수를 늘리지 않고 성공하면 0으로 돌린다. 재기동하면 초기화된다(메모리만 — 테이블 없음). §4.5의 'LLM 없으면 503' 문장을 실이에 맞게 고쳤다: 제공자가 `none`이면 업로드는 202지고 워커는 메타데이터만 수집한다. 이 서버는 요청 안에서 LLM 을 바로 부르는 연산이 없다(추출은 전부 워커, 요청 중에는 주소 확인만 — 닿지 않으면 `reachable: false`로 200). 오픈API에 로그인의 429 응답과 `Retry-After` 헤더를 넣었다. 엔드포인트·테이블·열·설정 키 추가 없음 |
| 0.69 | 2026-12-29 | 지시 101 D-87 — 스토어 조회 넷의 결정적 순서와 커서. 명세 2.3절 마지막 '순서가 결정적이지 않다' 문장을 뒤집었다: 검색은 점수 내림차순·동점이면 `gid` 오름차순, 이웃·역링크·나가는 링크는 라벨 오름차순·동점이면 `gid` 오름차순. 정렬은 핸들러가 메모리에서 하고 커서는 기존 형식을 쓴다(검색 점수는 문자열로 싣는다 — 왕복해도 값이 같다). 스토어 조회 상한은 없음(`relate --max-rows 0`)을 확인해 명세에 적었다. 오픈API에 넷의 `cursor` 파라미터와 `nextCursor` 설명을 고쳤다. 엔드포인트·테이블·열·설정 키 추가 없음, 마이그레이션 변경 없음. 엔드포인트 87 유지 |
| 0.70 | 2026-12-29 | 지시 102 D-88 — 스토어 조회 넷의 창 결함 수정. 명세 2.3절의 "스토어 조회 상한은 없음" 문장을 새 규칙으로 고쳤다: 스토어마다 한 번에 읽는 창을 5000건으로 정하고(응답 쪽 크기와 별개), 대상이 그보다 많으면 잘렸을 수 있어 warn 로그를 남긴다. 여러 스토어를 합치는 연산은 스토어마다 창을 적용한 뒤 합쳐 정렬한다. 엔드포인트·테이블·열·설정 키 추가 없음, 마이그레이션 변경 없음. 엔드포인트 87 유지 |
| 0.71 | 2026-12-29 | 지시 105 D-91 — 빈 텍스트 네 필드의 규칙을 정했다. 2절에 §2.7 을 새로 만들었다: `label`·`type`·`excerpt`·`reason` 은 오픈API에서 전부 `type: string` 이고 `nullable` 이 아니며, 값이 없으면 `null`이 아니라 빈 문자열로 준다. `excerpt`·`reason` 은 값이 없을 수 있고 빈 문자열이 정답이다. 노드의 `type` 은 반드시 유형이 있어야 하므로 빈 문자열로 나가는 것은 조립 결함이다(간선 계열 `type` 과 문제 응답의 `type` 은 대상 아님). `label` 은 이름 없는 노드가 있을 수 있고(외부 참조 노드·이름 없는 커뮤니티) 서버는 빈 문자열로 주고 화면만 `(이름 없음)`으로 표시한다. 계약 검사에 노드 계열 스키마의 빈 `type` 실패 검사를 추가했고 `label`·`excerpt`·`reason` 은 자리 수만 센다. 서버 응답·응답 필드·엔드포인트·오픈API 스키마·테이블·열·설정 키 추가 없음, 마이그레이션 변경 없음. 엔드포인트 87 유지 |
| 0.72 | 2026-12-29 | 지시 106 D-92 — 오픈API 오류 응답 선언 보강. 핸들러가 실제로 내는 상태 코드를 읽어 응답 표에 빠진 4xx·5xx를 더했다(92건 — 문제 코드쌍의 상태만 추가, 기존 응답은 지우거나 바꾸지 않음). 본문 스키마는 기존 Problem 계열을 참조한다(새 스키마 없음 — 81개 유지). 영구 검사(`internal/openapi/structure_test.go`)에 경로 매개변수 연산의 404 선언 검사를 추가했다 — 멱등 DELETE 다섯과 빈 결과 조회 다섯은 이름을 명시한 예외다. 명세 본문은 건드리지 않았다(동작 변경 없음, 엔드포인트·필드·스키마·테이블·설정 키·마이그레이션·의존성 변경 없음) |
| 0.73 | 2026-12-29 | 지시 107 D-93 — 부정 입력 훑기(흐름 N, `cmd/studio/e2e_flow_n_test.go`) 도입과 그 결과. 모든 연산을 잘못된 입력(형식 맞는 없는 식별자·형식 틀린 식별자·깨진 본문·빈 객체·유형 오류 본문·깨진 쿼리·아카이브된 버킷)으로 두드려 선언 없는 상태 코드와 500을 기계로 찾았다. ① 오픈API에 선언 없는 상태 코드 4건을 더했다(추가만 — 기존 선언은 지우거나 바꾸지 않음, 문제 본문은 Problem 참조): `POST /stores/{bucketId}/start` 404·409, `POST /stores/{bucketId}/stop` 404, `POST /stores/{bucketId}/restart` 404 — 지시 106이 놓친 스토어 제어 경로다. ② 잘못된 입력에 500을 내던 핸들러 2건을 명세대로 고쳤다(동작 변경 — 연산 이름 명시): `POST /backups`는 담을 것이 없는 환경에서 500 대신 202 + `failed` 레코드(명세 §4.10 — 비동기·폴링), `GET /code/symbols/{gid}/calls`는 스토어 파일 없음에서 503 대신 200 + 빈 결과(지시 56 W1 — 빈 그래프, 형제 연산 `SymbolImpact`와 동일 규칙). 각 수정에 단위 테스트 1개씩 더했다. 엔드포인트 87 유지, 스키마·테이블·열·설정 키·마이그레이션·의존성 변경 없음 |
| 0.74 | 2026-12-29 | 지시 108 D-94 — 오픈API 요청 본문(requestBody) 선언 보강과 부정 입력 훑기 본문 시험 확장. 원본은 코드다 — 핸들러가 본문을 읽는 쓰기 연산 27개 중 기존 선언이 없던 20개에 requestBody를 더했다(추가만 — 기존 선언은 지우거나 바꾸지 않음): 인증 셋업·로그인·비밀번호, 통합 모드·워크스페이스 이름, 물리·논리 마이그레이션, 검색, 링크 생성, 버킷 생성·수정, 저장소 연결·분리, 인제스트 커밋, 검수 편집, 태그 생성·수정·일괄, 설정, 백업. 스키마는 components.schemas에 이름 붙여 추가(81→101 — 새 Request 20개), 필드 이름·유형은 핸들러 구조체의 json 태그 그대로, 필수 필드는 핸들러가 없으면 400을 내는 필드만. 본문을 읽지 않는 쓰기 연산 15개는 선언하지 않고 영구 검사(structure_test.go)의 '본문 없음' 목록에 이름을 명시했다. 부정 입력 훑기의 본문 시험을 모든 쓰기 연산으로 넓혔다(JSON 본문 3종 + multipart 2종 — 요청 255→359건). 계약 검사에 2xx 요청 본문 검사를 더했다(컴포넌트 참조 선언만 — 기존 인라인 선언의 노트 필드 이름 차이는 표로 보고). 영구 검사의 404 검사 대상에 POST를 넣었다(멱등 POST 알림 읽음 한 건은 이유 있는 예외). 명세 본문은 건드리지 않았다(동작 변경 없음, 엔드포인트·테이블·열·설정 키·마이그레이션·의존성 변경 없음). 엔드포인트 87 유지 |
| 0.75 | 2026-12-29 | 지시 109 D-95 — 요청 본문 계약 차이 두 건을 닫고 본문 검사 한정을 없앤다. ① 노트 요청 선언 수정: 오픈API의 `POST /notes`·`PUT /notes/{noteId}` 가 본문 필드를 `bodyMarkdown` 으로 적고 있었으나 서버 구조체·웹은 `body` 다 (`bodyMarkdown` 은 위키 응답 필드) — 선언대로 보내면 본문이 비어 저장되는 틀린 선언이었다. 구조체대로 고쳤다 (`NoteCreateRequest`·`NoteSaveRequest`). 이것은 '기존 정의를 바꾸지 않는다' 의 예외다 — 틀린 선언이기 때문이다. ② 링크 생성 절(4.4)에 요청 본문을 적었다: `targetGid`(필수)·`linkType`(선택)·`note`(선택), 경로의 `{gid}` 는 출발 노드. ③ 요청 본문 검사(계약 테스트)의 '컴포넌트 참조 선언만' 한정을 없앴다 — `application/json` 본문이 선언된 모든 연산의 2xx 요청을 검사한다. ④ 영구 검사에 '요청 본문 스키마는 전부 컴포넌트 참조' 검사를 추가했고, 기존 인라인 선언 7개(purge·재구축·규칙 생성·규칙 수정·노트 생성·노트 수정·위키 생성)를 이름 붙은 스키마로 옮겼다 (내용은 그대로, 이름만). 핸들러 동작·응답 스키마·엔드포인트·테이블·열·설정 키·마이그레이션·의존성 변경 없음. 엔드포인트 87 유지 |
| 0.76 | 2026-12-29 | 지시 110 D-96 — 인증 경계를 계약 문서와 조립 경로 시험으로 고정. ① 오픈API에 `securitySchemes.sessionCookie`(쿠키 이름 `studio_session`)를 선언하고 최상위 `security`로 기본 적용 — 공개(인증 라우트 5종)에는 각 연산에 빈 `security: []`. 공개 여부는 코드(`authmw.isPublic`)에서 읽었다, 새로 정한 것이 아니다. ② 부정 입력 훑기에 인증 훑기를 더했다: 연산 전부를 세션 없이 불러 보호 선언 연산은 401+Problem·공개 선언 연산은 미들웨어 차단이 아님을 확인하고, 만료된 세션 쿠키와 깨진 쿠키 값을 쓰기 연산 전부와 GET 표본에 보낸다 — 이 검사가 오픈API 공개 목록과 미들웨어 공개 경로를 서로 묶는다. ③ 흐름 O를 추가했다: 로그인 쿠키 속성(HttpOnly·Secure·SameSite=Strict — Secure는 조건 무관 상수), 로그아웃 뒤 401, 비밀번호 변경 시 세션 전부 만료(현재 동작 — R-AUTH-6의 '다른 세션'보다 좁지 않음, 주석에 적음), 만료 세션 401. 미활동 30분 만료는 코드가 판정하지 않는다(`last_seen_at`은 갱신만, 절대 만료만 검사) — 시계 주입 구조가 없어 '주입 불가'로 보고한다. ④ 영구 검사에 '공개 선언 = 권한 목록(publicOperations)와 정확히 일치'를 추가, 명세 인증 절에 공개 연산 한 줄. 동작 변경 없음 — 핸들러·미들웨어·라우터는 그대로다 |
| 0.77 | 2026-12-29 | 지시 111 D-97 — 미활동 세션 만료를 구현하고 비밀번호 변경 경로의 인증 빈틈을 닫는다. ① 세션 검증에 미활동 조건(`last_seen_at`이 설정값 분 이내)을 더했다 — 값은 설정 테이블 `sessionTimeoutMinutes`(없거나 범위 밖이면 30분), 설정을 바꾸면 다음 요청부터 적용, 절대 만료 24시간은 그대로(둘 중 먼저 닿는 쪽). ② `POST /auth/password` 는 보호 연산이 됐다 — 유효한 세션 없으면 비밀번호 대조 전에 401, 현재 비밀번호 틀림은 로그인과 같은 연속 실패 계수기에 넣어 잠금 중 429 + Retry-After. 오픈API에서 이 연산의 빈 security를 지우고 429를 선언에 더했다. ③ 미들웨어의 공개 경로에서 이 경로를 뺐다(접근통제 강화 — 공개 경로 줄이는 방향만). ④ 명세 인증 절에 만료 정책(미활동+절대, 설정 적용 시점)·비밀번호 변경의 세션 요구와 429·모든 세션 만료를 실제에 맞게 적었다 |
| 0.78 | 2026-12-29 | 지시 112 D-98 — 급함 세 잠김 결함을 닫고 위키 재생성 창과 404 오류 코드를 고친다. ① 세션 미활동 한도의 허용 범위를 1~1440분으로 고정: 설정 핸들러는 범위 밖을 400 validation-failed로 거절하고, 세션 검증은 저장된 값이 범위 밖·숫자 아니면 30분으로 본다(지시 111의 '범위 밖이면 30분'을 범위 검사로 명시). 설정 절 표에 범위를 적었다. ② 위키 재생성의 지우기와 넣기를 한 트랜잭션으로 묶었다 — 조회가 '전부 지워진 중간 상태'를 못 보고, 실패하면 기존 페이지가 그대로 남는다(위키 절에 한 줄). ③ 404 오류 코드에 일반 코드 `not-found`를 더했다(problem 상수) — 위키 페이지·태그 규칙·작업 공간 등 이름 붙은 코드가 없는 일반 대상 12곳이 이 코드를 쓴다. 2.4절 표의 404 행에 추가. 상태 코드(404)는 불변 — 본문 type·title만. ④ 짝 영구 검사를 추가: `problem.New` 호출을 소스에서 훑어 명세 2.4절 표의 짝과 다르면 실패하고, 계약 검사(흐름 정리 단계)에 '오류 본문 type이 상태 코드에 허용된 코드인가'를 더했다. 표에 실제 내는 짝(validation-failed의 409·413·422)을 적었다 |
| 0.79 | 2026-12-29 | 지시 113 D-99 — 인제스트 제외 패턴을 실제로 동작하게 한다. ① 내장 시크릿 패턴 13종(`.env`·`*.pem`·`*secret*` 등)은 항상 적용 — 설정으로 끌 수 없다. 사용자 패턴은 설정 `ingest.excludedPatterns`(저장 키 `ingestExcludedPatterns`)에서 읽는다. ② 맞추는 규칙(공통): 글롭(`*`·`?`), 대소문자 무시, 경로를 `/`로 나눈 각 마디에 매칭, 패턴에 `/`가 있으면 상대 경로 전체에도 매칭, 역슬래시는 `/`로 바꿔서 본다. ③ 적용 자리 둘: 저장소 변환(`source_file`이 맞으면 노드·간선 미생성, 미리보기 `preview.skippedNodes`에 수 표시)와 문서 업로드(확장자 검사보다 먼저, `skipped`에 사유 `제외 패턴`). ④ 설정 저장 검증: 항목 50개 이하, 각 항목 앞뒤 공백 뗀 길이 1~200, 제어 문자 없음 — 어기면 400 validation-failed. ⑤ 맞춤 함수는 Go·Python 양쪽에 있고 같은 사례 표(`testdata/exclude-patterns.json`, 27건)로 묶인다. 시드된 값('빌드 출력','반복 문서')은 그대로 둔다 — 마이그레이션 없음 |
| 0.80 | 2026-12-29 | 지시 115 D-101 — 서버 재시작으로 끊긴 인제스트 잡·백업 정리를 명세에 적었다. 기동 때(요청 받기 전, 마이그레이션 정리와 같은 자리) 인제스트 잡의 running·queued 행을 failed('서버 재시작으로 중단됨')로 바꾸고 실패 알림을 잡마다 한 건씩 낸다 — 자동 재실행 없음(모르는 사이 LLM 호출 방지, D-25와 같은 방식, 원본 보존), preview_ready는 그대로. 백업은 파일·레코드 보존(상태만 failed, 삭제는 사용자). 정리 실패는 에러 로그 후 기동 계속, 건수는 info 로그 한 줄. 단일 서버 프로세스 전제(§3.1). 엔드포인트·상태값·마이그레이션 추가 없음 |
| 0.81 | 2026-12-29 | 지시 116 D-102 — 설정 절에 워커의 프로바이더별 동작을 적었다. 워커 추출이 `openai-compatible`를 실제 처리한다(`POST {endpoint}/v1/chat/completions`, `/v1` 끝말이면 미첨가, 키 없는 로컬 서버만 대상 — 키 필요한 서비스 미지원, 모델 빈 값이면 호출 없이 '모델명이 필요합니다'). 워커의 모든 LLM 요청은 스킴 검사·리다이렉트 미추종·고정 오류 사유를 쓴다(보안 규격 §4.2). 서버 Go 동작은 변화 없음 |
| 0.82 | 2026-12-29 | 지시 117 D-103 결정 6 — 설정 절에 공급자·모델명 조합 검사를 적었다: PUT 에서 바뀐 뒤의 값이 openai-compatible + 빈 모델명이면 400 validation-failed (저장하지 않음). 기존 조합이 저장돼 있어도 GET 은 그대로. 응답 모양 변화 없음 |
| 0.83 | 2026-12-29 | 지시 118 D-104 — 위키 생성 절에 노드 전부 읽기를 적었다: 재생성은 버킷 노드를 창(기본 5000)만큼씩 끝까지 따라 읽는다, 조회 실패 시 기존 페이지 유지. v0.131의 트랜잭션 묶기는 이 결함의 원인이 아니었다 (원인은 조회 상한 200) |
| 0.84 | 2026-12-29 | 지시 120 D-106 — 위키 생성 절에 개념 페이지 상한 제거를 적었다: 개념 페이지는 노드마다 하나(라벨 중복은 하나), 개수 상한 없음, 쓰기가 하나라도 실패하면 전체를 되돌리고 기존 페이지를 유지 |
| 0.85 | 2026-12-29 | 지시 122 D-108 — 복원 절에 무결성 대조 순서를 적었다: 복원은 매니페스트 바이트의 SHA-256을 backup.content_hash와 파일별 대조보다 먼저 비교하고(상수 시간) 다르면 기존 422로 거부한다. 백업 성공 시 같은 UPDATE 문에서 이 해시를 기록한다. 해시가 없는 이전 백업은 복원을 막지 않고 파일별 대조만 한다(경고 한 줄). content_hash는 응답에 싣지 않는다. 스키마·엔드포인트·응답 모양 변경 없음 |
| 0.86 | 2026-12-29 | 지시 123 D-109 — 2.4절 표에서 409·413·422 행의 `validation-failed` 를 빼고 상태별 일반 코드를 적었다: 409 `conflict`, 413 `payload-too-large`, 422 `unprocessable`. `validation-failed` 는 400 행에만 남는다. 상태 코드와 응답 본문의 다른 칸은 바뀌지 않고 `type` 만 바뀐다. 이름 붙은 코드가 뜻에 정확히 들어맞는 자리는 그쪽을 계속 쓴다(`upload-too-large`·`store-busy` 등). 완전 삭제 1차 응답(미리보기·확인 토큰을 싣는 422)은 코드가 `unprocessable` 로 바뀌고 추가 칸은 그대로다. 짝 검사(단위·조립 양쪽)에서 409·413·422 의 `validation-failed` 허용을 뺐다. 오픈API 스키마·엔드포인트·테이블·열 추가 없음 |
| 0.87 | 2026-12-29 | 지시 124 D-110 — 스토어 조회 넷의 따라 읽기를 실제 스토어로 확인하는 조립 경로 시험이 생겼다(4.4절 한 줄). 창이 대상보다 클 때는 전부 한 번씩 받고 순서가 결정적 순서와 같음이 확인됐고, 작을 때는 위 창 한계대로 잘림이 확인됐다(원인은 쪽 나누기가 아니라 스토어 조회 창). 코딩 규칙 0.43 에 워커 환경변수 통과 목록 검사를 추가했다. 엔드포인트·테이블·열·설정 키 추가 없음, 마이그레이션 변경 없음. 엔드포인트 87 유지 |
| 0.88 | 2026-12-29 | 지시 125 D-111 — 세션 조회 응답(`GET /auth/session`)에 `setupRequired`(불리언·필수)를 더했다: 계정이 하나도 없으면 `true`. 웹이 이 값으로 계정 미설정 시 설정 화면으로, 이미 계정 있을 때 로그인으로 보낸다(계정 설정에서 사용자가 막히던 자리). 조회 실패는 `false`+warn. 설정 화면은 서버 `detail` 을 보여 주고 최소 길이(8자) 안내와 버튼 비활성을 둔다(서버 검사는 그대로). 오픈API `Session` 스키마에 칸을 더했다. 엔드포인트 87 유지, 마이그레이션 변경 없음 |
| 0.89 | 2026-12-30 | 지시 129 D-115 — 목업 자료 값과 기존 응답을 대조하고 조건에 맞는 두 칸만 읽기 전용으로 더했다. `GET /workspace/stats` 에 선택 칸 `ingest.lastFinishedAt`(전 버킷에서 가장 늦게 끝난 잡의 완료 시각·한 번의 조회), `GET /buckets/{bucketId}/stats` 의 `ingest` 절에 선택 칸 `lastFinishedAt`(이 버킷에서 가장 늦게 끝난 완료 시각)를 더했다. 목업 하단 상태 바의 '마지막 인제스트' 와 화면 02·03 의 '최종 인제스트' 자리다. 끝난 잡이 없으면 두 자리 모두 칸을 싣지 않는다. 기존 절·칸의 뜻과 모양은 바뀌지 않고 엔드포인트 87·테이블 17 그대로다. 스토어 파일 경로(목업의 `스토어:` 줄)는 기존 정책대로 어떤 응답에도 싣지 않는다 |
| 0.90 | 2026-12-30 | 지시 213 — `GET /backups` 목록 항목에 `sizeBytes`(정수 또는 null·필수)를 더했다: 그 때 그 백업 경로의 파일 시스템 크기(폴더면 안의 일반 파일 합, 파일이면 그 크기). 경로가 없거나 잴 수 없거나 백업 뿌리 밖을 가리키면 null이고 요청은 실패하지 않는다. 재는 대상은 그 쪽에 실린 항목뿐이다. 단건(`POST /backups` 202)도 같은 모양이고 오픈API `Backup` 스키마에 칸을 넣었다. 화면 14 「크기」 열의 값이다. 엔드포인트 87·테이블 17 그대로, 마이그레이션 변경 없음 |
| 0.91 | 2026-12-30 | 지시 214 — `GET /backups` 항목의 `sizeBytes` 출처를 파일 시스템 측정에서 `backup.byte_size` 열로 바꿨다: 백업이 성공했을 때 기록한 크기(바이트, 백업 폴더 안 일반 파일의 합 — 그래프 스토어(includesGraph 시)·노트·업로드·링크 기록 폴더의 일반 파일이며 심볼릭 링크와 매니페스트는 제외). 아직 끝나지 않았거나 실패한 백업은 null이다. 단건도 같은 값이고 응답 칸 이름·타입·required 는 그대로다. 지시 213 의 «그 쪽 항목만 잰다»·«뿌리 밖이면 null» 규칙은 없어졌다. 엔드포인트 87·테이블 17 그대로, 마이그레이션 변경 없음 |
| 0.92 | 2026-12-30 | 지시 217 — 노드 상세(`GET /nodes/{gid}`) 응답에 `createdAt`(문자열 또는 null·필수)를 더했다: 노드가 그래프에 적재된 시각(ISO 형식)으로 스토어에 든 글자 그대로다. 적재 당시 이 속성이 없던 옛 노드는 `null`이고 키는 항상 싣는다. 근거는 요구사항 239행 `created_at` 속성 필수다. 오픈API `Node` 스키마에 칸을 넣고 required에 넣었다(선례 `ReviewItem.confidenceAtSubmit`). 화면 17 메타 줄의 생성 시각 자리다. 엔드포인트 87·테이블 17 그대로, 마이그레이션 변경 없음 |
| 0.93 | 2026-12-30 | 지시 222 — 경로 매개변수 퍼센트 인코딩 풀기. §2.2 식별자 규칙에 «경로 매개변수는 퍼센트 인코딩해 보낼 수 있다(예: gid의 콜론을 %3A). 서버는 푼다» 한 줄을 더했다. 응답 모양·경로·DB·엔드포인트 수 변경 없음 |
| 0.94 | 2026-12-30 | 지시 245 — GET /graph/explore 에 §2.3 쪽 나눔(cursor·nextCursor·hasMore)·meta.totalNodes·노드 source 를 더했다. cursor 가 없으면 기존과 같다. 엔드포인트 수 87 유지 |
| 0.95 | 2026-12-30 | 지시 277 — GET /graph/report 의 meta 에 edgeTotal·communityCount·orphanCount 를 더했다. 기존 칸은 그대로다. 엔드포인트 수 87 유지 |
| 0.96 | 2026-12-30 | 지시 280 — GET /tags 의 항목에 manualCount·autoCount 를 더했다. 기존 칸은 그대로다. 엔드포인트 수 87 유지 |
| 0.97 | 2026-12-30 | 지시 283·284 — GET /graph/explore 의 meta 에 truncated, GET /search 의 meta 에 transitionMigrationId 를 더했다. 지시 285 — 검색 절의 meta.transitioning 표기를 응답과 맞췄다. 기존 칸은 그대로다. 엔드포인트 수 87 유지 |
| 0.98 | 2026-12-30 | 지시 292 — 위키 페이지 응답(목록·상세)에 communityId 를 더했다. 기존 칸은 그대로다. 엔드포인트 수 87 유지 |
| 0.99 | 2026-12-31 | 지시 431 — 그래프 리포트의 노드 수는 워크스페이스 전체 합계다 (개요와 같은 집계). 응답 모양·엔드포인트 수 87 유지 |
| 1.00 | 2026-12-31 | 지시 432 — 적재(커밋)에서 만들어질 노드가 0건이면 아무것도 쓰지 않고 422다 (빈 버킷·깨진 스토어 행 방지). 기존 오류 코드 `unprocessable` 재사용. 응답 모양·엔드포인트 수 87 유지 |
| 1.01 | 2027-01-01 | 지시 466 — 검수 큐 목록(`GET /review/queue`) 항목에 `label`(노드 이름)·`confidenceTag`(지금 신뢰도 표기)를 더했다. 둘 다 문자열 또는 null·필수(키는 항상 싣는다)이고, 그래프에서 노드를 못 읽으면 null 이다. `promotedTag`(승인하면 붙을 표기)와 뜻이 다르다. 기존 칸은 그대로다. 엔드포인트 수 87 유지 |
| 1.02 | 2027-01-01 | 지시 470 — 버킷 종류(요구사항 R-BKT-5): 버킷 응답(목록·생성·수정)에 `kind`(`code`·`knowledge`·`personal`, 필수)를 더했다. `POST /buckets` 는 `kind` 를 선택으로 받고(생략 시 `knowledge`), `PATCH /buckets/{bucketId}` 는 `kind` 변경을 받는다. 허용 값이 아니면 400(validation-failed). 기존 칸은 그대로다. 엔드포인트 수 87 유지 |
| 1.03 | 2027-01-01 | 지시 480 — 물리적 통합: `PUT /workspace/integration-mode` 의 `targetBuckets` 는 원본 목록이고 대상은 항상 새 병합 버킷(첫 원본 이름 + `-merged`)임을 밝혔다(전에는 첫 원본이 대상으로 넘어가 자료가 든 버킷으로는 전환할 수 없었다). 스토어 파일이 없는 버킷은 0건으로 본다. 요청·응답 모양은 그대로, 엔드포인트 수 87 유지 |
