-- 지시 50 D-39 되돌리기: 온보딩 완료 시드 행만 지운다 (테이블·열은 그대로).

BEGIN;

DELETE FROM setting WHERE key = 'onboardingCompleted';

COMMIT;
