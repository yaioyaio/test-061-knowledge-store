/**
 * 문서와 목업 화면 사이를 오가는 링크를 마크다운 원본에 넣는다.
 *
 * 배경 — 변환된 HTML의 링크가 전부 목차 앵커뿐이어서 문서에서 목업으로,
 * 목업에서 문서로 갈 수 없었다. 마크다운에 링크 문법이 한 건도 없었기 때문이다.
 *
 * 처리하는 링크 4종:
 *   1. 문서 → 목업 화면    `MOCKUPS/SCREEN-NN-*.svg` 백틱 경로를 링크로
 *   2. 문서 → 목업 화면    내비 모델 문서의 `SCREEN-NN` 축약 표기를 링크로
 *   3. 문서 간 상호 링크   상위/하위 문서 참조를 링크로
 *   4. 목업 → 문서         은 아래 ADD-MOCKUP-LINKS.js 가 처리 (HTML 직접 편집)
 *
 * 사용법: node tools/LINK-DOCS.js [--dry]
 *   이미 링크로 감싼 참조는 건너뛴다 (재실행 안전).
 */

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const 현재경로 = fileURLToPath(import.meta.url);
const 루트 = join(dirname(현재경로), '..');
const DOCS = join(루트, 'docs');

/** 화면 번호 → 파일명. 목업 디렉토리에서 실존하는 파일로만 구성한다. */
function 화면파일맵() {
  const 맵 = {};
  for (const 이름 of readdirSync(join(DOCS, 'MOCKUPS'))) {
    const 매치 = 이름.match(/^SCREEN-(\d\d)-([A-Z-]+)\.svg$/);
    if (매치) 맵[매치[1]] = 이름;
  }
  return 맵;
}

const 시만 = process.argv.includes('--dry');
const 화면맵 = 화면파일맵();
let 총변경 = 0;

/** 변경 카운트를 누적하며 파일에 쓴다. */
function 저장(상대경로, 원본, 작업결과) {
  if (작업결과.변경 === 0) {
    console.log(`  그대로  ${상대경로}  (링크 대상 없음)`);
    return;
  }
  if (!시만) writeFileSync(join(루트, 상대경로), 작업결과.텍스트, 'utf8');
  console.log(`  ${시만 ? '시만  ' : '완료  '}  ${상대경로}  (링크 ${작업결과.변경}건)`);
  총변경 += 작업결과.변경;
}

// ── 1. 문서 → 목업: 전체 경로 백틱 참조 ──────────────────────────────────
// 형태: `MOCKUPS/SCREEN-29-MOBILE-APP.svg`
// 백틱 안 텍스트는 그대로 두고 그 주변만 링크로 감싼다 — 코드 표기를 유지하기 위함이다.
function 전체경로링크(텍스트, 기준디렉토리) {
  let 변경 = 0;
  const 결과 = 텍스트.replace(/`MOCKUPS\/(SCREEN-\d\d-[A-Z-]+\.svg)`/g, (매치, 파일명) => {
    // 기준 문서 위치에서 목업까지의 상대 경로를 다시 계산한다.
    // 문서가 docs/ 에 있으면 MOCKUPS/, docs/MOCKUPS/ 에 있으면 그대로.
    const 화면번호 = 파일명.slice(7, 9);
    if (!화면맵[화면번호]) return 매치;          // 실존하지 않는 화면은 건드리지 않음
    const 목적지 = 기준디렉토리 === 'MOCKUPS'
      ? 파일명
      : `MOCKUPS/${파일명}`;
    변경++;
    return `[${매치}](${목적지})`;
  });
  return { 텍스트: 결과, 변경 };
}

// ── 2. 문서 → 목업: 축약 표기 (내비 모델 문서) ───────────────────────────
// 형태: SCREEN-01 (표 셀 안에서 파일명 없이 번호만 쓰는 경우)
// 이미 링크나 전체 경로 안에 있는 표기는 건너뛴다.
//
// 한국어 조사가 바로 뒤에 붙는 경우를 주의한다. "SCREEN-01을 가리키는"처럼
// 링크 끝이 조사와 붙으면 렌더링 결과에서 단어 경계가 깨져
// 무손실 검증이 "01을" 누락으로 오인한다. 조사 앞에서는 링크를 만들지 않는다.
const 한국어조사 = '(을|를|은|는|이|가|에|에서|으로|로|와|과|도|만|의|께|부터|까지)';

