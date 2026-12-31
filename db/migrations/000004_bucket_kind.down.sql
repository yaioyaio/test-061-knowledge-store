-- 지시 469 되돌리기 — 열과 열거형을 지운다.

BEGIN;

ALTER TABLE bucket DROP COLUMN IF EXISTS kind;

DROP TYPE IF EXISTS bucket_kind;

COMMIT;
