/**
 * 시각 표시 영구 검사 (지시 104 D-90).
 *
 * 화면에서 날짜를 직접 포맷하면 실패한다 — 공용 함수 `formatDateTime`으로만
 * 표시해야 한다. 화면마다 제각각 포맷하면 한 화면은 UTC 원문, 한 화면은 로케일
 * 문자열로 보이는 것이 지난 결함이었다. 검사 대상은 `web/app`·`web/src` 의
 * 모든 .ts/.tsx 이다.
 *
 * 예외는 검사 자신 하나뿐이다 — 감시 대상의 이름을 적어야 하므로 불가피하다.
 * 새 화면이 직접 포맷하면 반드시 깨지고, 다른 파일은 예외가 없다.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** 이 파일의 위치 — 검사 기준 폴더는 실행 작업 폴더가 아니라 이 파일이다. */
const HERE = dirname(fileURLToPath(import.meta.url));
/** 웹 패키지 루트 (`web/src/lib`의 두 단계 위). */
const WEB_ROOT = dirname(dirname(HERE));

/** 검사 대상 폴더 — 화면(`app`)과 화면이 쓰는 코드(`src`) 모두 본다. */
const TARGET_DIRS = ['app', 'src'];

/**
 * 검사에서 제외할 파일.
 * - `src/lib/datetime.ts` — 공용 함수 자신(이 함수가 유일한 포맷 지점이다).
 * - `src/lib/datetime.test.ts` — 단위 테스트의 기대값이 표기다.
 * - 이 파일 — 감시할 패턴을 문자열로 적어야 한다.
 */
const SELF = relative(WEB_ROOT, fileURLToPath(import.meta.url));
const EXCLUDED = new Set([
  'src/lib/datetime.ts',
  'src/lib/datetime.test.ts',
  SELF,
]);

/** 금지할 직접 포맷 호출 — 이 중 하나라도 한 줄에 있으면 실패다. */
const FORBIDDEN: Array<[RegExp, string]> = [
  [/toLocaleString\s*\(/, 'toLocaleString'],
  [/toLocaleDateString\s*\(/, 'toLocaleDateString'],
  [/toLocaleTimeString\s*\(/, 'toLocaleTimeString'],
  [/Intl\.DateTimeFormat/, 'Intl.DateTimeFormat'],
];

const SKIP_DIRS = new Set(['node_modules', '.next', '.turbo', 'coverage']);

/** 아래로 내려가며 확장자에 맞는 파일을 모은다. */
function findSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      out.push(...findSourceFiles(join(dir, entry.name)));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      out.push(join(dir, entry.name));
    }
  }
  return out;
}

describe('화면에서 직접 날짜 포맷 금지', () => {
  it('화면 코드는 공용 함수 formatDateTime 으로만 시각을 표시한다', () => {
    const files = TARGET_DIRS.flatMap((dir) => findSourceFiles(join(WEB_ROOT, dir))).sort();
    expect(files.length, '검사 대상이 없다 — 폴더 이름을 잘못 적지 않았는지 확인').toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const rel = relative(WEB_ROOT, file);
      if (EXCLUDED.has(rel)) continue;

      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        for (const [pattern, label] of FORBIDDEN) {
          if (pattern.test(line)) violations.push(`${rel}:${i + 1}: ${label}`);
        }
      });
    }

    expect(
      violations,
      `직접 날짜 포맷 호출 — 공용 함수 formatDateTime 을 쓰세요:\n${violations.join('\n')}`,
    ).toHaveLength(0);
  });

  it('검사 대상에 화면 코드가 실제로 걸린다 — 검사 식이 죽지 않았다는 증명', () => {
    // 검사가 아무것도 보지 않으면 항상 통과한다. 대상이 비어 있지 않고,
    // 금지 패턴을 가진 한 줄을 정확히 집어내는지로 검사가 살아 있음을 보인다.
    const files = TARGET_DIRS.flatMap((dir) => findSourceFiles(join(WEB_ROOT, dir))).sort();
    const seen = new Set(files.map((f) => relative(WEB_ROOT, f)));
    expect(seen.has('app/page.tsx'), 'app/page.tsx 를 못 찾았다').toBe(true);
    expect(seen.has('src/lib/api.ts'), 'src/lib/api.ts 를 못 찾았다').toBe(true);

    const probe = 'x.toLocaleDateString("ko-KR")';
    const hits = FORBIDDEN.filter(([pattern]) => pattern.test(probe));
    expect(hits.map(([, label]) => label)).toEqual(['toLocaleDateString']);
  });
});