/**
 * 스키마 검증 — DB 스키마 문서의 명시 CONSTRAINT이 실제 DB에 존재하는지 대조한다.
 *
 * 사용법: node tools/VERIFY-SCHEMA.js
 * 전제: PostgreSQL 18.7이 127.0.0.1:5433에서 기동, knowledge_studio DB에 마이그레이션 적용됨
 * 기대: 문서에 적힌 제약과 DB 제약이 전부 일치 (개수는 문서가 늘 때마다 달라진다)
 *
 * 배경: 착수 2단계(데이터 계층)의 완료 기준 — "제약 대조 전수 일치"
 * 자동 생성 제약(NOT NULL·PK·FK)은 PostgreSQL 내부 명명이라 대조 대상에서 제외한다.
 *
 * 문서 추출은 순수 함수로 떼어 내 시험한다 (지시 134, VERIFY-SCHEMA.test.js).
 * 개수는 이 파일에 적지 않는다 — 문서가 바뀌면 어긋나므로 숫자를 쓰지 않는다.
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PG_BIN = '/opt/homebrew/opt/postgresql@18/bin';
const PSQL = `${PG_BIN}/psql`;

// 문서에서 명시 CONSTRAINT 이름을 뽑는다.
// 이름은 문자나 밑줄로 시작하는 낱말만 받는다 — 숫자로만 이루어진 것은 이름이
// 아니라 문장이 적은 개수다(예: "이름 붙은 CONSTRAINT 54개"). 그 개수를 이름으로
// 받아들이면 실제 DB 에 없는 이름이 되어 "누락"으로 나오고 도구가 멈춘다 (지시 134).
// 같은 이름이 여러 번 나와도 한 번만 남긴다.
export function docConstraintNames(text) {
  return [...new Set([...text.matchAll(/CONSTRAINT ([A-Za-z_]\w*)/g)].map((m) => m[1]))];
}

export function psql(query, database = 'knowledge_studio') {
  return execSync(
    `${PSQL} -p 5433 -h 127.0.0.1 -U yaio -d ${database} -tAc "${query.replace(/"/g, '\\"')}"`,
    { env: { ...process.env, PATH: `${PG_BIN}:/usr/bin:/bin` }, encoding: 'utf8' }
  ).trim();
}

// 아래는 실제 실행이다 — 시험이 이 파일을 가져올 때 부르지 않게 가드로 막는다
// (RELEASE-GATE.js 와 같은 방식). 직접 실행할 때만 돌아간다.
function main() {
  // 1. 문서에서 명시 CONSTRAINT 추출
  const doc = readFileSync('docs/KNOWLEDGE-STUDIO-DB-SCHEMA.md', 'utf8');
  const docConstraints = docConstraintNames(doc);

  // 2. DB에서 제약 추출 (이름 + 타입)
  const dbOutput = psql(
    "SELECT conname || '|' || contype::text FROM pg_constraint WHERE connamespace = 'public'::regnamespace"
  );
  const dbMap = new Map(
    dbOutput.split('\n').filter(Boolean).map((line) => {
      const [name, type] = line.split('|');
      return [name, type];
    })
  );

  // 3. 대조
  const 누락 = docConstraints.filter((c) => !dbMap.has(c));
  const 일치 = docConstraints.length - 누락.length;

  console.log(`문서 명시 CONSTRAINT: ${docConstraints.length}개`);
  console.log(`DB 전체 제약: ${dbMap.size}개 (명시 + 자동 생성)`);
  console.log(`일치: ${일치}/${docConstraints.length}`);

  if (누락.length > 0) {
    console.log(`누락: ${누락.length}개`);
    for (const c of 누락) console.log(`  - ${c}`);
    process.exitCode = 1;
  } else {
    console.log('전수 일치 — 검증 통과');
  }
}

if (process.argv[1] && process.argv[1].endsWith('VERIFY-SCHEMA.js')) {
  main();
}
