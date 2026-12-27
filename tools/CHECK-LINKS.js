/**
 * 링크 그래프 검증 — 모든 HTML의 내부 href가 실제 앵커/파일을 가리키는지 검사한다.
 * 파일 쓰기를 하지 않는 읽기 전용 검증이다.
 *
 * 사용법: node tools/CHECK-LINKS.js
 * 기대 출력: "깨진 링크: 0건"
 *
 * 배경: 임시 폴더의 링크그래프.py를 영속화한 것이다(하네스 검토 H-3).
 * 검증 대상은 변환 산출물(HTML)이며, 마크다운 원본이 아니라 HTML 기준이다.
 */

import { readFileSync, existsSync } from 'node:fs';
import { globSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const 현재경로 = fileURLToPath(import.meta.url);
const 루트 = join(dirname(현재경로), '..');
const 과정 = (relative) => join(루트, relative);

// 문서 매핑: 마크다운 원본 → 변환 HTML (검사는 HTML 기준)
const 문서경로 = {
  'docs/KNOWLEDGE-STUDIO-REQUIREMENTS.md': 'docs/KNOWLEDGE-STUDIO-REQUIREMENTS.html',
  'docs/KNOWLEDGE-STUDIO-API-SPEC.md': 'docs/KNOWLEDGE-STUDIO-API-SPEC.html',
  'docs/KNOWLEDGE-STUDIO-DB-SCHEMA.md': 'docs/KNOWLEDGE-STUDIO-DB-SCHEMA.html',
  'docs/MOCKUPS/NAV-MODEL.md': 'docs/MOCKUPS/NAV-MODEL.html',
  'docs/KNOWLEDGE-STUDIO-SDD-SCENARIOS.md': 'docs/KNOWLEDGE-STUDIO-SDD-SCENARIOS.html',
  'docs/KNOWLEDGE-STUDIO-TECH-STACK.md': 'docs/KNOWLEDGE-STUDIO-TECH-STACK.html',
};

// 검사 대상 수집
const 검사파일 = [];
for (const htmlPath of Object.values(문서경로)) 검사파일.push(htmlPath);
for (const p of globSync('docs/MOCKUPS/SCREEN-*.html', { cwd: 루트 })) {
  검사파일.push(`docs/MOCKUPS/${p.split('/').pop()}`);
}
검사파일.push('docs/MOCKUPS/INDEX.html');
검사파일.push('docs/INDEX.html');

// 코딩 규칙 §5.6: 한글 변수명과 const/let 사이 공백 필수 — 여기서는 영어 변수명 사용.
const 파일내용 = new Map();
const 앵커셋 = new Map();

function 앵커수집(경로) {
  const 앵커 = new Set();
  const 내용 = 파일내용.get(경로) ?? '';
  for (const 매치 of 내용.matchAll(/id="([^"]+)"/g)) 앵커.add(매치[1]);
  for (const 매치 of 내용.matchAll(/<a name="([^"]+)"/g)) 앵커.add(매치[1]);
  return 앵커;
}

let 총링크 = 0;
const 깨짐 = [];

for (const 경로 of 검사파일) {
  const 절대 = 과정(경로);
  if (!existsSync(절대)) {
    깨짐.push([경로, '(파일 없음)']);
    continue;
  }
  const 내용 = readFileSync(절대, 'utf8');
  파일내용.set(경로, 내용);
  앵커셋.set(경로, 앵커수집(경로));
}

for (const 경로 of 검사파일) {
  const 내용 = 파일내용.get(경로);
  if (내용 === undefined) continue;
  const 기준디렉토리 = dirname(경로);
  for (const hrefMatch of 내용.matchAll(/href="([^"]+)"/g)) {
    const href = hrefMatch[1];
    if (/^(https?:|mailto:)/.test(href)) continue;
    총링크++;

    const 해시인덱스 = href.indexOf('#');
    const 파일부분 = 해시인덱스 >= 0 ? href.slice(0, 해시인덱스) : href;
    const 앵커부분 = 해시인덱스 >= 0 ? href.slice(해시인덱스 + 1) : null;

    let 대상키 = 경로;
    let 앵커확인 = true;

    if (파일부분) {
      const 대상 = normalize(join(루트, 기준디렉토리, 파일부분));
      if (!existsSync(대상)) {
        깨짐.push([경로, href]);
        continue;
      }
      // 대상이 검사 목록에 있으면 그 앵커셋 사용, 없어도 파일 존재만으로 통과
      const 상대대상 = 대상.slice(루트.length + 1);
      대상키 = 상대대상;
      앵커확인 = 앵커셋.has(상대대상);
    }

    if (앵커부분 && 앵커확인) {
      const 대상앵커 = 앵커셋.get(대상키) ?? 앵커셋.get(경로) ?? new Set();
      if (!대상앵커.has(앵커부분)) {
        깨짐.push([경로, href]);
      }
    }
  }
}

console.log(`총 내부 링크: ${총링크}건`);
if (깨짐.length > 0) {
  console.log(`깨진 링크: ${깨짐.length}건`);
  for (const [경로, href] of 깨짐.slice(0, 20)) {
    console.log(` - ${경로} → ${href}`);
  }
  process.exitCode = 1;
} else {
  console.log('깨진 링크: 0건');
}
