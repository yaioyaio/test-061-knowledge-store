-- 초기 스키마 되돌리기: 테이블 17개, 열거형 14종, 함수 3종, 트리거 8종 삭제
-- 삭제 순서 (의존성 역전):
--   트리거 → 테이블(CHECK 제약이 함수에 의존하므로 테이블 먼저) → 함수 → 열거형

BEGIN;

-- 1. 트리거 전체 삭제 (8종)
DROP TRIGGER IF EXISTS app_user_touch ON app_user;
DROP TRIGGER IF EXISTS bucket_touch ON bucket;
DROP TRIGGER IF EXISTS bucket_store_touch ON bucket_store;
DROP TRIGGER IF EXISTS document_touch ON document;
DROP TRIGGER IF EXISTS setting_touch ON setting;
DROP TRIGGER IF EXISTS tag_touch ON tag;
DROP TRIGGER IF EXISTS tag_rule_touch ON tag_rule;
DROP TRIGGER IF EXISTS workspace_touch ON workspace;

-- 2. 테이블 삭제 (의존성 역순 — 외래키 참조 역전 반영)
-- 참조 그래프:
--   workspace ← bucket ← {bucket_store, document, ingest_job, wiki_page, review_item}
--   tag ← {tag_rule, tag_assignment, tag_bulk_operation}
--   tag_rule ← tag_assignment
--   backup ← migration, bucket ← migration
DROP TABLE IF EXISTS tag_assignment;
DROP TABLE IF EXISTS tag_bulk_operation;
DROP TABLE IF EXISTS tag_rule;
DROP TABLE IF EXISTS tag;
DROP TABLE IF EXISTS migration;
DROP TABLE IF EXISTS wiki_page;
DROP TABLE IF EXISTS review_item;
DROP TABLE IF EXISTS ingest_job;
DROP TABLE IF EXISTS document;
DROP TABLE IF EXISTS bucket_store;
DROP TABLE IF EXISTS bucket;
DROP TABLE IF EXISTS backup;
DROP TABLE IF EXISTS notification;
DROP TABLE IF EXISTS app_session;
DROP TABLE IF EXISTS app_user;
DROP TABLE IF EXISTS setting;
DROP TABLE IF EXISTS workspace;

-- 3. 함수 삭제 (스키마 문서 §4: set_updated_at, is_ulid, is_gid — 3종)
-- 테이블의 CHECK 제약이 소멸된 후 삭제해야 의존성 오류가 없다
DROP FUNCTION IF EXISTS is_ulid(text);
DROP FUNCTION IF EXISTS is_gid(text);
DROP FUNCTION IF EXISTS set_updated_at();

-- 4. 열거형 삭제 (14종 — 스키마 문서 §4와 대조 완료)
DROP TYPE IF EXISTS run_state;
DROP TYPE IF EXISTS backup_kind;
DROP TYPE IF EXISTS tag_origin;
DROP TYPE IF EXISTS migration_state;
DROP TYPE IF EXISTS migration_direction;
DROP TYPE IF EXISTS notification_level;
DROP TYPE IF EXISTS review_state;
DROP TYPE IF EXISTS job_state;
DROP TYPE IF EXISTS job_kind;
DROP TYPE IF EXISTS confidence_tag;
DROP TYPE IF EXISTS bucket_state;
DROP TYPE IF EXISTS store_state;
DROP TYPE IF EXISTS ingest_mode;
DROP TYPE IF EXISTS integration_mode;

COMMIT;