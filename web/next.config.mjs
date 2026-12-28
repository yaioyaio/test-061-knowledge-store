/**
 * 로컬 개발 참고: API 프록시는 app/api/v1/[...path]/route.ts 가 담당한다.
 * (next.config 리라이트는 목적지에 IPv6 대괄호를 못 쓰므로 라우트 핸들러 방식 채택)
 */

// 지시 43 C4: 익명 기본 내보내기 경고(import/no-anonymous-default-export)를
// 없애기 위해 변수로 분리한다 — 동작은 그대로다.
const nextConfig = {};

export default nextConfig;