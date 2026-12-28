-- 지시 50 D-39: 온보딩 완료 값 시드 (한계 L9 해소).
-- DDL 변경 없음 — setting 테이블의 키-값 행 하나를 더한다 (llmBackendModel 때와 같은 방식).
-- 키 이름은 평탄 카멜케이스 — API 표기는 onboarding.completed (매핑: settinghandler).
--
-- 기본값은 false: 온보딩을 끝내지 않은 상태로 보는 편이 안전하다.
-- 이미 버킷이 있는 기존 설치에서도 이 행은 false로 들어간다고 두고,
-- 화면이 'false 이고 버킷 0개'일 때만 온보딩으로 보내므로 끌려가지 않는다
-- (그 경우 홈으로 보내고 그 자리에서 true로 저장한다 — SDD §4.2).

BEGIN;

INSERT INTO setting (key, value)
VALUES ('onboardingCompleted', 'false')
ON CONFLICT (key) DO NOTHING;

COMMIT;
