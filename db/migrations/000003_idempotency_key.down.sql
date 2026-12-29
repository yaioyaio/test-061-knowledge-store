-- 지시 98 D-84 되돌리기 — 인덱스와 열을 지운다.
--
-- 인제스트 잡의 예전 유일 제약(000001)은 지우지 않았으므로 되돌릴 필요도
-- 없다 — 그대로 남아 있다. 지운 것만 다시 둔다.

BEGIN;

DROP INDEX IF EXISTS migration_idem_key_unique;
ALTER TABLE migration DROP COLUMN IF EXISTS idempotency_key;

DROP INDEX IF EXISTS backup_idem_key_unique;
ALTER TABLE backup DROP COLUMN IF EXISTS idempotency_key;

DROP INDEX IF EXISTS ingest_job_idem_key_unique;
-- 열은 000001 에 있다 — 예전 동작으로 되돌아가야 하므로 남긴다.

COMMIT;
