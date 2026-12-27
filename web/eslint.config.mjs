// ESLint flat config — Next.js 공식 방식 (eslint-config-next 16.5.3).
// 규칙: next/core-web-vitals + typescript. 정적 검사가 tsc 뿐이던 상태에서 린트 복구.
// 웹 테스트 프레임워크는 도입하지 않는다 (도구 선택은 사용자 결정 대기).
// 주의: typescript-eslint가 TS 7 API를 아직 지원하지 않아 typescript는 6.0.3 고정
// (eslint-config-next peer 범위 ">=4.8.4 <6.1.0"). TS 7 지원 릴리스 확인 후 올린다.
import { defineConfig } from "eslint/config";
import coreWebVitals from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

export default defineConfig([
  ...coreWebVitals,
  ...typescript,
  {
    ignores: [".next/**", "node_modules/**", "next-env.d.ts"],
  },
]);
