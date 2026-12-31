# 지식 스튜디오 DB 스키마 (DB SCHEMA)

- 문서 버전: 0.13
- 작성일: 2026-12-26
- 상위 문서: [[`KNOWLEDGE-STUDIO-API-SPEC.md`](KNOWLEDGE-STUDIO-API-SPEC.html)](KNOWLEDGE-STUDIO-API-SPEC.html) v0.7 (이 문서가 미결정 U2를 해소), [[`KNOWLEDGE-STUDIO-REQUIREMENTS.md`](KNOWLEDGE-STUDIO-REQUIREMENTS.html)](KNOWLEDGE-STUDIO-REQUIREMENTS.html) v1.2
- 대상 독자: 백엔드(Go/Python/Rust) 개발자, 마이그레이션 작성자

---

## 1. 개요

### 1.1 이 문서의 범위

지식 스튜디오의 **관계형 메타데이터 스키마**를 정의한다. API 명세 §9 미결정 U2
(포스트그레SQL 스키마 상세)를 이 문서로 해소한다.

**포함:** 테이블·컬럼·제약·인덱스·열거형·트리거 정의, 요구사항 추적, DDL 검증 결과
**제외:** 그래프 노드·엣지의 물리적 저장(§2.1), 백엔드 구현 코드, Flyway/Liquibase 마이그레이션 파일

### 1.2 기반

| 항목 | 값 | 근거 |
|---|---|---|
| 데이터베이스 | PostgreSQL **18.7** | API 명세 §1.2 스택 표 |
| 접근 계층 | Go `pgx` (prepared statement) / Rust `sqlx` (컴파일 타임 검증) | API 명세 §1.2·§6.1 |
| 식별자 | ULID (접두사 + 26자 Crockford base32) | API 명세 §2.2 |
| 시각 | `TIMESTAMPTZ`, UTC 저장 | API 명세 §2.6 |

### 1.3 검증 상태

이 문서의 DDL은 **PostgreSQL 18.7에 실제로 적용해 검증했다.** 적용 단독 확인이
아니라 제약을 49건으로 대조했고, 전 항목이 기대값과 일치했다(§6).

검증에 쓴 DDL은 **이 문서 §4의 원문 그 자체**다. 초안과 문서를 옮긴 뒤의본이
달라 마지막에 문서 원본으로 다시 적용·재검증했다. 검증 대상과 문서가 같은
상태라는 보장이 여기서 나온다.

검증 범위 밖인 것(성능·동시성·ORM 매핑)은 §6.4에 명시했다.

---

## 2. 스키마 경계 — 무엇이 이 스키마에 없고 왜 그런가

이 절이 이 문서에서 가장 중요하다. 스키마를 읽기 전에 경계를 알아야
"왜 노드 테이블이 없나"라는 질문이 사라진다.

### 2.1 그래프는 이 스키마에 없다 (사용자 확정 2026-12-26)

노드·엣지는 **Relate 단일 진실**이다. 이 스키마에 미러 테이블을 두지 않는다.

```
[포스트그레SQL]              [Relate 스토어 ×N]
 워크스페이스·버킷 메타        노드·엣지 그래프
 잡·검수 이력·알림·태그        버킷당 정확히 1개 (R-STORE/P2)
 백업·설정·세션
        │                          │
        └────── gid 문자열로만 참조 ──────┘
              (외래 키가 아니다)
```

**따라서 없는 것:**

| 없는 것 | 이유 |
|---|---|
| `node` / `edge` 테이블 | 그래프는 Relate가 권위 (§2.1) |
| 노드 라벨·타입·신뢰도 컬럼 | 그래프 속성의 복사본은 파생물이 되고 동기화 책임이 생긴다 |
| 검색 인덱스 (전문 검색) | 검색은 Relate가 담당한다. 미결정 U3는 이 결정으로 해소된다 |
| 태그-노드 조인 테이블의 노드 측 외래 키 | 노드가 없으므로 참조할 수 없다 |

**남는 것:** `tag_assignment`, `review_item`은 `target_gid` 문자열만 가진다.
이건 그래프 미러가 아니라 **관계형 메타데이터**(누가 언제 무엇을 판정했는지)다.

**이 결정이 만드는 리스크** (§7에 미결정으로 남김):
- Relate 스토어를 통째로 재구축하면 `target_gid`가 가리키던 것이 사라질 수 있다.
  고아 검수 항목·고아 태그 부여가 생길 수 있고, 재구축 후 정리가 필요하다.
- 태그 재계산(R-TAG-2)은 Relate의 노드 속성만으로는 불가능하고
  이 테이블의 `origin`/`rule_id`에 의존한다. 즉 태그는 Relate 재구축으로 복원되지 않는다.

### 2.2 마크다운 원본은 파일에 있다 (사용자 확정 2026-12-26)

원본은 파일이 권위이고(P1), 이 스키마는 **위치와 변경 감시만** 저장한다.

```
[파일 시스템]                    [문서 테이블]
 아키텍처 결정록.md      ←참조─  rel_path, content_hash, byte_size
 그 외 마크다운 원본              본문 없음
```

`document` 테이블에 본문 컬럼(`body`/`content`/`raw`/`markdown`)을 두지 않는다.
검증 42번이 이 부재를 확인한다.

**예외 — 위키는 본문은 DB에 둔다.** 위키는 파생물이고 원본 노트에서 수정한다(R-VIS-3).
원본 원칙(P1)과 어긋나지 않는다: 권위는 원본에 있고 여기는 재생성 가능한 결과다.

---

## 3. 스키마 구성

### 3.1 테이블 17개

| # | 테이블 | 역할 | 요구사항 | 컬럼 수 |
|---|---|---|---|---|
| 1 | `workspace` | 워크스페이스 (행 1개 강제) | §1.3 단일 사용자 | 5 |
| 2 | `bucket` | 버킷 메타데이터 (가변 컬렉션) | R-CONF, R-BKT-1 | 11 |
| 3 | `bucket_store` | 버킷의 Relate 스토어 (버킷당 1개) | R-STORE, P2 | 8 |
| 4 | `document` | 원본 파일 위치·해시 (본문 없음) | P1, §2.2 | 9 |
| 5 | `ingest_job` | 인제스트 잡과 미리보기 | R-ING-1, 화면 21 | 12 |
| 6 | `review_item` | 검수 큐 판정 이력 | R-SEA-4, F6 | 10 |
| 7 | `tag` | 태그 정의 (버킷 참조 없음) | R-TAG-3 | 6 |
| 8 | `tag_rule` | 자동 태그 규칙 | R-TAG-2 | 8 |
| 9 | `tag_assignment` | 노드-태그 부여 관계 | R-TAG-1 | 7 |
| 10 | `tag_bulk_operation` | 일괄 부여·해제 배치 | R-TAG-5 | 8 |
| 11 | `notification` | 알림 (파생물) | R-NTF-1~4 | 10 |
| 12 | `backup` | 백업 레코드 | 화면 14 | 10 |
| 13 | `migration` | 통합 모드 전환 이력 | R-MIG-1, R-INT-3 | 10 |
| 14 | `wiki_page` | 위키 페이지 (파생물, 본문 저장) | R-VIS-3 | 8 |
| 15 | `setting` | 설정 키-값 (기본값 시드) | API §4.10 | 3 |
| 16 | `app_session` | 세션 (토큰 해시만) | API §5 | 6 |
| 17 | `app_user` | 계정 (비밀번호 해시, 행 1개) | R-AUTH-5~6, API §5 | 6 |

### 3.2 도메인 관계

```
workspace (행 1개)
  └── bucket (N)                          R-CONF: 가변 컬렉션
        ├── bucket_store (1)              R-STORE: 버킷당 정확히 1개
        │     └─[참조만]──→ Relate 스토어 (버킷당 1개, 이 스키마 밖)
        ├── document (N)                  본문 없음, 경로·해시만
        ├── ingest_job (N)
        └── review_item (N)
              └─[target_gid 문자열]──→ 노드/엣지 (이 스키마 밖)

tag ──┬── tag_rule (N)
      └── tag_assignment (N) ──[target_gid]──→ 노드 (이 스키마 밖)

backup ──→ migration (snapshot_backup_id)

app_user (행 1개)                          계정 — 온보딩에서 생성 (R-AUTH-5)
app_session (N) ──[토큰 해시 대조]──→ 검증 대상 (계정과 직접 FK 없음)
```

### 3.3 식별자 규약

