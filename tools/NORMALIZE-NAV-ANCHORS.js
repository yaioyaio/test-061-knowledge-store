/**
 * 내비 앵커를 1중첩 형태로 정규화한다 (복구 도구).
 *
 * 배경 — 내비 링크 부여 파이프라인(ADD-NAV-LINKS → EXPAND-NAV-HITAREA)이
 * 여러 단계로 나뉘어 재실행되는 과정에서 일부 화면의 내비 앵커가
 * 2~3중으로 중첩됐다. 중첩 앵커는 브라우저에서 클릭이 동작해도 구조가
 * 결함이므로, 표준 1중첩 형태로 압축한다.
 *
 * 표준 형식 (이 도구의 목표):
 *   <a href="대상" target="_blank"><rect x="12" ... fill="transparent"/><text x="26" ...>라벨</text></a>
 *
 * 방식 — 중첩된 앵커 블록을 재귀적으로 펼쳐 안쪽 텍스트만 남기고,
 * 표준 1중첩으로 다시 조립한다. 이미 표준 형식이면 손대지 않는다.
 *
 * 사용법: node tools/NORMALIZE-NAV-ANCHORS.js [--dry]
 *   재실행 안전 — 표준 형식은 0건으로 보고된다.
 */

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const 현재경로 = fileURLToPath(import.meta.url);
const 목업디렉토리 = join(dirname(현재경로), '..', 'docs', 'MOCKUPS');

const 시만 = process.argv.includes('--dry');

// 중첩을 포함하는 모든 앵커 블록 (최종 </a>까지 — 중첩이면 여러 개 포함)
// 앵커 블록 내부의 모든 중첩을 걷어내고 텍스트 1개를 남긴다.
function 표준화(내비줄) {
  // 이 줄의 모든 앵커를 제거하고 남은 텍스트 요소만 추출 — 내비 항목 행은
  // 정확히 텍스트 1개(+형제 카운트 텍스트)로 구성되므로, 앵커 안 텍스트를
  // 모두 수집해 각 텍스트를 표준 앵커로 조립한다.
  // 단, 카운트 텍스트(x=200)는 앵커 밖 형제로 유지해야 한다.
  return 내비줄.replace(
    /(<a href="(SCREEN-[^"]+)" target="_blank">)+((?:<rect[^>]*\/>)*)((?:<text[^>]*>[^<]*<\/text>)+)((?:<\/a>)+)/g,
    (전체, 열기, 대상, 히트들, 텍스트들, 닫기) => {
      // 텍스트 중 내비 라벨(x=26)과 카운트(x=200)를 구분
      const 라벨텍스트 = [...텍스트들.matchAll(/<text x="26"[^>]*>[^<]*<\/text>/g)].map((매치) => 매치[0]);
      const 기타텍스트 = [...텍스트들.matchAll(/<text (?!x="26")[^>]*>[^<]*<\/text>/g)].map((매치) => 매치[0]);
      if (라벨텍스트.length !== 1) {
        // 내비 라벨이 1개가 아니면 이 줄은 내비 행이 아니다 — 원본 유지
        return 전체;
      }
      // 히트 영역은 첫 번째 것만 유지 (중복 제거)
      const 히트목록 = [...히트들.matchAll(/<rect[^>]*\/>/g)].map((매치) => 매치[0]);
      const 첫히트 = 히트목록.length > 0 ? 히트목록[0] : '';
      // 표준 조립: 앵커 + 히트 + 라벨 텍스트 (+ 카운트는 앵커 밖)
      return `<a href="${대상}" target="_blank">${첫히트}${라벨텍스트[0]}</a>${기타텍스트.join('')}`;
    },
  );
}

let 총변경파일 = 0;
let 총변경줄 = 0;

const 파일목록 = readdirSync(목업디렉토리)
  .filter((이름) => /^SCREEN-\d\d-[A-Z-]+\.svg$/.test(이름))
  .sort();

for (const 파일이름 of 파일목록) {
  const 파일경로 = join(목업디렉토리, 파일이름);
  const 원본 = readFileSync(파일경로, 'utf8');

  // 중첩 또는 중복 히트가 있는 줄만 대상
  const 줄목록 = 원본.split('\n');
  let 이번변경 = 0;
  const 갱신줄목록 = 줄목록.map((줄) => {
    if (!줄.includes('</a></a>') && !(줄.match(/<rect[^>]*\/>.*<rect[^>]*\/>/) && 줄.includes('<a href="SCREEN-'))) {
      return 줄;
    }
    const 갱신줄 = 표준화(줄);
    if (갱신줄 !== 줄) 이번변경 += 1;
    return 갱신줄;
  });

  if (이번변경 > 0) {
    총변경파일 += 1;
    총변경줄 += 이번변경;
    const 갱신본 = 갱신줄목록.join('\n');
    if (시만) {
      console.log(`  시만    ${파일이름}  정규화 ${이번변경}줄`);
    } else {
      writeFileSync(파일경로, 갱신본, 'utf8');
      console.log(`  완료    ${파일이름}  정규화 ${이번변경}줄`);
    }
  }
}

console.log(`합계: 파일 ${총변경파일}개 · 줄 ${총변경줄}개` + (시만 ? ' (시만 — 쓰기 생략)' : ''));