function 축약경로링크(텍스트) {
  let 변경 = 0;
  // 링크나 백틱 경로 안에 이미 포함된 SCREEN-NN 은 제외하기 위해
  // 백틱·링크 구간을 임시 표시로 가린다.
  const 보호구간 = [];
  let 작업 = 텍스트.replace(/`[^`]*`/g, (매치) => {
    보호구간.push(매치);
    return `\u0000${보호구간.length - 1}\u0000`;
  });
  // 조사나 마크다운 문법 문자가 뒤에 오면 링크화하지 않는다.
  작업 = 작업.replace(
    new RegExp(`\\bSCREEN-(\\d\\d)\\b(?!\\])${한국어조사}(?=\\s|$|[.,;)\\]])`, 'g'),
    (매치) => { 보호구간.push(매치); return `\u0000${보호구간.length - 1}\u0000`; }
  );
  작업 = 작업.replace(/\bSCREEN-(\d\d)\b(?!\])/g, (매치, 번호) => {
    const 파일명 = 화면맵[번호];
    if (!파일명) return 매치;
    변경++;
    return `[${매치}](${파일명})`;
  });
  작업 = 작업.replace(/\u0000(\d+)\u0000/g, (매치, 인덱스) => 보호구간[Number(인덱스)]);
  return { 텍스트: 작업, 변경 };
}

// ── 3. 문서 간 상호 링크 ─────────────────────────────────────────────────
// 헤더의 "상위 문서"/"하위 문서" 줄과 본문 참조를 링크로 만든다.
const 문서파일 = {
  '요구사항': 'KNOWLEDGE-STUDIO-REQUIREMENTS.md',
  'API 명세': 'KNOWLEDGE-STUDIO-API-SPEC.md',
  'DB 스키마': 'KNOWLEDGE-STUDIO-DB-SCHEMA.md',
};

function 문서상호링크(텍스트, 현재문서) {
  let 변경 = 0;
  let 작업 = 텍스트;
  for (const [라벨, 파일명] of Object.entries(문서파일)) {
    if (파일명 === 현재문서) continue;
    // 헤더 줄의 백틱 파일명: `KNOWLEDGE-STUDIO-API-SPEC.md` v0.3
    const 패턴 = new RegExp('`' + 파일명.replace(/\./g, '\\.') + '`', 'g');
    작업 = 작업.replace(패턴, (매치) => {
      변경++;
      return `[${매치}](${파일명.replace(/\.md$/, '.html')})`;
    });
  }
  return { 텍스트: 작업, 변경 };
}

// ── 실행 ─────────────────────────────────────────────────────────────────
function 처리문서(상대경로, 기준디렉토리, 축약적용) {
  const 경로 = join(루트, 상대경로);
  if (!existsSync(경로)) {
    console.log(`  없음    ${상대경로}`);
    return;
  }
  const 원본 = readFileSync(경로, 'utf8');
  let 작업 = 원본;

  // 이미 링크로 감싼 백틱은 건너뛴다: [`MOCKUPS/...`](...)
  작업 = 작업.replace(/\[(`MOCKUPS\/[^`]+`)\]\([^)]*\)/g, '\u0001$1\u0001');

  const 전체 = 전체경로링크(작업, 기준디렉토리);
  작업 = 전체.텍스트;
  let 변경 = 전체.변경;

  if (축약적용) {
    const 축약 = 축약경로링크(작업);
    작업 = 축약.텍스트;
    변경 += 축약.변경;
  }

  const 상호 = 문서상호링크(작업, basename(상대경로));
  작업 = 상호.텍스트;
  변경 += 상호.변경;

  // 임시 표시 복원
  작업 = 작업.replace(/\u0001(`MOCKUPS\/[^`]+`)\u0001/g, '$1');

  저장(상대경로, 원본, { 텍스트: 작업, 변경 });
}

처리문서('docs/KNOWLEDGE-STUDIO-REQUIREMENTS.md', 'docs', false);
처리문서('docs/KNOWLEDGE-STUDIO-API-SPEC.md', 'docs', false);
처리문서('docs/KNOWLEDGE-STUDIO-DB-SCHEMA.md', 'docs', false);
처리문서('docs/MOCKUPS/NAV-MODEL.md', 'MOCKUPS', true);

console.log(`\n총 링크 ${총변경}건${시만 ? '  (시만 실행 — 파일 변경 없음)' : ''}`);