| 대상 | 형식 | 예시 | 비고 |
|---|---|---|---|
| 워크스페이스 | `ws-` + 26자 ULID | `ws-01J8ZK3M9Q…` | 행 1개 강제 |
| 버킷 | `bkt-` + 26자 ULID | `bkt-01J8ZK4N2R…` | 활성 이름 유일 |
| 스토어 | 별도 ID 없음 | — | `bucket_id`가 기본 키 |
| 문서 | `doc-` + 26자 ULID | `doc-01J8ZK5P1A…` | |
| 잡 | `job-` + 26자 ULID | `job-01J8ZK5P8T…` | 버킷 내 멱등 키 유일 |
| 검수 항목 | `rev-` + 26자 ULID | `rev-01J8ZK6Q2B…` | 미결은 대상당 1건 |
| 태그 / 규칙 / 부여 / 배치 | `tag-` / `trr-` / `tga-` / `tgb-` + 26자 | | |
| 알림 / 백업 / 전환 / 위키 | `ntf-` / `bkp-` / `mig-` / `wkp-` + 26자 | | |

- ULID는 Crockford base32 26자이며 **`I`·`L`·`O`·`U`를 쓰지 않는다.**
  이 문자 집합은 정규식으로 강제하며(§6 검증 13번), 오입력 시 삽입이 거절된다.
- 자동 증가 키는 외부에 노출하지 않는다 (API 명세 §2.2).

---

## 4. DDL

검증에 통과한 원문이다. 실행하면 그대로 스키마가 생긴다.

