-- 지시 469: 버킷 종류 (요구사항 R-BKT-5 — 잠정 결정).
--
-- 내비의 세 갈래(코드 / 프로젝트 · 지식 / 문서 · 개인 노트) 화면이 해당 종류의
-- 버킷을 먼저 고르게 하려고 버킷에 종류 값을 둔다. 스토어 구조·격리에는 영향이
-- 없다 — 분류 값일 뿐이다.
--
-- 기본값이 knowledge 이므로 기존 행은 모두 knowledge 가 된다. 사용자가 버킷
-- 관리에서 바꾼다. 새 테이블·인덱스·제약은 없다(테이블 수 17 유지).

BEGIN;

CREATE TYPE bucket_kind AS ENUM ('code', 'knowledge', 'personal');

ALTER TABLE bucket ADD COLUMN kind bucket_kind NOT NULL DEFAULT 'knowledge';

COMMIT;
