-- 지시 98 D-84: 멱등 키 (API 명세 §2.5) 를 세 테이블에 실제로 둔다.
--
-- 종이에만 있던 약속이었다 — 명세는 쓰여 있었지만 열도 인덱스도 Go 코드에도
-- 없었다. 새 테이블을 만들지 않고 잡 행을 만드는 세 테이블에 열을 더한다
-- (테이블 수 17 유지).
--
-- 열은 nullable 이다 — 헤더 없는 요청은 기존 동작과 같아야 하므로 NULL로 남는다.
-- 부분 유니크 인덱스를 쓰는 이유: NULL 은 서로 겹치지 않는다. 그래서 키 없는
-- 잡은 얼마든 만들 수 있고, 키가 있는 것만 테이블 안에서 하나다. 유니크 제약
-- 을 못 쓰는 이유도 같다(제약으로는 부분 인덱스를 만들 수 없다).
--
-- 버킷과 무관한 전역 유일이다 — 다른 버킷에 같은 키가 들어오면 유니크 위반이
-- 나고, 그때 기존 행을 읽어 대상이 다르면 409 로 답한다(명세 §2.5). 버킷별로
-- 나누면 그 충돌을 DB 가 잡지 못한다.
--
-- 길이는 128 로 자른다 — 헤더 규칙(API 명세 §2.5)이 1~128 이므로 그 이상은
-- 애초에 저장되지 않는다. 초과는 핸들러가 400 으로 거른다.

BEGIN;

-- 인제스트 잡 — 열은 이미 있다(000001 의 idempotency_key). 인덱스만 더한다.
-- 예전에는 (bucket_id, idempotency_key) 유일 제약이었는데 버킷마다 하나씩은
-- 허용한다. 지시 98 D-84 은 테이블 전체에서 하나를 요구하므로 아래 전역 부분
-- 유니크 인덱스가 그 역할을 대신한다(제약은 남아 있어도 전역 규칙을 깨지
-- 않는다 — 전역이 더 강하다). 제약을 지우는 문장은 대조 도구가 지원하지
-- 않으므로 남긴다. 두 규칙이 겹쳐도 결과는 전역 규칙과 같다.
CREATE UNIQUE INDEX ingest_job_idem_key_unique
  ON ingest_job (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 백업 — 열이 없다.
ALTER TABLE backup ADD COLUMN idempotency_key VARCHAR(128);

CREATE UNIQUE INDEX backup_idem_key_unique
  ON backup (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 마이그레이션 — 열이 없다.
ALTER TABLE migration ADD COLUMN idempotency_key VARCHAR(128);

CREATE UNIQUE INDEX migration_idem_key_unique
  ON migration (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

COMMIT;
