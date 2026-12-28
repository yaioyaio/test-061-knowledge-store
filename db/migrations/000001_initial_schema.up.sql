-- 초기 스키마: 테이블 17개, 열거형 10종, 인덱스, 트리거
-- 원본: docs/KNOWLEDGE-STUDIO-DB-SCHEMA.md v0.5 §4 DDL
-- D9 개정 반영: app_user_password_shape CHECK에 argon2id 허용 추가
-- 검증: PostgreSQL 18.7 (포트 5433) 적용 확인 — 테이블 17개, 제약 175건
-- 검증일: 2026-12-27

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. 열거형
--    라벨은 식별자라 하이픈을 쓸 수 없다. API 표기와 다른 값은 매핑표를 참조.
-- ---------------------------------------------------------------------------

CREATE TYPE integration_mode     AS ENUM ('logical', 'physical');
CREATE TYPE ingest_mode          AS ENUM ('auto', 'semi_auto', 'manual');
CREATE TYPE store_state          AS ENUM ('running', 'stopped', 'archived', 'error');
CREATE TYPE bucket_state         AS ENUM ('active', 'archived', 'purged');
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
  -- 실행 중인 스토어는 PID를 가져야 한다 (F5 프로세스 감시 근거)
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
  -- 멱등 키는 버킷 안에서 유일해야 새 잡을 만들지 않는다
  CONSTRAINT ingest_job_idempotency_unique UNIQUE (bucket_id, idempotency_key)
);

CREATE INDEX ingest_job_bucket_state ON ingest_job (bucket_id, state);
CREATE INDEX ingest_job_queued ON ingest_job (queued_at) WHERE state IN ('queued', 'running');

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
  expression           TEXT NOT NULL,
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
  error_detail   TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at    TIMESTAMPTZ,

  CONSTRAINT backup_id_shape CHECK (id ~ '^bkp-[0-9A-HJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT backup_path_unique UNIQUE (path),
  CONSTRAINT backup_hash_shape CHECK (content_hash IS NULL OR content_hash ~ '^[0-9a-f]{64}$')
);

CREATE INDEX backup_created ON backup (created_at DESC);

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
  password_hash  TEXT NOT NULL,              -- argon2id 인코딩 (확정 D9) 또는 과도기 SHA-256 64자 hex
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