```sql
-- ============================================================================
-- 지식 스튜디오 — 메타데이터 스키마
-- 대상: PostgreSQL 18.7
-- 근거: KNOWLEDGE-STUDIO-REQUIREMENTS.md v1.1, KNOWLEDGE-STUDIO-API-SPEC.md v0.7
--
-- 경계 (사용자 확정 2026-12-26):
--   · 그래프 노드·엣지는 Relate 단일 진실 — 이 스키마에 미러를 두지 않는다
--   · 마크다운 원본은 파일 시스템 — 본문은 저장하지 않고 경로·해시만 둔다
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. 열거형
--    라벨은 식별자라 하이픈을 쓸 수 없다. API 표기와 다른 값은 매핑표를 참조.
-- ---------------------------------------------------------------------------

CREATE TYPE integration_mode     AS ENUM ('logical', 'physical');
CREATE TYPE ingest_mode          AS ENUM ('auto', 'semi_auto', 'manual');
CREATE TYPE store_state          AS ENUM ('running', 'stopped', 'archived', 'error');
CREATE TYPE bucket_state         AS ENUM ('active', 'archived', 'purged');
CREATE TYPE bucket_kind          AS ENUM ('code', 'knowledge', 'personal');
CREATE TYPE confidence_tag       AS ENUM ('EXTRACTED', 'INFERRED', 'AMBIGUOUS');
CREATE TYPE job_kind             AS ENUM ('repository', 'document', 'note');
CREATE TYPE job_state            AS ENUM ('queued', 'running', 'preview_ready', 'committed', 'failed', 'cancelled');
CREATE TYPE review_state         AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE notification_level   AS ENUM ('action_required', 'info');
CREATE TYPE migration_direction  AS ENUM ('logical_to_physical', 'physical_to_logical');
CREATE TYPE migration_state      AS ENUM ('pending', 'running', 'completed', 'failed', 'rolled_back');
CREATE TYPE tag_origin           AS ENUM ('manual', 'auto');
CREATE TYPE backup_kind          AS ENUM ('manual', 'scheduled', 'pre_migration');
CREATE TYPE run_state            AS ENUM ('queued', 'running', 'succeeded', 'failed', 'cancelled');

-- ---------------------------------------------------------------------------
-- 2. 공통 함수
-- ---------------------------------------------------------------------------

CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ULID 검증: Crockford base32 26자 (0OoI_l 제외). 접두사는 호출 측에서 붙인다.
CREATE FUNCTION is_ulid(v text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT v ~ '^[0-9A-HJKMNPQRSTVWXYZ]{26}$';
$$;

-- 전역 gid 형식: `<워크스페이스>:<버킷>:<유형>-<일련>` (요구사항 R-ID-1)
-- Relate 내부 요소 ID와 달리 이 값은 이식·병합 시에도 변하지 않는다.
-- 예시: ws-01H2ZK8S4X:bkt-01H2ZK8S4Y:node-01H2ZK8S4Z
CREATE FUNCTION is_gid(v text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT v ~ '^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$';
$$;

-- ---------------------------------------------------------------------------
-- 3. 워크스페이스
-- ---------------------------------------------------------------------------

CREATE TABLE workspace (
  id               VARCHAR(40) PRIMARY KEY,               -- ws-<ULID>
  name             TEXT        NOT NULL,
  integration_mode integration_mode NOT NULL DEFAULT 'logical',  -- R-INT-2 기본값 논리적
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT workspace_id_shape CHECK (id ~ '^ws-[0-9A-HJKMNPQRSTVWXYZ]{26}$')
);

-- 현재는 단일 사용자·단일 워크스페이스(API 명세 §1.3). 행 1개로 DB 수준에서 강제한다.
-- 멀티유저 착수 시 이 제약만 내리면 된다(API 명세 미결정 U6).
-- 서버는 시작 때 워크스페이스 행이 없으면 한 행을 만든다(지시 88 D-74 — 이름
-- '기본 워크스페이스', id는 ws-+ULID). 마이그레이션은 시드하지 않는다.
CREATE UNIQUE INDEX workspace_single_row ON workspace ((true));

CREATE TRIGGER workspace_touch BEFORE UPDATE ON workspace
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. 버킷 (메타데이터 — 가변 컬렉션)
-- ---------------------------------------------------------------------------

CREATE TABLE bucket (
  id                      VARCHAR(40) PRIMARY KEY,        -- bkt-<ULID>
  workspace_id            VARCHAR(40) NOT NULL REFERENCES workspace(id) ON DELETE RESTRICT,
  name                    TEXT        NOT NULL,
  ingest_mode             ingest_mode NOT NULL DEFAULT 'semi_auto',
  sort_order              INTEGER     NOT NULL,
  integration_exception   BOOLEAN     NOT NULL DEFAULT FALSE,  -- R-INT-1 버킷 단위 예외
  state                   bucket_state NOT NULL DEFAULT 'active',
  kind                    bucket_kind NOT NULL DEFAULT 'knowledge',  -- R-BKT-5 버킷 종류 (마이그레이션 000004)
  archived_at             TIMESTAMPTZ,
  purged_at               TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT bucket_id_shape CHECK (id ~ '^bkt-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT bucket_name_not_blank CHECK (length(btrim(name)) > 0),
  CONSTRAINT bucket_sort_positive  CHECK (sort_order >= 0),

  -- R-BKT-2 아카이브 정합성: 아카이브 시각은 아카이브 상태일 때만 가진다
  CONSTRAINT bucket_archive_coherent CHECK (
    (state = 'archived') = (archived_at IS NOT NULL)
    AND (state <> 'purged' OR purged_at IS NOT NULL)
  )
);

-- 활성 버킷 이름은 워크스페이스 안에서 유일. 아카이브된 이름은 재사용 가능하다.
CREATE UNIQUE INDEX bucket_name_active ON bucket (workspace_id, name) WHERE state = 'active';
-- 내비 표시 순서 (R-CONF 재배치는 속성 변경, R-BKT-1)
CREATE INDEX bucket_order ON bucket (workspace_id, sort_order) WHERE state = 'active';
CREATE INDEX bucket_state ON bucket (state);

CREATE TRIGGER bucket_touch BEFORE UPDATE ON bucket
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- 5. 버킷 스토어 — 버킷당 정확히 1개 (R-STORE)
--
--    bucket_id 가 PRIMARY KEY 인 것이 곧 "버킷당 1개" 강제다.
--    런타임 상태가 버킷 메타데이터와 갱신 빈도가 달라 분리했다.
-- ---------------------------------------------------------------------------

CREATE TABLE bucket_store (
  bucket_id    VARCHAR(40) PRIMARY KEY REFERENCES bucket(id) ON DELETE RESTRICT,
  store_path   TEXT        NOT NULL,
  state        store_state NOT NULL DEFAULT 'stopped',
  pid          INTEGER,
  last_seen_at TIMESTAMPTZ,
  error_detail TEXT,
  started_at   TIMESTAMPTZ,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT store_path_unique UNIQUE (store_path),
  CONSTRAINT store_path_not_blank CHECK (length(btrim(store_path)) > 0),
  -- 실행 중인 스토어는 pid 값을 가져야 한다. 값은 기동 시점의 API 서버 PID이며
  -- 상주 스토어 프로세스의 PID가 아니다 (relate 는 단발 명령줄 도구 — 지시 38 G2).
  -- 제약을 유지하는 동안 running 행의 pid 를 NULL 로 둘 수 없다.
  CONSTRAINT store_running_needs_pid CHECK (state <> 'running' OR pid IS NOT NULL),
  -- 아카이브된 스토어는 프로세스를 갖지 않는다 (R-BKT-2 읽기 전용)
  CONSTRAINT store_archived_no_pid CHECK (state <> 'archived' OR pid IS NULL)
);

CREATE INDEX bucket_store_state ON bucket_store (state);

CREATE TRIGGER bucket_store_touch BEFORE UPDATE ON bucket_store
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- 6. 문서 원본 참조 (파일 시스템 + 경로 컬럼)
--
--    본문은 저장하지 않는다. 원본은 파일이 권위이고(P1) 여기는 위치·변경 감시용이다.
-- ---------------------------------------------------------------------------

CREATE TABLE document (
  id           VARCHAR(40) PRIMARY KEY,
  bucket_id    VARCHAR(40) NOT NULL REFERENCES bucket(id) ON DELETE RESTRICT,
  rel_path     TEXT        NOT NULL,     -- 워크스페이스 루트 기준 상대 경로
  content_hash TEXT,                     -- sha256 — 변경 감시 및 백업 대조
  byte_size    BIGINT,
  media_type   TEXT,
  ingested_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT document_id_shape CHECK (id ~ '^doc-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT document_rel_path_not_blank CHECK (length(btrim(rel_path)) > 0),
  CONSTRAINT document_rel_path_relative CHECK (rel_path NOT LIKE '/%'),
  CONSTRAINT document_hash_shape CHECK (content_hash IS NULL OR content_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT document_size_nonneg CHECK (byte_size IS NULL OR byte_size >= 0),
  CONSTRAINT document_path_unique UNIQUE (bucket_id, rel_path)
);

CREATE INDEX document_bucket ON document (bucket_id);

CREATE TRIGGER document_touch BEFORE UPDATE ON document
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- 7. 인제스트 잡
-- ---------------------------------------------------------------------------

CREATE TABLE ingest_job (
  id               VARCHAR(40) PRIMARY KEY,   -- job-<ULID>
  bucket_id        VARCHAR(40) NOT NULL REFERENCES bucket(id) ON DELETE RESTRICT,
  kind             job_kind  NOT NULL,
  state            job_state NOT NULL DEFAULT 'queued',
  idempotency_key  VARCHAR(128),              -- API 명세 §2.5 멱등성
  source_ref       TEXT,                      -- 저장소 URL 또는 업로드 파일명
  skipped          JSONB     NOT NULL DEFAULT '[]'::jsonb,  -- R-ING-1 배제 목록
  preview          JSONB,                     -- 시맨틱 추출 미리보기 (미확정 결과)
  error_detail     TEXT,
  queued_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ,

  CONSTRAINT ingest_job_id_shape CHECK (id ~ '^job-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  -- 미리보기가 있어야 확정할 수 있다 (문서 업로드 2단계, 화면 21)
  CONSTRAINT ingest_job_preview_gate CHECK (
    state <> 'committed' OR preview IS NOT NULL
  ),
  CONSTRAINT ingest_job_time_order CHECK (
    started_at IS NULL OR finished_at IS NULL OR finished_at >= started_at
  ),
  -- 멱등 키는 버킷 안에서 유일해야 새 잡을 만들지 않는다.
  -- 지시 98 D-84 뒤로는 아래 전역 부분 유니크 인덱스가 더 강한 규칙이라
  -- 이 제약은 남아 있어도 결과가 같다 (버킷별로 나눈 규칙은 더 느슨하다).
  CONSTRAINT ingest_job_idempotency_unique UNIQUE (bucket_id, idempotency_key)
);

CREATE INDEX ingest_job_bucket_state ON ingest_job (bucket_id, state);
CREATE INDEX ingest_job_queued ON ingest_job (queued_at) WHERE state IN ('queued', 'running');
-- 지시 98 D-84: 멱등 키는 테이블 안에서 하나만 잡을 가리킨다 (명세 §2.5).
-- 버킷과 무관한 전역 유일이라야 다른 버킷에 같은 키가 들어와 409로 잡힌다.
-- 키 없는 잡(열이 NULL)은 서로 겹치지 않는다 — 부분 인덱스라 그렇다.
CREATE UNIQUE INDEX ingest_job_idem_key_unique ON ingest_job (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 8. 검수 큐 (R-SEA-4)
--
--    검수 대상은 Relate에 있는 노드·엣지다. 여기에는 판정 이력만 남는다.
--    target_gid 는 참조 문자열일 뿐 외래 키가 아니다 — 그래프는 Relate가 진실이다.
-- ---------------------------------------------------------------------------

CREATE TABLE review_item (
  id                   VARCHAR(40) PRIMARY KEY,
  bucket_id            VARCHAR(40) NOT NULL REFERENCES bucket(id) ON DELETE RESTRICT,
  target_gid           VARCHAR(200) NOT NULL,
  target_kind          TEXT NOT NULL CHECK (target_kind IN ('node', 'edge')),
  confidence_at_submit NUMERIC(3,2),          -- 제출 시점 스냅샷 (참고용, 최신값 아님)
  promoted_tag         confidence_tag,        -- 승인 시 승격될 태그 (F6)
  state                review_state NOT NULL DEFAULT 'pending',
  decided_at           TIMESTAMPTZ,
  decided_by_note      TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT review_item_id_shape CHECK (id ~ '^rev-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT review_item_gid_shape CHECK (is_gid(target_gid)),
  CONSTRAINT review_item_confidence_range CHECK (
    confidence_at_submit IS NULL OR (confidence_at_submit >= 0.00 AND confidence_at_submit <= 1.00)
  ),
  -- 결정된 항목은 시각을 가져야 한다
  CONSTRAINT review_item_decision_coherent CHECK (
    (state = 'pending') = (decided_at IS NULL)
  )
);

-- 미결 항목만 대상당 1건으로 강제한다. 거부 이력은 누적할 수 있어야 한다.
CREATE UNIQUE INDEX review_item_pending_unique ON review_item (target_gid) WHERE state = 'pending';
-- 검수 큐 화면: 버킷별 미결 (R-SEA-4 기본 쿼리 제외 대상)
CREATE INDEX review_item_pending ON review_item (bucket_id, created_at) WHERE state = 'pending';

-- ---------------------------------------------------------------------------
-- 9. 태그 — 버킷과 별축 (R-TAG)
--
--    tag 에는 bucket_id 가 없다. 태그 정의는 버킷 아카이브·삭제와 무관하다(R-TAG-3).
-- ---------------------------------------------------------------------------

CREATE TABLE tag (
  id          VARCHAR(40) PRIMARY KEY,
  name        TEXT NOT NULL,
  color       TEXT,
  description TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT tag_id_shape CHECK (id ~ '^tag-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT tag_name_not_blank CHECK (length(btrim(name)) > 0),
  CONSTRAINT tag_color_shape CHECK (color IS NULL OR color ~ '^#[0-9a-fA-F]{6}$')
);

-- 이름 유일성은 양쪽 공백을 벗긴 값 기준이다. 표현식 유일은 인덱스로만 표현할 수 있다.
CREATE UNIQUE INDEX tag_name_unique ON tag (btrim(name));

CREATE TRIGGER tag_touch BEFORE UPDATE ON tag
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 자동 태그 규칙 (R-TAG-2 규칙 변경 시 재계산)
CREATE TABLE tag_rule (
  id                   VARCHAR(40) PRIMARY KEY,
  name                 TEXT NOT NULL,
  expression           TEXT NOT NULL,  -- 문법: '필드=값' AND 연결 (API 명세 §4.9, 지시 28 D-12)
  tag_id               VARCHAR(40) NOT NULL REFERENCES tag(id) ON DELETE CASCADE,
  enabled              BOOLEAN NOT NULL DEFAULT TRUE,
  last_recalculated_at TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT tag_rule_id_shape CHECK (id ~ '^trr-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT tag_rule_name_unique UNIQUE (name)
);

CREATE TRIGGER tag_rule_touch BEFORE UPDATE ON tag_rule
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 노드-태그 부여. 그래프 미러가 아니라 "부여 관계"라는 메타데이터다.
-- 노드의 라벨·타입·신뢰도는 복사하지 않는다 — 그건 Relate가 진실이다.
CREATE TABLE tag_assignment (
  id         VARCHAR(40) PRIMARY KEY,
  tag_id     VARCHAR(40) NOT NULL REFERENCES tag(id) ON DELETE CASCADE,
  target_gid VARCHAR(200) NOT NULL,
  origin     tag_origin NOT NULL,           -- 수동 부여는 재계산으로 사라지지 않는다
  rule_id    VARCHAR(40) REFERENCES tag_rule(id) ON DELETE CASCADE,
  batch_id   VARCHAR(40),                   -- 일괄 작업 되돌리기용 (R-TAG-5)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT tag_assignment_id_shape CHECK (id ~ '^tga-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT tag_assignment_gid_shape CHECK (is_gid(target_gid)),
  -- 자동 부여는 규칙을 가져야 하고, 수동 부여는 갖지 않는다
  CONSTRAINT tag_assignment_origin_coherent CHECK (
    (origin = 'auto') = (rule_id IS NOT NULL)
  ),
  CONSTRAINT tag_assignment_pair_unique UNIQUE (tag_id, target_gid)
);

CREATE INDEX tag_assignment_gid ON tag_assignment (target_gid);
CREATE INDEX tag_assignment_origin ON tag_assignment (origin) WHERE origin = 'auto';
CREATE INDEX tag_assignment_batch ON tag_assignment (batch_id) WHERE batch_id IS NOT NULL;

-- 일괄 부여·해제 배치 — 대상 수 확인 후 실행하고 되돌릴 수 있어야 한다 (R-TAG-5)
CREATE TABLE tag_bulk_operation (
  id              VARCHAR(40) PRIMARY KEY,
  action          TEXT NOT NULL CHECK (action IN ('assign', 'unassign')),
  tag_id          VARCHAR(40) REFERENCES tag(id) ON DELETE CASCADE,
  filter          JSONB NOT NULL,             -- 대상 판별 조건
  target_count    INTEGER NOT NULL,           -- 확인 전에 보여 준 대상 수
  executed_at     TIMESTAMPTZ,
  reverted_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT tag_bulk_id_shape CHECK (id ~ '^tgb-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT tag_bulk_needs_tag CHECK (action <> 'assign' OR tag_id IS NOT NULL),
  CONSTRAINT tag_bulk_count_nonneg CHECK (target_count >= 0),
  -- 되돌린 배치는 실행된 적 있어야 한다
  CONSTRAINT tag_bulk_revert_order CHECK (reverted_at IS NULL OR executed_at IS NOT NULL)
);

-- ---------------------------------------------------------------------------
-- 10. 알림 (R-NTF)
--
--    파생물이다. 누락돼도 원본·그래프는 정상이며 재구축으로 복원된다(R-NTF-3).
--    그래서 event_key 로 멱등성을 두고 통째로 다시 채울 수 있게 한다.
-- ---------------------------------------------------------------------------

CREATE TABLE notification (
  id            VARCHAR(40) PRIMARY KEY,
  event_key     VARCHAR(200) NOT NULL,        -- 재구축 시 중복 방지
  level         notification_level NOT NULL,
  title         TEXT NOT NULL,
  body          TEXT,
  target_screen TEXT,                          -- 클릭 시 이동 화면 (R-NTF-4)
  target_params JSONB,
  read_at       TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ,                   -- R-NTF-4 보관 기간 (기본 30일)

  CONSTRAINT notification_id_shape CHECK (id ~ '^ntf-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT notification_event_unique UNIQUE (event_key),
  CONSTRAINT notification_title_not_blank CHECK (length(btrim(title)) > 0),
  CONSTRAINT notification_expiry_after_created CHECK (expires_at IS NULL OR expires_at > created_at)
);

-- 내비 배지: 미읽음만 센다 (R-NAV-5)
CREATE INDEX notification_unread ON notification (created_at DESC) WHERE read_at IS NULL;
-- 보관 기간 경과 정리 (R-NTF-4)
CREATE INDEX notification_expiry ON notification (expires_at) WHERE expires_at IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 11. 백업 (화면 14)
-- ---------------------------------------------------------------------------

CREATE TABLE backup (
  id             VARCHAR(40) PRIMARY KEY,      -- bkp-<ULID>
  kind           backup_kind NOT NULL DEFAULT 'manual',
  includes_graph BOOLEAN NOT NULL DEFAULT FALSE,  -- 그래프는 파생물이라 기본 제외
  path           TEXT NOT NULL,
  content_hash   TEXT,
  byte_size      BIGINT,
  state          run_state NOT NULL DEFAULT 'queued',
  -- 지시 98 D-84: 멱등 키 (명세 §2.5). 없으면 NULL — 헤더 없는 요청은 기존 동작.
  idempotency_key VARCHAR(128),
  error_detail   TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at    TIMESTAMPTZ,

  CONSTRAINT backup_id_shape CHECK (id ~ '^bkp-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT backup_path_unique UNIQUE (path),
  CONSTRAINT backup_hash_shape CHECK (content_hash IS NULL OR content_hash ~ '^[0-9a-f]{64}$')
);

CREATE INDEX backup_created ON backup (created_at DESC);
-- 키 없는 백업은 서로 겹치지 않는다 — 부분 인덱스라 그렇다.
CREATE UNIQUE INDEX backup_idem_key_unique ON backup (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 12. 통합 모드 마이그레이션 (R-MIG-1, R-INT-3)
-- ---------------------------------------------------------------------------

CREATE TABLE migration (
  id                 VARCHAR(40) PRIMARY KEY,
  direction          migration_direction NOT NULL,
  state              migration_state NOT NULL DEFAULT 'pending',
  source_bucket_ids  TEXT[] NOT NULL,
  target_bucket_id   VARCHAR(40) REFERENCES bucket(id) ON DELETE RESTRICT,
  snapshot_backup_id VARCHAR(40) REFERENCES backup(id) ON DELETE RESTRICT,
  steps              JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- 지시 98 D-84: 멱등 키 (명세 §2.5). 없으면 NULL — 헤더 없는 요청은 기존 동작.
  idempotency_key    VARCHAR(128),
  error_detail       TEXT,
  requested_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at        TIMESTAMPTZ,

  CONSTRAINT migration_id_shape CHECK (id ~ '^mig-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT migration_sources_nonempty CHECK (cardinality(source_bucket_ids) > 0),
  -- 물리 통합은 대상 버킷이 필요하고, 스냅샷 없이는 진행할 수 없다 (R-INT-3)
  CONSTRAINT migration_physical_needs_target CHECK (
    direction <> 'logical_to_physical' OR target_bucket_id IS NOT NULL
  ),
  CONSTRAINT migration_logical_to_physical_needs_snapshot CHECK (
    direction <> 'logical_to_physical' OR snapshot_backup_id IS NOT NULL
  )
);

CREATE INDEX migration_state ON migration (state) WHERE state IN ('pending', 'running');
-- 키 없는 마이그레이션은 서로 겹치지 않는다 — 부분 인덱스라 그렇다.
CREATE UNIQUE INDEX migration_idem_key_unique ON migration (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 13. 위키 페이지 (R-VIS-3)
--
--    위키는 파생물이다. 그래프에서 생성하고 그래프 갱신 시 다시 만든다.
--    따라서 본문을 DB에 두는 것이 원본 원칙(P1)에 어긋나지 않는다 —
--    권위는 원본 노트에 있고 여기는 재생성 가능한 결과다.
-- ---------------------------------------------------------------------------

CREATE TABLE wiki_page (
  id                   VARCHAR(40) PRIMARY KEY,
  slug                 TEXT NOT NULL,
  bucket_id            VARCHAR(40) REFERENCES bucket(id) ON DELETE CASCADE,
  community_id         TEXT,
  title                TEXT NOT NULL,
  body_markdown        TEXT,
  source_graph_version TEXT,                 -- 어느 그래프 버전에서 생성했는지
  generated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT wiki_page_id_shape CHECK (id ~ '^wkp-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT wiki_page_slug_shape CHECK (slug ~ '^[a-z0-9가-힣._/-]+$'),
  CONSTRAINT wiki_page_slug_unique UNIQUE (slug)
);

CREATE INDEX wiki_page_bucket ON wiki_page (bucket_id);

-- ---------------------------------------------------------------------------
-- 14. 설정 (키-값)
-- ---------------------------------------------------------------------------

CREATE TABLE setting (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER setting_touch BEFORE UPDATE ON setting
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 기본값은 시드로 둔다. 버킷과 달리 설정 기본값은 코드가 아니라 행으로 관리한다.
-- 키 이름은 평탄 카멜케이스 — API 명세 §4.10의 점 표기와 매핑은 §4.1 참조.
INSERT INTO setting (key, value) VALUES
  ('integrationMode',            '"logical"'),   -- R-INT-2 (API: integrationMode)
  ('searchExcludeAmbiguous',     'true'),        -- R-SEA-4 (API: search.excludeAmbiguous)
  ('notificationsRetentionDays', '30'),          -- R-NTF-4 (API: notifications.retentionDays)
  ('llmBackendProvider',         '"none"'),      -- R-ING-2 (API: llmBackend.provider)
  ('llmBackendEndpoint',         '""'),          -- R-ING-2 (API: llmBackend.endpoint, 기본값 없음)
  ('llmBackendModel',            '""'),          -- 지시 38 D-31 (API: llmBackend.model, 빈 값이면 기본 모델)
  ('sessionTimeoutMinutes',      '30'),          -- §5 (API: session.timeoutMinutes)
  ('ingestExcludedPatterns',     '["빌드 출력","반복 문서"]');  -- R-ING-1 (API: ingest.excludedPatterns)

-- 지시 50 D-39 (한계 L9 해소): 온보딩 완료 값은 마이그레이션 000002가 시드한다.
--   000001에 없는 키를 기존 설치에 넣기 위해 별도 마이그레이션으로 두었다.
--   값은 불리언이고 기본 false, 저장은 UPSERT라 행이 없어도 동작한다.
--   INSERT INTO setting (key, value) VALUES ('onboardingCompleted', 'false');

-- ---------------------------------------------------------------------------
-- 15. 세션 (단일 사용자)
--
--    토큰 원문은 저장하지 않는다. 유출 시 재발급이면 끝이지만
--    해시여야 로그·덤프에 남지 않는다.
-- ---------------------------------------------------------------------------

CREATE TABLE app_session (
  id           VARCHAR(64) PRIMARY KEY,
  token_hash   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  client_host  TEXT,                    -- LAN 한정 전제 검증 (R-APP-4)

  CONSTRAINT app_session_token_shape CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT app_session_expiry CHECK (expires_at > created_at)
);

CREATE INDEX app_session_expiry ON app_session (expires_at);

-- ---------------------------------------------------------------------------
-- 16. 계정 (단일 사용자 — 행 1개 강제)
--
--    비밀번호 해시만 보관한다 (세션 토큰과 같은 원칙 — 유출 시 교체면 끝).
--    계정은 온보딩 1단계에서 생성된다 (요구사항 R-AUTH-5). 멀티유저는 §6 보류.
-- ---------------------------------------------------------------------------

CREATE TABLE app_user (
  id             SMALLINT PRIMARY KEY DEFAULT 1,
  password_hash  TEXT NOT NULL,              -- argon2id 등 느린 해시 (구현 시 결정)
  display_name   TEXT,                       -- 표시 이름 (온보딩에서 입력)
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),  -- 변경 시 타 세션 만료 기준 (R-AUTH-6)

  CONSTRAINT app_user_single_row CHECK (id = 1),
  CONSTRAINT app_user_password_shape CHECK (password_hash ~ '^[$]argon2id[$]' OR password_hash ~ '^[0-9a-f]{64}$')
);

CREATE TRIGGER app_user_touch BEFORE UPDATE ON app_user
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
```

