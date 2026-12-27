/**
 * 내비 버킷 항목의 링크 대상을 버킷 전용 화면(29·30)으로 갱신한다.
 *
 * 배경 — BUILD-BUCKET-SCREENS.js로 화면 29(코드/프로젝트)·30(지식/문서)가
 * 생성됐지만, 기존 내비 화면 21종의 앵커는 아직 SCREEN-01을 가리킨다.
 * ADD-NAV-LINKS.js의 매핑 표는 갱신했으나 그 도구는 "링크가 없는 항목"만
 * 처리하므로, 이미 걸린 앵커의 대상 교체가 별도 필요하다.
 *
 * 사용법: node tools/RETARGET-NAV-BUCKET-LINKS.js [--dry]
 *   재실행 안전 — 새 대상이 이미 있으면 0건으로 보고된다.
 */

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const 현재경로 = fileURLToPath(import.meta.url);
const 목업디렉토리 = join(dirname(현재경로), '..', 'docs', 'MOCKUPS');

const 시만 = process.argv.includes('--dry');

// 라벨별 대상 교체 — ADD-NAV-LINKS.js의 매핑과 동일해야 한다.
// 내비 앵커는 형식이 고정돼 있다:
//   <a href="대상" target="_blank"><rect .../><text x="26" y="..." ...>라벨</text></a>
// 앵커 안 마지막 텍스트의 라벨이 매칭될 때만 대상(href)을 교체한다 —
// 본문 버튼 등 다른 화면 링크와 혼동하지 않게 앵커 블록 단위로만 동작한다.
const 대상교체 = [
  { 라벨: '코드 / 프로젝트', 구: 'SCREEN-01-WORKSPACE-OVERVIEW.html', 신: 'SCREEN-02-CODE-BUCKET.html' },
  { 라벨: '지식 / 문서', 구: 'SCREEN-01-WORKSPACE-OVERVIEW.html', 신: 'SCREEN-03-KNOWLEDGE-BUCKET.html' },
];

const 앵커블록패턴 = /<a href="([^"]+)" target="_blank">((?:<rect[^>]*\/>)?(?:<text[^>]*>[^<]*<\/text>)+)<\/a>/g;

let 총교체 = 0;
let 파일수 = 0;

const 파일목록 = readdirSync(목업디렉토리)
  .filter((이름) => /^SCREEN-\d\d-[A-Z-]+\.svg$/.test(이름))
  .sort();

for (const 파일이름 of 파일목록) {
  const 파일경로 = join(목업디렉토리, 파일이름);
  const 원본 = readFileSync(파일경로, 'utf8');
  let 이번교체 = 0;

  const 갱신본 = 원본.replace(앵커블록패턴, (전체, 대상, 내부) => {
    // 앵커 내부의 라벨 텍스트 추출 (마지막 텍스트 요소)
    const 라벨매치들 = [...내부.matchAll(/<text[^>]*>([^<]+)<\/text>/g)];
    if (라벨매치들.length === 0) return 전체;
    const 라벨 = 라벨매치들[라벨매치들.length - 1][1];

    for (const { 라벨: 표라벨, 구, 신 } of 대상교체) {
      if (라벨 === 표라벨 && 대상 === 구) {
        이번교체 += 1;
        return 전체.replace(`"${구}"`, `"${신}"`);
      }
    }
    return 전체;
  });

  if (이번교체 > 0) {
    파일수 += 1;
    총교체 += 이번교체;
    if (시만) {
      console.log(`  시만    ${파일이름}  교체 ${이번교체}건`);
    } else {
      writeFileSync(파일경로, 갱신본, 'utf8');
      console.log(`  완료    ${파일이름}  교체 ${이번교체}건`);
    }
  }
}

console.log(`합계: 파일 ${파일수}개 · 대상 교체 ${총교체}건` + (시만 ? ' (시만 — 쓰기 생략)' : ''));