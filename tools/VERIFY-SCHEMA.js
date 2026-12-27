/**
 * 스키마 검증 — DB 스키마 문서의 명시 CONSTRAINT이 실제 DB에 존재하는지 대조한다.
 *
 * 사용법: node tools/VERIFY-SCHEMA.js
 * 전제: PostgreSQL 18.7이 127.0.0.1:5433에서 기동, knowledge_studio DB에 마이그레이션 적용됨
 * 기대: "일치: 54/54"
 *
 * 배경: 착수 2단계(데이터 계층)의 완료 기준 — "제약 대조 전수 일치"
 * 자동 생성 제약(NOT NULL·PK·FK)은 PostgreSQL 내부 명명이라 대조 대상에서 제외한다.
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PG_BIN = '/opt/homebrew/opt/postgresql@18/bin';
const PSQL = `${PG_BIN}/psql`;

function psql(query, database = 'knowledge_studio') {
  return execSync(
    `${PSQL} -p 5433 -h 127.0.0.1 -U yaio -d ${database} -tAc "${query.replace(/"/g, '\\"')}"`,
    { env: { ...process.env, PATH: `${PG_BIN}:/usr/bin:/bin` }, encoding: 'utf8' }
  ).trim();
}

// 1. 문서에서 명시 CONSTRAINT 추출
const doc = readFileSync('docs/KNOWLEDGE-STUDIO-DB-SCHEMA.md', 'utf8');
const docConstraints = [...new Set([...doc.matchAll(/CONSTRAINT (\w+)/g)].map((m) => m[1]))];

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