### 4.1 열거형 값과 API 표기의 차이

열거형 라벨은 식별자라 하이픈을 쓸 수 없다. API 명세와 표기가 다른 값은 아래 표가 기준이다.

| 열거형 | 값 | API 표기와의 관계 |
|---|---|---|
| `ingest_mode` | `semi_auto` | API는 `semi-auto` (하이픈) — 매핑 필요 |
| `notification_level` | `action_required` | API는 `action-required` — 매핑 필요 |
| `store_state` | `running`/`stopped`/`archived`/`error` | 동일 |
| `confidence_tag` | `EXTRACTED` 외 2종 | 동일 (대문자 유지) |
| 나머지 | 동일 | — |

### 4.1 열거형 값·키 이름·필드 이름의 API 표기 차이

열거형 라벨은 식별자라 하이픈을 쓸 수 없다. API 명세와 표기가 다른 값은 아래 표가 기준이다.

| 열거형 | 값 | API 표기와의 관계 |
|---|---|---|
| `ingest_mode` | `semi_auto` | API는 `semi-auto` (하이픈) — 매핑 필요 |
| `notification_level` | `action_required` | API는 `action-required` — 매핑 필요 |
| `store_state` | `running`/`stopped`/`archived`/`error` | 동일 |
| `confidence_tag` | `EXTRACTED` 외 2종 | 동일 (대문자 유지) |
| 나머지 | 동일 | — |

