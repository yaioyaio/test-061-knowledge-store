/**
 * 내비 항목 링크를 행 전체 클릭으로 확장한다.
 *
 * 배경 — ADD-NAV-LINKS.js가 라벨 텍스트에만 앵커를 걸었더니 브라우저에서
 * 글자 자체를 찍어야만 클릭이 됐다. 실제 메뉴처럼 항목 행 전체(내비 폭
 * 12~208)가 클릭 가능해야 한다. 사용자 보고: "좌측 메뉴가 안 된다".
 *
 * 방식 — 각 내비 앵커 안에 라벨 <text> 앞에 투명 히트 rect를 추가한다:
 *   행 중심 = 라벨 baseline(y) − 4 (13px 글자의 시각 중심 보정)
 *   히트 영역: x=12, 폭=196, 높이=28 — 활성 배경 rect(12, y-19, 196, 28)와 같은 규격
 *   채움: transparent (fill="transparent"는 포인터 이벤트 대상이 되므로
 *   별도 지정 없이도 클릭 잡지만, 시각 변화를 없애기 위해 투명 유지)
 *
 * 주의 — 카운트(x=200 우측정렬)와 배지(x=176~204)는 히트 영역 폭 196(12~208) 안에
 * 들어온다. 둘 다 장식 요소라 클릭을 가로채도 무해하고, 오히려 카운트·배지 위
 * 클릭도 행 이동으로 이어지는 것이 자연스럽다. 히트 rect는 앵커 안 첫 요소라
 * 형제 텍스트(카운트) 위에 그려지지만 투명이라 렌더 변화는 없다.
 *
 * 사용법: node tools/EXPAND-NAV-HITAREA.js [--dry]
 *   재실행 안전 — 앵커 안 이미 히트 rect가 있으면 건너뛴다.
 */

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const 현재경로 = fileURLToPath(import.meta.url);
const 목업디렉토리 = join(dirname(현재경로), '..', 'docs', 'MOCKUPS');

const 시만 = process.argv.includes('--dry');

// 내비 앵커 안의 라벨 텍스트 — 히트 rect를 삽입할 지점
const 앵커패턴 = /<a href="(SCREEN-[^"]+)" target="_blank">(<text x="26" y="(\d+)" fill="#374151" font-size="13">([^<]+)<\/text>)<\/a>/g;

let 총확장 = 0;
let 파일수 = 0;

const 파일목록 = readdirSync(목업디렉토리)
  .filter((이름) => /^SCREEN-\d\d-[A-Z-]+\.svg$/.test(이름))
  .sort();

for (const 파일이름 of 파일목록) {
  const 파일경로 = join(목업디렉토리, 파일이름);
  const 원본 = readFileSync(파일경로, 'utf8');

  let 이번추가 = 0;
  const 갱신본 = 원본.replace(앵커패턴, (전체, 대상, 텍스트요부, y값, 라벨) => {
    if (전체.includes('<rect x="12"')) return 전체; // 이미 히트 영역 있음
    const 기준y = Number(y값);
    // 활성 배경 rect 규격과 동일한 행 영역: 라벨 기준선 기준 위 19 아래 9
    const 히트y = 기준y - 19;
    이번추가 += 1;
    return `<a href="${대상}" target="_blank"><rect x="12" y="${히트y}" width="196" height="28" fill="transparent"/>${텍스트요부}</a>`;
  });

  총확장 += 이번추가;
  if (이번추가 > 0) {
    파일수 += 1;
    if (시만) {
      console.log(`  시만    ${파일이름}  히트 영역 ${이번추가}개 (쓰기 생략)`);
    } else {
      writeFileSync(파일경로, 갱신본, 'utf8');
      console.log(`  완료    ${파일이름}  히트 영역 ${이번추가}개`);
    }
  }
}

console.log(
  `합계: 파일 ${파일수}개 · 히트 영역 ${총확장}개` + (시만 ? ' (시만 — 쓰기 생략)' : ''),
);