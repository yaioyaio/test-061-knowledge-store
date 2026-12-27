-- 시드: 기본 워크스페이스 1개 (개발·테스트 환경 전용)
-- 단일 사용자 전제 (API 명세 §3.1)
-- ULID는 결정값: 타임스탬프 2026-12-27 00:00:00 UTC + 랜덤 0 (재현 가능)
-- 기본 설정 7종은 마이그레이션에 이미 시드됨 (스키마 §4 주석).
-- 여기에 추가하는 키는 스키마 시드에 없는 것만.

INSERT INTO workspace (id, name, integration_mode)
VALUES ('ws-06HCX2YM000000000000000000', '기본 워크스페이스', 'logical')
ON CONFLICT (id) DO NOTHING;