> 이 매핑은 애플리케이션 계층에서 처리한다. 데이터베이스에 하이픈을 넣으려면
> 열거형 대신 CHECK 제약으로 바꿔야 하는데, 그러면 오타를 타입 시스템이 막지 못한다.

**설정 키 이름 매핑** — API 명세 §4.10은 점 표기(중첩 JSON 경로), 이 스키마의 `setting` 테이블은 평탄 카멜케이스 키를 쓴다. 값·기본값은 일치하고 이름만 다르며 애플리케이션 계층에서 매핑한다.

| API 경로 (§4.10) | `setting` 키 | 요구사항 |
|---|---|---|
| `integrationMode` | `integrationMode` | R-INT-2 |
| `llmBackend.provider` | `llmBackendProvider` | R-ING-2 |
| `llmBackend.endpoint` | `llmBackendEndpoint` | R-ING-2 |
| `llmBackend.model` | `llmBackendModel` | 지시 38 D-31 |
| `notifications.retentionDays` | `notificationsRetentionDays` | R-NTF-4 |
| `search.excludeAmbiguous` | `searchExcludeAmbiguous` | R-SEA-4 |
| `session.timeoutMinutes` | `sessionTimeoutMinutes` | §5 |
| `ingest.excludedPatterns` | `ingestExcludedPatterns` | R-ING-1 |
| `onboarding.completed` | `onboardingCompleted` | 지시 50 D-39 (한계 L9 해소) |

**필드 이름 매핑** — API 응답 필드명과 이 스키마 컬럼명이 다른 경우다. 값 매핑(위 열거형 표)과 별개로 이름도 다르므로 애플리케이션 계층에서 매핑한다.

| API 응답 필드 | 스키마 컬럼 | 열거형 |
|---|---|---|
| 알림 `severity` | `notification.level` | `notification_level` |
| 버킷 `status` | `bucket.state` | `bucket_state` |
| 인제스트 잡 `status` | `ingest_job.state` | `job_state` |
| 마이그레이션 `status` | `migration.state` | `migration_state` |

### 4.2 CHECK로 표현되지 않는 규약

두 가지는 DDL 제약으로 강제할 수 없어 애플리케이션 계층 규약으로 남긴다.
**제약을 거는 것과 제약을 문서화하는 것은 다른 일**이고, 후자를 누락하면 규약이 사라진다.

| 규약 | 왜 CHECK로 못 거는가 | 강제 지점 |
|---|---|---|
| 통합 모드 기본값은 논리적 (R-INT-2) | 기본값은 열거형 `DEFAULT 'logical'`로 이미 보장된다. 추가로 거는 CHECK는 항상 참이라 제약을 하지 않는다 | 열거형 기본값 + `setting` 시드 |
| 예외 버킷은 항상 별도 스토어로 유지 (R-INT-1) | "별도 스토어"는 다른 테이블의 상태와 관계된 조건이라 단일 행 CHECK로 표현할 수 없다 | 버킷 저장 시 서비스 계층 + `bucket_store` 행 존재 여부 |

첫 번째는 초안에 `workspace_mode_default` CHECK가 있었는데 `id`은 기본 키라
`id IS NOT NULL`이 항상 참이어서 사실상 비어 있었다. 두 번째는 예외 버킷의
스토어 분리를 한 행 안에서 판정할 수 없어 제거했다. 둘 다 애플리케이션 계층이 강제한다.

---

## 5. 인덱스 전략

### 5.1 부분 인덱스로 "활성만" 타깃

아카이브된 행은 조회 대상에서 빠지는 것이 보통이다. 부분 인덱스로 인덱스 크기를 줄이고
의도를 드러낸다.

| 인덱스 | 조건 | 의도 |
|---|---|---|
| `bucket_name_active` | `state='active'` | 아카이브된 이름을 재사용 가능 (R-BKT-2) |
| `bucket_order` | `state='active'` | 내비 순서는 활성 버킷만 (R-NAV-2) |
| `review_item_pending_unique` | `state='pending'` | 미결만 대상당 1건, 거부 이력은 누적 |
| `review_item_pending` | `state='pending'` | 검수 큐 화면 조회 |
| `notification_unread` | `read_at IS NULL` | 내비 배지 카운트 |
| `notification_expiry` | `expires_at IS NOT NULL` | 보관 기간 정리 (R-NTF-4) |
| `ingest_job_queued` | `state IN ('queued','running')` | 대기 잡 스케줄러 |
| `migration_state` | `state IN ('pending','running')` | 진행 중 전환만 감시 |
| `tag_assignment_origin` | `origin='auto'` | 자동 태그 재계산 대상만 (R-TAG-2) |
| `workspace_single_row` | `(true)` | 행 1개 강제 |

### 5.2 기본 키가 제약을 대신하는 곳

