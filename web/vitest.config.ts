// 웹 테스트 설정 (지시 29 D-16) — Vitest + jsdom.
// 단위·컴포넌트 테스트만. 브라우저 E2E 는 범위 밖 (프로젝트 규칙).
// 번들러 설정을 따로 두지 않는 것이 이 조합을 고른 근거 (Next.js 공식 안내).
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    // tsconfig paths '@/*': ['./*'] 반영 — '@' 는 web 패키지 루트.
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    include: ['**/*.test.{ts,tsx}'],
    exclude: ['node_modules/**', '.next/**'],
  },
});
