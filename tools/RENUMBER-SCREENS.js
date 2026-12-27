/**
 * 화면 번호 재부여 — 내비 표시 순서를 번호 순서로 반영한다.
 *
 * 배경: 내비 항목 16개가 화면 번호 순서와 어긋나 있었다(코드 버킷=29, 지식 버킷=30이
 * 내비 최상단 그룹에 속하지만 번호는 마지막). 2026-12-26 사용자 확정으로 재부여.
 * 매핑은 tools/RENUMBER-SCREENS-MAP.json이 단일 진실이다.
 *
 * 처리 단계:
 *   1) SVG 파일 이름 변경 (임시 이름 경유 — 번호 충돌 회피)
 *   2) SVG 내부 참조 치환 (href, 상태바/본문의 "화면 NN" 텍스트, data-screen)
 *   3) 문서 치환 — 요구사항·내비 모델·API 명세의 번호 참조
 *   4) 도구 매핑 표 갱신 (별도 수동 작업 — 이 도구는 파일·문서만 처리)
 *
 * 사용법: node tools/RENUMBER-SCREENS.js [--dry]
 * 재실행 안전: 매핑의 구 번호가 사라졌으면 자동으로 건너뛴다.
 */

import { readFileSync, writeFileSync, readdirSync, renameSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const 현재경로 = fileURLToPath(import.meta.url);
const 루트 = join(dirname(현재경로), '..');
const 목업디렉토리 = join(루트, 'docs', 'MOCKUPS');
const 시만 = process.argv.includes('--dry');

const 맵데이터 = JSON.parse(readFileSync(join(dirname(현재경로), 'RENUMBER-SCREENS-MAP.json'), 'utf8'));
const 매핑 = 맵데이터.매핑;

// 구 번호 → (새 번호, 파일 슬러그)
const 구투신 = new Map();
for (const [구번호, 정보] of Object.entries(매핑)) {
  구투신.set(구번호, { 새번호: 정보.새번호, 파일: 정보.파일 });
}

// ---- 1단계: SVG 파일 이름 변경 (임시 경유) ----
// 예: SCREEN-01-WORKSPACE-OVERVIEW.svg → SCREEN-TMP-A-WORKSPACE-OVERVIEW.svg → SCREEN-01-...
const 파일목록 = readdirSync(목업디렉토리).filter((이름) => /^SCREEN-\d\d-[A-Z-]+\.svg$/.test(이름));
let 변경파일 = 0;
const 임시작업목록 = [];

for (const 파일이름 of 파일목록) {
  const 구번호 = 파일이름[7];
  const 구번호전체 = 파일이름.slice(7, 9);
  const 슬러그 = 파일이름.slice(10, -4);
  const 대상 = 구투신.get(구번호전체);
  if (!대상) {
    console.log(`  건너뜀  ${파일이름}  (매핑에 없음)`);
    continue;
  }
  if (구번호전체 === 대상.새번호 && 슬러그 === 대상.파일) {
    console.log(`  건너뜀  ${파일이름}  (이미 새 번호)`);
    continue;
  }
  임시작업목록.push({ 구파일: 파일이름, 임시파일: `SCREEN-TMP-${구번호전체}-${슬러그}.svg`, 새파일: `SCREEN-${대상.새번호}-${대상.파일}.svg` });
  변경파일 += 1;
}

if (!시만) {
  for (const 작업 of 임시작업목록) {
    renameSync(join(목업디렉토리, 작업.구파일), join(목업디렉토리, 작업.임시파일));
  }
  for (const 작업 of 임시작업목록) {
    renameSync(join(목업디렉토리, 작업.임시파일), join(목업디렉토리, 작업.새파일));
  }
}
console.log(`1단계 파일 이름: ${변경파일}건` + (시만 ? ' (시만)' : ''));

// ---- 2단계: SVG 내부 참조 치환 ----
// 치환 대상:
//   a) href="SCREEN-XX-SLUG.html" → 새 번호·새 슬러그
//   b) 텍스트 "화면 NN" — 문맥별 수동 확인이 필요하므로 여기서는 파일 전체 참조(a)만
//      처리하고, "화면 NN" 텍스트는 목록을 출력해 수동 검수한다.
let 치환참조 = 0;
const 텍스트경고목록 = [];
for (const 파일이름 of readdirSync(목업디렉토리).filter((이름) => /^SCREEN-\d\d-[A-Z-]+\.svg$/.test(이름))) {
  const 경로 = join(목업디렉토리, 파일이름);
  const 원본 = readFileSync(경로, 'utf8');
  let 갱신본 = 원본;
  갱신본 = 갱신본.replace(/SCREEN-\d\d-[A-Z-]+\.html/g, (전체) => {
    const 구번호 = 전체[7] + 전체[8];
    const 슬러그 = 전체.slice(10, -5);
    const 대상 = 구투신.get(구번호);
    if (!대상 || 대상.파일 !== 슬러그) {
      // 이미 새 번호이거나 슬러그가 다르면 그대로 둔다
      // 단, 슬러그가 같고 번호가 다르면(재부여 대상) 교체
      if (대상 && 대상.파일 === 슬러그) {
        치환참조 += 1;
        return `SCREEN-${대상.새번호}-${대상.파일}.html`;
      }
      return 전체;
    }
    치환참조 += 1;
    return `SCREEN-${대상.새번호}-${대상.파일}.html`;
  });
  // "화면 NN" 텍스트 목록 (수동 검수용)
  for (const 매치 of 갱신본.matchAll(/화면 (\d\d)/g)) {
    텍스트경고목록.push({ 파일: 파일이름, 번호: 매치[1] });
  }
  if (갱신본 !== 원본 && !시만) writeFileSync(경로, 갱신본, 'utf8');
}
console.log(`2단계 SVG 참조 치환: ${치환참조}건` + (시만 ? ' (시만)' : ''));
if (텍스트경고목록.length > 0) {
  console.log('  ⚠ "화면 NN" 텍스트 잔존 (문맥 확인 필요):');
  for (const 항목 of 텍스트경고목록) {
    console.log(`    ${항목.파일}: 화면 ${항목.번호}`);
  }
}

// ---- 3단계: 문서 치환 ----
// 치환 정책 (2026-12-26 재부여 확정 시):
//   1) SCREEN-XX-SLUG 참조는 전부 새 번호로 치환 (링크 무결성)
//   2) 본문 "화면 NN" 텍스트는 새 번호로 치환하되 "화면 NN종" 카운트 표현은 제외
//   3) 변경 이력 행(줄 시작이 "| 0.") 안의 "화면 NN"·"SCREEN-XX"는 원본 번호 유지
//      (과거 작업의 사료 기록) — 재부여 사실은 새 이력 행으로만 기록
//   4) 부록 C 절의 과거 서술("SCREEN-29·30으로 개정했다")은 이력 행과 같은 원칙 —
//      문장에 "개정했다"·"작성"·"교체" 등 과거 서술이면 원본 번호 유지
const 문서목록 = [
  'docs/KNOWLEDGE-STUDIO-REQUIREMENTS.md',
  'docs/MOCKUPS/NAV-MODEL.md',
  'docs/KNOWLEDGE-STUDIO-API-SPEC.md',
  'docs/KNOWLEDGE-STUDIO-DB-SCHEMA.md',
];
let 문서참조 = 0;
let 이력유지 = 0;
const 문서텍스트경고 = [];

function 치환키(문서줄) {
  return 문서줄;
}

for (const 문서경로상대 of 문서목록) {
  const 경로 = join(루트, 문서경로상대);
  if (!existsSync(경로)) continue;
  const 원본 = readFileSync(경로, 'utf8');
  const 줄목록 = 원본.split('\n');
  const 갱신줄목록 = 줄목록.map((줄) => {
    const 이력행 = /^\| 0\.\d+ \|/.test(줄.trim());
    let 갱신줄 = 줄;
    // SCREEN-XX-SLUG 치환
    갱신줄 = 갱신줄.replace(/SCREEN-\d\d-[A-Z-]+/g, (전체) => {
      const 구번호 = 전체.slice(7, 9);
      const 슬러그 = 전체.slice(10);
      const 대상 = 구투신.get(구번호);
      if (대상 && 대상.파일 === 슬러그) {
        if (이력행) { 이력유지 += 1; return 전체; }
        문서참조 += 1;
        return `SCREEN-${대상.새번호}-${대상.파일}`;
      }
      return 전체;
    });
    // "화면 NN" 치환 — "화면 NN종"은 카운트 표현이므로 제외 (부정형 전방 탐색)
    갱신줄 = 갱신줄.replace(/화면 (\d\d)(?!종)/g, (전체, 구번호) => {
      const 대상 = 구투신.get(구번호);
      if (!대상) return 전체;
      if (이력행) { 이력유지 += 1; return 전체; }
      문서참조 += 1;
      return `화면 ${대상.새번호}`;
    });
    // 과거 서술 감지 경고를 위해 치환된 문장 수집
    if (갱신줄 !== 줄 && /개정했다|작성|교체했다|신설/.test(줄) && !이력행 && 문서경로상대.includes('REQUIREMENTS')) {
      문서텍스트경고.push({ 문서: 문서경로상대, 줄: 줄.trim().slice(0, 70) });
    }
    return 갱신줄;
  });
  const 갱신본 = 갱신줄목록.join('\n');
  if (갱신본 !== 원본 && !시만) writeFileSync(경로, 갱신본, 'utf8');
}
console.log(`3단계 문서 치환: ${문서참조}건 (이력 행 유지 ${이력유지}건)` + (시만 ? ' (시만)' : ''));
if (문서텍스트경고.length > 0) {
  console.log('  ⚠ 과거 서술 문장 (치환 결과 검수 필요):');
  for (const 항목 of 문서텍스트경고) console.log(`    ${항목.문서}: ${항목.줄}`);
}

console.log('완료. 도구 매핑 표(ADD-NAV-LINKS·REBUILD-NAV 등)는 수동 갱신 대상이다.');