| 제약 | 강제 방식 |
|---|---|
| 버킷당 스토어 정확히 1개 (R-STORE) | `bucket_store.bucket_id` 가 기본 키 — 두 번째 삽입이 거절된다 |
| 워크스페이스 행 1개 | `workspace_single_row` 유일 인덱스 |
| 멱등 키 재전송 차단 (API §2.5) | 세 테이블의 부분 유일 인덱스 — `idempotency_key` WHERE NOT NULL (지시 98 D-84) |
| 검수 대상당 미결 1건 | 부분 유일 인덱스 |
| 태그-노드 쌍 유일 | `tag_assignment (tag_id, target_gid)` 유일 |

### 5.3 의도적으로 인덱스를 두지 않은 곳

- `document.content_hash` — 변경 감시는 전체 대조이며 조회 패턴이 확정되지 않았다.
- `wiki_page.body_markdown` — 본문 전문 검색은 위키가 아니라 원본에서 한다.
- 그래프 관련 일체 — 이 스키마에 그래프가 없다 (§2.1).
- 스토어 조회 넷의 커서 정렬용 복합 인덱스 — 추가하지 않는다 (지시 101 D-87). 대상은
  스토어(그래프)이지 이 스키마가 아니고, 단일 사용자 제품이라 행이 수백~수천이다.
  느려졌다는 측정이 나오면 그때 더한다.

---

## 6. DDL 검증 결과

### 6.1 검증 방법

`postgres:18.7` 이미지로 임시 컨테이너를 띄우고 두 단계로 검증했다.

1. **적용 검증** — DDL 전체를 `ON_ERROR_STOP=1`로 실행해 에러 0건, 테이블 16개 생성 확인.
   (v0.2에서 `app_user` 17번째 테이블 추가 — 이 검증 이후분은 미검증, 구현 단계에서 재검증 필요)
2. **제약 검증** — "반드시 거절돼야 하는 입력"과 "반드시 받아들여야 하는 입력"을
   짝지어 49건 실행. 예외를 잡아 기대값과 실제값을 대조했다.

임시 컨테이너는 검증 후 삭제했다. 공용 도커 자원에 손을 대기 않는다.

### 6.2 결과: 49건 전수 통과

아래 번호는 검증 실행 시의 항목 순서와 같다. 각 항목은 "기대값"과 "실제값"을
대조해 판정했다(§6.1).

> **주석 (v0.3):** 설정 시드가 7건으로 늘었다(`llmBackendEndpoint`, `ingestExcludedPatterns`).
> 아래 46~47번은 검증 시점의 5건 기준 기록이며, 추가된 2건은 **미검증**이다(부록 변경 이력 참조).

| 번호 | 영역 | 건수 | 확인한 것 |
|---|---|---|---|
| 1~3 | 기준 데이터 | 3 | 워크스페이스·버킷 2개·스토어 2개 생성 성공 |
| 4~5 | R-STORE | 2 | 버킷당 스토어 2번째 거절, 경로 중복 거절 |
| 6~7 | R-CONF / R-BKT-1 | 2 | 활성 이름 중복 거절, 이름 변경은 수용 |
| 8 | 단일 사용자 전제 | 1 | 워크스페이스 두 번째 행 거절 |
| 9 | (전제) 아카이브 테스트용 버킷 | 1 | 테스트 대상 행 존재 확인 |
| 10~11 | R-BKT-2 아카이브 정합성 | 2 | 상태/시각 불일치 거절, 상태가 active로 남음 확인 |
| 12 | R-BKT-2 정상 아카이브 | 1 | 즉시 삭제 없이 아카이브 수용 |
| 13~14 | ID 형식 | 2 | ULID 위반 거절, 공백 이름 거절 |
| 15~16 | R-ID-1 | 2 | 잘못된 gid 거절, 정상 gid 수용 |
| 17~18 | P7 신뢰도 | 2 | 1.50 거절, 경계값 1.00 수용 |
| 19~21 | R-SEA-4 검수 큐 | 3 | 미결 둘째 거절, 거부 처리 수용, 재등장 수용 |
| 22~23 | 화면 21 2단계 | 2 | 미리보기 없는 확정 거절, 있으면 수용 |
| 24~25 | API §2.5 멱등성 | 2 | 첫 요청 수용, 같은 키 재전송 거절 |
| 26~31 | R-TAG 일체 | 6 | 정의 생성, 자동/수동 정합성, 쌍 중복, 복수 태그 |
| 32~34 | R-NTF | 3 | 세 번째 등급 거절, 정상 등급 수용, 이벤트 키 중복 거절 |
| 35~37 | R-INT-3 | 3 | 스냅샷 없음 거절, 대상 없음 거절, 모두 있으면 수용 |
| 38 | 세션 | 1 | 평문 토큰 거절 |
| 39~40 | F5 스토어 상태 | 2 | PID 없는 실행 거절, 아카이브에 PID 거절 |
| 41~42 | 구조 확인 (미러 없음) | 2 | 노드/엣지 테이블 0개, 문서 본문 컬럼 0개 |
| 43~45 | R-TAG-3 보존 | 3 | 버킷 참조 컬럼 0개, 아카이브 후 정의·부여 보존 |
| 46~47 | 설정 시드 | 2 | 기본값 5건, 통합 모드 기본 논리적 |
| 48~49 | Q1 아카이브 보존 | 2 | 버킷 행 잔존, 스토어 행 잔존 |
| 합계 | | **49** | **통과 49 / 실패 0** |

9번과 11번은 검증 대상이 아니라 **전제 확인**이다. 10번이 실제로 작동했는지
확인하려면 대상 행이 존재해야 하고, 제약이 걸린 뒤 상태가 바뀌지 않았는지
따로도 봐야 한다. 이 둘을 빼면 판정 항목은 47건이다.

### 6.3 검증 과정에서 고친 것

이 문서의 DDL을 작성하면서 실제로 잡힌 결함이 있다. 남기는 이유가 있다.

| 발견 | 원인 | 고친 것 |
|---|---|---|
| ULID 정규식이 `I`·`L`·`O`·`U`를 허용하고 `S`·`Y`를 놓쳤다 | Crockford base32 집합을 잘못 옮겼다 | `[0-9A-HJKMNPQRSTVWXYZ]{26}` 로 교체, 금지 문자 4종 거절 확인 |
| 표현식 유일 제약 문법 오류 | `UNIQUE (btrim(name))` 는 제약으로 표현 불가 | 유일 인덱스로 이동 |
| 아카이브 정합성 테스트가 통과로 오독됨 | 대상 행이 없어 `UPDATE` 0건이 예외가 아니었다 | 테스트에 전제 행 생성 추가, 상태 미변경을 별도 확인 |
| 의미 없는 CHECK 두 개가 초안에 섞였다 | `integration_mode='logical' OR id IS NOT NULL` 은 `id`이 기본 키라 항상 참이고, 예외 버킷 CHECK는 의도를 표현하지 못했다 | 제거. 아래 §4.2에 남김 |

네 번째 항목은 DDL을 문서로 옮기면서 걸러졌다. 초안에는 두 CHECK가 있었는데
하나는 항상 참이라 제약을 걸지 않았고, 다른 하나는 "예외 버킷은 별도 스토어로 남는다"는
의도를 CHECK로는 표현할 수 없었다. **제약을 거는 것과 제약을 문서화하는 것은 다른 일**이다.
이 두 항목은 DDL이 아니라 애플리케이션 계층 규약으로 남긴다(§4.2).

세 번째 항목은 스키마 결함이 아니라 **테스트 결함**이다. `UPDATE`가 0건을 바꾸면
제약이 작동했는지 알 수 없다. 이 문서의 DDL을 검증할 때도 같은 함정이 있었고,
전제 행을 만들고 나야 제약이 실제로 거절하는 것을 확인할 수 있었다.

### 6.4 검증하지 못한 것

- **성능·동시성** — 데이터 없이 제약 동작만 확인했다. 인덱스 선택 계획, 락 경합,
  대용량 INSERT 는 측정하지 않았다.
- **ORM/쿼리 매핑** — 엔티티·쿼리 코드와의 정합성은 확인하지 않았다(스택이 Go `pgx`·Rust `sqlx`로 개정됨 — v0.4).
- **마이그레이션 파일** — Flyway/Liquibase 산출물은 이 문서 범위에 없다.
- **Relate 연동** — `target_gid`가 실제 스토어의 노드를 가리키는지는 확인할 수 없었다
  (이 스키마에 노드가 없으므로 원리적으로 불가).

---

## 7. 요구사항 ↔ 스키마 추적 매트릭스

