/**
 * BUILD-DOCS.JS — docs 하위 마크다운 전체를 HTML로 일괄 변환하고 검증한다.
 *
 * 용법:
 *   node tools/BUILD-DOCS.JS          전체 변환 + 검증
 *   node tools/BUILD-DOCS.JS --check  변환만 (검증 생략)
 *
 * 변환 대상은 docs 하위 .md 전부다. 새 문서를 넣으면 자동으로 함께 변환된다.
 * 출력 확장자는 소문자 .html 이고 파일명은 마크다운과 동일하게 유지한다.
 */

import { readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname, basename } from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..');
const DOCS = join(ROOT, 'docs');
const SELF = join(ROOT, 'tools', 'MD2HTML.js');
const CHECK = join(ROOT, 'tools', 'CHECK-HTML.js');

const skipCheck = process.argv.includes('--check');

/** 문서 제목 — 문서 헤더의 첫 H1을 쓰되, 없으면 파일명에서 만든다 */
const TITLES = {
  'docs/KNOWLEDGE-STUDIO-REQUIREMENTS.md': '지식 스튜디오 요구사항 v0.9',
  'docs/KNOWLEDGE-STUDIO-API-SPEC.md': '지식 스튜디오 API 명세 v0.5',
  'docs/KNOWLEDGE-STUDIO-SDD-SCENARIOS.md': '지식 스튜디오 화면 기능 시나리오 (SDD)',
  'docs/KNOWLEDGE-STUDIO-TECH-STACK.md': '지식 스튜디오 기술 스택',
  'docs/KNOWLEDGE-STUDIO-SECURITY-GUIDE.md': '지식 스튜디오 보안 구성 가이드',
  'docs/KNOWLEDGE-STUDIO-PRE-IMPLEMENTATION.md': '지식 스튜디오 구현 착수 전 가이드',
  'docs/KNOWLEDGE-STUDIO-CODING-STANDARDS.md': '지식 스튜디오 코딩 규칙',
  'docs/MOCKUPS/NAV-MODEL.md': '내비게이션 모델',
};

/** 문서 라벨 — 상단바에 표시되는 짧은 분류명 */
const LABELS = {
  'docs/KNOWLEDGE-STUDIO-REQUIREMENTS.md': 'REQUIREMENTS',
  'docs/KNOWLEDGE-STUDIO-API-SPEC.md': 'API SPEC',
  'docs/KNOWLEDGE-STUDIO-SDD-SCENARIOS.md': 'SDD SCENARIOS',
  'docs/KNOWLEDGE-STUDIO-TECH-STACK.md': 'TECH STACK',
  'docs/KNOWLEDGE-STUDIO-SECURITY-GUIDE.md': 'SECURITY',
  'docs/KNOWLEDGE-STUDIO-PRE-IMPLEMENTATION.md': 'PRE-IMPL',
  'docs/KNOWLEDGE-STUDIO-CODING-STANDARDS.md': 'CODING',
  'docs/MOCKUPS/NAV-MODEL.md': 'MOCKUPS',
};

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.toLowerCase().endsWith('.md')) out.push(full);
  }
  return out;
}

const targets = walk(DOCS).sort();
if (!targets.length) {
  console.error('변환 대상 마크다운이 없습니다:', DOCS);
  process.exit(1);
}

let built = 0;
let failed = 0;
const results = [];

for (const abs of targets) {
  const rel = relative(ROOT, abs);
  const out = abs.replace(/\.md$/i, '.html');
  const title = TITLES[rel] ?? basename(out, '.html').replace(/[-_]/g, ' ');
  const label = LABELS[rel] ?? dirname(rel);

  try {
    execFileSync(process.execPath, [SELF, abs, '--title', title, '--doc', label], {
      cwd: ROOT,
      stdio: 'pipe',
    });
    built++;

    let checkLine = '검증 생략';
    let ok = true;
    if (!skipCheck && existsSync(CHECK)) {
      try {
        execFileSync(process.execPath, [CHECK, abs, out], { cwd: ROOT, stdio: 'pipe' });
        checkLine = '무손실 확인';
      } catch (e) {
        ok = false;
        checkLine = '검증 실패';
        failed++;
        console.error(String(e.stderr ?? e.stdout ?? e));
      }
    }
    results.push({ rel, out: relative(ROOT, out), ok, checkLine });
  } catch (e) {
    failed++;
    results.push({ rel, out: relative(ROOT, out), ok: false, checkLine: '변환 실패' });
    console.error(String(e.stderr ?? e.stdout ?? e));
  }
}

console.log(`\n빌드 결과: ${built}/${targets.length} 변환 성공${failed ? `, 실패 ${failed}건` : ''}\n`);
for (const r of results) {
  console.log(`  ${r.ok ? 'OK  ' : 'FAIL'}  ${r.rel.padEnd(44)} ${r.checkLine}`);
}
console.log();
process.exit(failed === 0 ? 0 : 1);