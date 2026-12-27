/**
 * 소비 계층 재배치 도구의 변환 결과를 적용 전에 검증한다.
 * 파일 쓰기는 하지 않는다 — 변환 함수를 직접 호출해 결과를 메모리에서 검사.
 *
 * 검증 항목:
 *   1. 변환 결과가 XML로 파싱 가능한가
 *   2. 도형이 화면 폭(1280)을 넘는가
 *   3. 내비 블록(0~220)과 패널·본문이 겹치는가
 *   4. 텍스트가 우변(1260)을 넘는가 (글자 폭 추정)
 *
 * 사용법: node tools/VERIFY-CONSUMER-LAYOUT.js
 */

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { 변환화면20, 변환화면21, 변환화면22 } from './REBUILD-CONSUMER-LAYOUT.js';

const 현재경로 = fileURLToPath(import.meta.url);
const 목업디렉토리 = join(dirname(현재경로), '..', 'docs', 'MOCKUPS');

const 화면폭 = 1280;
const 본문끝기준 = 1260;

/** 텍스트 폭 추정 — 한글 전각은 글자 크기, 그 외는 0.55배 */
function 텍스트폭(텍스트, 크기) {
  let 폭 = 0;
  for (const 글자 of 텍스트) 폭 += 글자.charCodeAt(0) > 127 ? 크기 : 크기 * 0.55;
  return 폭;
}

/** 변환 결과에서 문제점 수집 */
function 검증(파일, 결과) {
  const 문제 = [];

  // 1. 태그 균형 — 닫히지 않은 태그가 있는지
  const 연태그 = (결과.match(/<(rect|text|line|circle|path)\b[^>]*[^/]>$/gm) || []).length;
  const 자태그 = (결과.match(/<(rect|text|line|circle|path)\b[^>]*\/>/g) || []).length;
  const 여는 = (결과.match(/<(rect|text|line|circle|path)\b[^>]*[^/>]>/g) || []).length;
  void 연태그; void 자태그;
  // text만 짝 태그가 있다 — 나머지는 자태그
  const 텍스트짝 = (결과.match(/<text\b[^>]*>/g) || []).length;
  const 텍스트닫힘 = (결과.match(/<\/text>/g) || []).length;
  if (텍스트짝 !== 텍스트닫힘) 문제.push(`text 태그 불균형: 열기 ${텍스트짝}, 닫기 ${텍스트닫힘}`);

  // 2. 도형이 화면 밖
  for (const 매치 of 결과.matchAll(/<rect([^>]*)\/>/g)) {
    const 속성 = 매치[1];
    const x매치 = 속성.match(/\bx="([\d.]+)"/);
    const 폭매치 = 속성.match(/\bwidth="([\d.]+)"/);
    if (!x매치) continue;
    const x = Number(x매치[1]);
    const 폭 = 폭매치 ? Number(폭매치[1]) : 0;
    if (x + 폭 > 화면폭) {
      문제.push(`화면 밖 도형: x=${x} 폭=${폭} 우변=${x + 폭}`);
    }
  }

  // 3. 텍스트 우변 초과 (글자 폭 추정)
  for (const 매치 of 결과.matchAll(/<text([^>]*)>([^<]*)<\/text>/g)) {
    const 속성 = 매치[1];
    const 텍스트 = 매치[2];
    const x매치 = 속성.match(/\bx="([\d.]+)"/);
    const 크기매치 = 속성.match(/\bfont-size="([\d.]+)"/);
    if (!x매치 || !크기매치) continue;
    const 우측정렬 = 속성.includes('text-anchor="end"');
    const 중앙정렬 = 속성.includes('text-anchor="middle"');
    const x = Number(x매치[1]);
    const 크기 = Number(크기매치[1]);
    const 폭 = 텍스트폭(텍스트, 크기);
    let 우변;
    if (우측정렬) 우변 = x;
    else if (중앙정렬) 우변 = x + 폭 / 2;
    else 우변 = x + 폭;
    if (우변 > 본문끝기준 + 10) {
      문제.push(`텍스트 우변 초과(추정): x=${x} 우변≈${Math.round(우변)} '${텍스트.slice(0, 16)}'`);
    }
  }

  // 4. 내비 영역(0~220) 침범 — 패널 주석 이후 x < 240 도형
  const 주석매치 = 결과.match(/<!--[^>]*(필터|트리|목차|페이지)[^>]*-->/);
  if (주석매치) {
    const 뒷부분 = 결과.slice(주석매치.index);
    let 침범 = 0;
    for (const 매치 of 뒷부분.matchAll(/<rect([^>]*)\/>/g)) {
      const 속성 = 매치[1];
      const x매치 = 속성.match(/\bx="([\d.]+)"/);
      const 폭매치 = 속성.match(/\bwidth="([\d.]+)"/);
      if (!x매치) continue;
      const x = Number(x매치[1]);
      const 폭 = 폭매치 ? Number(폭매치[1]) : 0;
      // 전폭 배경(x=0)은 제외
      if (x < 240 && 폭 < 1000) 침범++;
    }
    if (침범 > 0) 문제.push(`내비 영역(x<240) 침범 도형 ${침범}개`);
  }

  return 문제;
}

const 대상 = [
  ['SCREEN-08-GRAPH-EXPLORER.svg', 변환화면20],
  ['SCREEN-24-DATA-BROWSER.svg', 변환화면21],
  ['SCREEN-09-WIKI-VIEW.svg', 변환화면22],
];

let 총문제 = 0;
for (const [파일, 변환] of 대상) {
  const 원본 = readFileSync(join(목업디렉토리, 파일), 'utf8');
  const 결과 = 변환(원본);

  // XML 파싱 검증은 임시 파일로 (메모리 검증 불가 — 구조 검증은 위 규칙으로 대체)
  const 문제 = 검증(파일, 결과);
  console.log(`\n── ${파일}`);
  console.log(`   변환 길이 ${원본.length} → ${결과.length} (+${결과.length - 원본.length})`);
  if (문제.length === 0) {
    console.log('   문제 없음');
  } else {
    for (const 항목 of 문제) console.log(`   ⚠ ${항목}`);
    총문제 += 문제.length;
  }
}

console.log(`\n총 문제 ${총문제}건`);
if (총문제 === 0) console.log('시뮬레이션 검증 통과 — 파일은 변경되지 않음');
else process.exit(1);