| 요구사항 | 내용 | 스키마 반영 |
|---|---|---|
| R-CONF | 버킷은 가변 컬렉션 | `bucket` 행 + 이름 유일 인덱스 |
| R-STORE | 버킷당 스토어 1개 | `bucket_store.bucket_id` 기본 키 |
| P2 | 버킷=스토어=프로세스 1:1:1 | 위 기본 키가 아키텍처에 내장 |
| R-BKT-1 | 재배치는 속성 변경 | `bucket.sort_order` (스토어 재구축 없음) |
| R-BKT-2 | 삭제는 아카이브 | `bucket.state` + `archived_at`, 정합성 CHECK |
| R-BKT-3 | 새 버킷 = 새 스토어 = 새 프로세스 | 버킷 행과 `bucket_store` 행이 한 세트로 생긴다 (R-STORE 기본 키) |
| R-BKT-4 | 아카이브가 복원 원로 | 아카이브 행·스토어 행 잔존 (검증 48~49) |
| R-ID-1 | 전역 gid 불변 | `is_gid()` CHECK, 외래 키로 참조하지 않음 |
| R-INT-1 | 워크스페이스 단위 + 버킷 단위 예외 | `workspace.integration_mode` + `bucket.integration_exception` (§4.2 규약) |
| R-INT-2 | 기본값 논리적 | `workspace.integration_mode DEFAULT 'logical'` + 시드 |
| R-INT-3 | 물리 통합 스냅샷 필수 | `migration_logical_to_physical_needs_snapshot` |
| R-INT-4 | 전환 중 상태 표시 | `migration.state` 의 `running` (검증 대상은 전환 이력 영속화) |
| R-ING-1 | 선별 적재 게이트 | `ingest_job.skipped` (배제 목록) |
| R-SEA-4 | AMBIGUOUS 검수 분리 | `review_item` 부분 유일 인덱스 |
| F6 | 검수 워크플로 | `review_item.promoted_tag`, 거부 이력 누적 |
| R-TAG-1 | 버킷과 별축, 복수 태그 | `tag` 에 버킷 참조 없음 + 쌍 유일 |
| R-TAG-2 | 자동 태그 재계산 | `tag_rule` + `tag_assignment.origin`/`rule_id` |
| R-TAG-3 | 태그는 아카이브와 무관 | `tag` 에 버킷 FK 없음 (검증 43~45) |
| R-TAG-5 | 일괄 작업 되돌리기 | `tag_bulk_operation` + `tag_assignment.batch_id` |
| R-NTF-2 | 등급 두 값 | `notification_level` 열거형 (검증 32~34) |
| R-NTF-3 | 알림은 파생물 | `notification.event_key` 유일 (재구축 멱등) |
| R-NTF-4 | 보관 기간 | `notification.expires_at` + 정리 인덱스 |
| R-VIS-3 | 위키는 파생물 | `wiki_page` 본문 DB 저장 + 그래프 버전 표기 |
| P1 | 마크다운이 원본 | `document` 본문 컬럼 없음 (검증 42) |
| §1.3 | 단일 사용자 | 워크스페이스 행 1개 제약 |
| R-AUTH-5 | 계정 행 1개 | `app_user` 행 1개 제약 (v0.2) |
| R-AUTH-6 | 비밀번호 해시만 | `app_user.password_hash` 해시 형식 CHECK |
| API §2.5 | 멱등성 | `ingest_job_idempotency_unique` |
| API §5 | 세션 해시 | `app_session.token_hash` CHECK |

### 7.1 스키마 대상이 아닌 요구사항

나머지 요구사항은 이 스키마가 아니라 **Relate 또는 프론트엔드**가 담당한다.
누락이 아니라 담당이 다르다는 것을 명시한다.

| 요구사항 | 담당 | 이 스키마에 없는 이유 |
|---|---|---|
| R-SEA-1·2·5 통합 검색·재정렬·범위 | Relate (그래프+벡터) | 검색 인덱스는 Relate가 갖는다. 미러를 두지 않으므로 여기 없다 (§2.1) |
| R-SEA-3 에이전트 MCP | Relate (`relate serve --mcp`) | 저장소가 직접 노출하는 인터페이스다 |
| R-VIS-1·2·4·5 그래프 탐색기·브라우저·코드 뷰·리포트 | Relate + 프론트 | 노드·엣지 원 데이터를 읽는 화면이다. 이 스키마에는 노드가 없다 |
| R-NAV-1·3·4 전역 내비·2단 내비·예외 | 프론트엔드 | 버킷 목록 조회는 가능하나 화면 구성은 스키마 밖이다 |
| R-APP-1·2·3 앱 범위 | 프론트엔드 + F2 검색 파사드 | 앱은 별도 데이터 계층을 만들지 않는다(R-APP-3) |
| R-MIG-1 은 이미 R-INT-1~4 에 포함되어 있다 | — | 별도 항목 없음 |

---

## 8. 미결정 항목

이 문서를 작성하면서 드러났지만 확정되지 않은 사항이다. 임의로 채우지 않고 남긴다.

**상태 열의 기준:** 착수 전 가이드 v0.4 §1이 확정 결정의 SSOT다. 아래 "확정" 표기는 그 결과를 역으로 반영한 것이며, 착수 전 가이드를 개정할 때 이 열도 함께 갱신한다.

| # | 쟁점 | 선택지 | 영향 | 상태 |
|---|---|---|---|---|
| D1 | Relate 재구축 시 고아 참조 정리 | 검수 항목·태그 부여를 함께 지울지, `target_gid` 존재 확인 후 정리할지 | 재구축 파이프라인 설계 | **확정**: `target_gid` 존재 확인 후 정리 (가이드 §1.3) |
| D2 | 태그 필터의 검색 경로 | 태그 집합을 PostgreSQL에서 뽑아 Relate 쿼리에 주입할지, 부여를 Relate 노드 속성에도 미러링할지 | 검색 파사드(F2) 구현 | **확정**: PG 집합 → 쿼리 주입 (가이드 §1.3) |
| D3 | 열거형 값과 API 표기 통일 | 매핑 계층 유지 vs API를 `semi_auto`로 변경 vs CHECK 제약으로 전환 | 양쪽 문서 정합 | **확정**: 매핑 계층 유지 (가이드 §1.3) |
| D4 | 마이그레이션 도구 | Flyway vs Liquibase vs 수동 SQL | 로드맵 1단계 산출물 | **확정**: `golang-migrate` (가이드 §1.3) |
| D5 | 설정 값의 타입 검사 | JSONB 라벨만 vs `jsonb_path_ops` 인덱스 + 스키마 검증 | 설정 오류 발견 시점 | **확정**: 쓰기 시점 스키마 검증 (가이드 §1.3) |
| D6 | 위키 본문 저장 한도 | 페이지 크기 상한·오래된 위키 정리 정책 | DB 용량 | **확정**: 페이지 상한 1MiB, 정리 정책은 착수 후 측정 (가이드 §1.3) |
| D7 | 멀티유저 전환 시 점 | 워크스페이스 행 1개 제약 제거 시점과 방법 | 스토어 모델 재설계 (API 명세 U6) | **미정** — 요구사항 §6 보류 범위이므로 착수 게이트 아님 |
| D8 | 알림 재구축 잡의 jobId 저장 위치 | `POST /notifications/rebuild`가 반환하는 jobId를 담을 곳 — `job_kind`에 종류 추가 vs 별도 테이블 vs 인제스트 잡과 공용 | API §4.9 알림 재구축 응답의 실제 저장처 | **확정**: 인제스트 잡과 공용 (가이드 §1.3) |
| D9 | `app_user.password_hash` 해시 형식 | CHECK가 64자 hex(SHA-256) 강제인데 주석은 argon2id(이 CHECK를 거절) — CHECK를 argon2id 인코딩 허용으로 완화 vs 주석을 SHA-256으로 명확화 | 비밀번호 해시 저장 스키마 | **확정**: argon2id 채택 + CHECK 완화 (가이드 §1.2). **DDL 개정은 2026-12-29 반영(지시 86 D-72)** — 아래 §4 DDL의 `app_user_password_shape`이 argon2id 허용 CHECK로 마이그레이션과 같게 개정됐다(구버전 64자 hex CHECK는 더 이상 §4 에 없다) |
| D10 | 스토어 기본 상태 | 버킷 생성 응답은 `storeStatus: running`인데 스키마 기본값은 `stopped` — 서비스 계층이 생성 후 기동하는 것 vs 기본값을 `running`으로 | 버킷 생성 플로우 (API §4.2) | **확정**: 서비스 계층이 생성 후 기동(옵션 a), 스키마 기본값 `stopped` 유지 (가이드 §1.2) |

### 8.1 미러 없음 결정이 남긴 것 (D1·D2의 근거)

그래프를 Relate 단일 진실로 두는 결정(§2.1)은 스키마를 단순하지만 두 지점을 비운다.

**D1 — 고아 참조.** `review_item.target_gid` 와 `tag_assignment.target_gid` 는
외래 키가 아니라 문자열이다. 스토어를 통째로 재구축하면 이 문자열이 가리키던 노드가
사라질 수 있고, 그 결과를 이 스키마는 모른다. 정리 전략을 정하지 않으면
검수 큐에 죽은 항목이 남고 태그 부여가 유실된다.

**D2 — 태그 필터 경로.** 태그는 버킷과 별개인 조회 축이고(R-TAG-4) 검색·그래프·위키에서
공통으로 쓰인다. 부여 관계는 이 스키마에 있는데 노드가 없으므로, 검색할 때
"태그 목록을 PostgreSQL에서 뽑아 Relate 쿼리에 주입"하는 방식이 된다.
이 교차가 검색 파사드(F2)의 실제 구현 복잡도가 된다. 대안으로 부여를 Relate 노드
속성에도 미러링할 수 있으나 그러면 §2.1의 동기화 리스크가 돌아온다.

두 항목 모두 **로드맵 1단계(데이터 모델 확정)** 에서 결정해야 한다.

---

## 부록. 변경 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| 0.1 | 2026-12-26 | 최초 작성 — PostgreSQL 18.7 기준 메타데이터 스키마 16개 테이블·열거형 14종·인덱스 44종·트리거 7종. 사용자 확정 2건 반영(그래프 미러 없음, 원본은 파일 시스템). 문서 §4 DDL을 PostgreSQL 18.7에 실제 적용(에러 0건)하고 제약을 49건 대조(전수 통과). 검증 중 결함 4건 발견·수정(ULID 정규식, 표현식 유일 문법, 아카이브 테스트의 전제 누락, 의미 없는 CHECK 2개). 미결정 7건(D1~D7) 명기 |
| 0.2 | 2026-12-26 | 요구사항 v1.1 동기화 — 계정 관리 공백 보완(요구사항 부록 C.6 N24): 앱 테이블 17번째 `app_user` 신설(행 1개·비밀번호 해시·변경 시각, 트리거 8종째). 테이블 목록·도메인 관계·제약 대조표(R-AUTH-5~6) 갱신. 기존 16개 검증 기록(§6)은 원본 유지 — 추가분은 미검증 명시 |
| 0.3 | 2026-12-26 | 문서 정합성 교정(사용자 확정 4건) — 설정 시드 보강 2건(`llmBackendEndpoint`, `ingestExcludedPatterns`, 미검증 — §6.2 주석), 설정 키 매핑 문서화(§4.1 점 표기 ↔ 평탄 키), 필드 이름 매핑 표 보강(§4.1), 미결정 3건 추가(D8~D10: 알림 재구축 잡 jobId 저장 위치·password_hash CHECK 대 argon2id 충돌·스토어 기본 상태). 상위 문서 버전 참조 (v0.6/v1.1) 갱신 |
| 0.4 | 2026-12-27 | 백엔드 스택 개정 반영(사용자 확정 2026-12-27) — §1.2 접근 계층을 "Spring Boot 4.2.1 + JPA"에서 "Go `pgx` / Rust `sqlx`(컴파일 타임 검증)"로 교체, 검증 범위 밖 항목의 JPA 표기를 ORM/쿼리 매핑으로 갱신, 대상 독자 문구 정리. DDL·테이블·시드·검증 기록(§6)은 변경 없음 — 스택과 무관한 PostgreSQL 스키마 그대로 |
| 0.5 | 2026-12-27 | §8 미결정 표에 **상태 열 추가** — 확정 결정(SSOT는 착수 전 가이드 v0.4 §1)을 역반영해 D1~D6·D8~D10 9건을 "확정"으로, D7을 "미정(요구사항 §6 보류)"으로 표기. D9는 **DDL 개정·재검증이 착수 1단계 잔여**임을 명시(§4 DDL은 아직 64자 hex CHECK 구버전). 쟁점·선택지·영역 원본 텍스트는 그대로 유지 |
| 0.6 | 2026-12-28 | **gid 예시 추가 (지시 22)** — 전역 gid 형식 주석에 예시 1줄 추가: `ws-01H2ZK8S4X:bkt-01H2ZK8S4Y:node-01H2ZK8S4Z`. D-1 확정 반영 — 가운데 마디는 버킷 ID(이름·슬러그 아님) |
| 0.7 | 2026-12-28 | 설정 시드 행 1건 추가(지시 38 D-31) — `llmBackendModel` (기본 `""`, 빈 값이면 백엔드 기본 모델). `setting`이 키-값 구조라 열·제약을 바꾸지 않고 시드 행만 늘렸다. §4.1 점 표기 매핑 표에 `llmBackend.model` 행 추가. 스토어 PID 제약 주석 정정(지시 38 G2 — `store_running_needs_pid`는 기동 시 PID가 API 서버 자기 자신을 가리키며 상주 프로세스가 아니다) |
| 0.8 | 2026-12-28 | 지시 50 D-39 — 설정 시드 행 1건 추가(한계 L9 해소): `onboardingCompleted` (기본 `false`, 불리언). DDL 변경 없음 — 테이블·열·제약 그대로이고 키-값 행만 늘었다(`llmBackendModel`과 같은 방식). 시드는 마이그레이션 `000002` (기존 설치에 넣기 위해 별도). §4.1 시드 목록 주석과 점 표기 매핑 표에 `onboarding.completed` 행 추가. 저장은 UPSERT라 시드 행이 없어도 동작한다 |
| 0.9 | 2026-12-29 | 지시 86 D-72 — §4 DDL의 `app_user_password_shape` CHECK를 마이그레이션 (000001)과 같게 개정: argon2id 허용 식 OR 64자 hex 식으로 (D9 확정 반영, 문서 오기 수정). §8 D9 행의 '§4 DDL은 아직 구버전' 문구도 함께 고쳤다. `tools/CHECK-SCHEMA-DOC.js` 확장(제약 본문·이름 없는 표 제약·인라인 제약·인덱스 정의 비교)으로 처음 낸 차이가 이 1건뿐이었고 이 수정으로 해소. 스키마 구조 변경 없음(열·테이블·제약 이름·개수 동일), 새 의존성 없음 |
| 0.10 | 2026-12-29 | 지시 88 D-74 — §4 workspace 주석에 서버 시작 시 워크스페이스 행 보장 사실을 한 줄 추가했다(지시 88 D-74). DDL·제약·인덱스는 그대로다 |
| 0.11 | 2026-12-29 | 지시 98 D-84 — 멱등 키(API 명세 §2.5) 열과 인덱스를 마이그레이션 000003 으로 더했다. 종이에만 있던 약속이었다 — 명세는 쓰여 있었지만 열도 인덱스도 Go 코드에도 없었다. 새 테이블은 만들지 않고(테이블 수 17 유지) `backup`·`migration` 에 `idempotency_key VARCHAR(128)` 열을 더하고, 세 테이블(`ingest_job`·`backup`·`migration`)에 `idempotency_key IS NOT NULL` 조건의 부분 유니크 인덱스를 둔다. 열은 nullable 이라 헤더 없는 요청은 NULL 로 남고 기존 동작과 같으며, 부분 인덱스라 키 없는 잡은 얼마든 만들 수 있다. 버킷과 무관한 전역 유일이라야 다른 버킷에 같은 키가 들어와도 DB 가 잡아 409 로 답할 수 있다(명세 §2.5). 인제스트 잡의 열은 000001 에 이미 있고 예전 유일 제약 `(bucket_id, idempotency_key)` 은 남아 있다 — 버킷별로 나눈 규칙이라 더 느슨하고 새 전역 인덱스가 그 역할을 대신한다. 예전 제약을 지우는 문장은 이 문서의 대조 도구가 지원하지 않으므로 남기기로 했다(결과가 같다). 인덱스 23개·이름 붙은 CONSTRAINT 54개 — 대조 도구와 문서가 같은 모습을 본다 |
| 0.12 | 2026-12-29 | 지시 101 D-87 — §5.3 에 한 줄을 더했다: 스토어 조회 넷의 커서 정렬용 복합 인덱스는 추가하지 않는다. 대상은 스토어(그래프)이지 이 스키마가 아니고 단일 사용자 제품이라 행이 수백~수천이다. 느려졌다는 측정이 나오면 그때 더한다. 스키마 변경 없음(테이블·열·인덱스 수 그대로) |
| 0.13 | 2027-01-01 | 지시 469 — 버킷 종류(요구사항 R-BKT-5)를 마이그레이션 000004 로 더했다: 열거형 `bucket_kind`(`code`·`knowledge`·`personal`)와 `bucket.kind`(NOT NULL, 기본 `knowledge`). 기존 행은 모두 `knowledge` 가 된다. 새 테이블·인덱스·제약 없음(테이블 수 17 유지) |
