#!/usr/bin/env node
// CHECK-SCHEMA-DOC.js — DB 스키마 문서 §4 DDL ↔ 마이그레이션 파일 정적 대조 (지시 85 D-71)
// DB에 접속하지 않는다 — 파일만 읽는다. 외부 의존성 없이 node 내장만 쓴다.
//
// 대조 대상:
//   - 테이블 목록
//   - 테이블별 열 (이름, 타입, NOT NULL 여부, DEFAULT 유무와 값)
//   - CREATE TYPE (열거형 값 목록)
//   - CREATE INDEX (이름, 대상 테이블, 열)
//   - 이름 붙은 CONSTRAINT (이름, 종류)
//
// 마이그레이션은 db/migrations/*.up.sql 를 파일명 순으로 합치고
// ALTER TABLE … ADD/DROP COLUMN 을 적용한 최종 모습으로 비교한다.
// 공백·대소문자·줄바꿈 차이는 무시한다.
//
// 차이는 '종류: 테이블.열 — 문서 값 / 마이그레이션 값' 한 줄씩 출력하고
// 1건이라도 있으면 종료 코드 1. 파싱하지 못한 문장이 있으면 그 문장 첫 줄을
// 출력하고 종료 코드 1 (조용히 건너뛰지 않는다).

import { readFileSync, readdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = join(__dirname, "..");

const errors = [];   // 비교 차이
const failures = []; // 파싱 실패

// ── 1. 입력 수집 ──────────────────────────────────────────────────────────

// 문서: ## 4. DDL 절의 ```sql 블록
const docPath = join(repoRoot, "docs", "KNOWLEDGE-STUDIO-DB-SCHEMA.md");
let docSql = "";
try {
  const doc = readFileSync(docPath, "utf-8");
  const start = doc.indexOf("## 4. DDL");
  if (start === -1) {
    console.error("❌ 문서에서 '## 4. DDL' 절을 찾지 못함");
    process.exit(1);
  }
  const rest = doc.slice(start);
  const end = rest.indexOf("\n## ", 4);
  const section = end === -1 ? rest : rest.slice(0, end);
  const m = /```sql\n([\s\S]*?)```/.exec(section);
  if (!m) {
    console.error("❌ 문서 §4 에서 ```sql 블록을 찾지 못함");
    process.exit(1);
  }
  docSql = m[1];
} catch (e) {
  console.error(`❌ 문서 읽기 실패 — ${e.message}`);
  process.exit(1);
}

// 마이그레이션: *.up.sql 파일명 순
const migDir = join(repoRoot, "db", "migrations");
let migSql = "";
try {
  const files = readdirSync(migDir)
    .filter((f) => f.endsWith(".up.sql"))
    .sort();
  if (files.length === 0) {
    console.error("❌ db/migrations 에 *.up.sql 이 없음");
    process.exit(1);
  }
  migSql = files.map((f) => readFileSync(join(migDir, f), "utf-8")).join("\n");
} catch (e) {
  console.error(`❌ 마이그레이션 읽기 실패 — ${e.message}`);
  process.exit(1);
}

// ── 2. 문장 분해 (주석 제거, 문자열·달러 인용 보존) ────────────────────────

function splitStatements(sql) {
  const stmts = [];
  let cur = "";
  let raw = "";
  let i = 0;
  const n = sql.length;
  const push = () => {
    if (cur.trim()) stmts.push({ text: cur.replace(/\s+/g, " ").trim(), firstLine: raw.split("\n")[0].trim() });
    cur = "";
    raw = "";
  };
  while (i < n) {
    const c = sql[i];
    // 줄 주석
    if (c === "-" && sql[i + 1] === "-") {
      while (i < n && sql[i] !== "\n") i++;
      continue;
    }
    // 블록 주석
    if (c === "/" && sql[i + 1] === "*") {
      i += 2;
      while (i < n && !(sql[i] === "*" && sql[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    // 달러 인용 ($$ ... $$, $tag$ ... $tag$)
    if (c === "$") {
      const m = /^\$[A-Za-z_0-9]*\$/.exec(sql.slice(i));
      if (m) {
        const tag = m[0];
        const end = sql.indexOf(tag, i + tag.length);
        const body = end === -1 ? sql.slice(i) : sql.slice(i, end + tag.length);
        cur += body;
        raw += body;
        i += body.length;
        continue;
      }
    }
    // 문자열 ('' 이스케이프)
    if (c === "'") {
      let j = i + 1;
      let s = "'";
      while (j < n) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") { s += "''"; j += 2; continue; }
          s += "'"; j += 1; break;
        }
        s += sql[j]; j += 1;
      }
      cur += s;
      raw += s;
      i = j;
      continue;
    }
    if (c === ";") { push(); i += 1; continue; }
    cur += c;
    raw += c;
    i += 1;
  }
  push();
  return stmts;
}

// 최상위 쉼표로Split (괄호 깊이·문자열 안 쉼표 무시)
function splitTopLevel(s) {
  const parts = [];
  let depth = 0;
  let cur = "";
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      cur += c;
      if (c === "'") {
        if (s[i + 1] === "'") { cur += s[++i]; }
        else inStr = false;
      }
      continue;
    }
    if (c === "'") { inStr = true; cur += c; continue; }
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) { parts.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

// openIdx 의 '(' 에 대응하는 ')' 인덱스
function matchParen(s, openIdx) {
  let depth = 0;
  let inStr = false;
  for (let i = openIdx; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === "'") {
        if (s[i + 1] === "'") i++;
        else inStr = false;
      }
      continue;
    }
    if (c === "'") { inStr = true; continue; }
    if (c === "(") depth++;
    if (c === ")" && --depth === 0) return i;
  }
  return -1;
}

// ── 3. 스키마 상태 파싱 ───────────────────────────────────────────────────

function emptyState() {
  return { tables: new Map(), types: new Map(), indexes: new Map() };
}

// 열 정의 파싱: "id VARCHAR(40) PRIMARY KEY" 등
function parseColumnDef(def) {
  const norm = def.replace(/\s+/g, " ").trim();
  const nameMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s+/.exec(norm);
  if (!nameMatch) return null;
  const name = nameMatch[1];
  let rest = norm.slice(nameMatch[0].length);

  // 타입: 식별자 (+ (..) 매개변수)? (+ [] 배열)?
  const typeMatch = /^([A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)\s*(?:\[\])?|[A-Za-z_][A-Za-z0-9_]*\s*\[\]|[A-Za-z_][A-Za-z0-9_]*)\s*/.exec(rest);
  if (!typeMatch) return null;
  const type = typeMatch[1].replace(/\s*\(\s*/, "(").replace(/\s*\)/, ")").replace(/\s+/g, " ").trim();
  rest = rest.slice(typeMatch[0].length);

  const notNull = /\bNOT\s+NULL\b/i.test(rest);

  let hasDefault = false;
  let defaultValue = "";
  const dm = /\bDEFAULT\s+/.exec(rest);
  if (dm) {
    hasDefault = true;
    const after = rest.slice(dm.index + dm[0].length);
    const vm = /^('(?:[^']|'')*'(?:\s*::\s*[A-Za-z_][A-Za-z0-9_]*)?|\S+)/.exec(after);
    if (vm) defaultValue = vm[1].replace(/\s*::\s*/, "::").trim();
  }

  return { name, type, notNull, hasDefault, defaultValue };
}

function parseCreateTable(text) {
  const m = /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(([\s\S]*)\)$/i.exec(text);
  if (!m) return null;
  const name = m[1];
  const table = { columns: new Map(), constraints: new Map() };
  for (const part of splitTopLevel(m[2])) {
    if (!part) continue;
    const cm = /^CONSTRAINT\s+([A-Za-z_][A-Za-z0-9_]*)\s+(CHECK|UNIQUE|PRIMARY\s+KEY|FOREIGN\s+KEY|EXCLUDE)/i.exec(part);
    if (cm) {
      table.constraints.set(cm[1], cm[2].replace(/\s+/g, " ").toUpperCase());
      continue;
    }
    if (/^(PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY|EXCLUDE)\b/i.test(part)) continue; // 이름 없는 표제약 — 범위 밖
    const col = parseColumnDef(part);
    if (!col) return null;
    table.columns.set(col.name, col);
  }
  return { name, table };
}

function parseCreateType(text) {
  const m = /^CREATE\s+TYPE\s+([A-Za-z_][A-Za-z0-9_]*)\s+AS\s+ENUM\s*\(([\s\S]*)\)$/i.exec(text);
  if (!m) return null;
  const values = [...m[2].matchAll(/'((?:[^']|'')*)'/g)].map((v) => v[1]);
  return { name: m[1], values };
}

function parseCreateIndex(text) {
  const m = /^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_]*)\s+ON\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/i.exec(text);
  if (!m) return null;
  const openIdx = text.indexOf("(", m.index + m[0].length - 1);
  const closeIdx = matchParen(text, openIdx);
  if (closeIdx === -1) return null;
  const cols = text.slice(openIdx + 1, closeIdx).replace(/\s+/g, " ").trim();
  return {
    name: m[2],
    unique: Boolean(m[1]),
    table: m[3],
    cols,
  };
}

function parseStatements(sql, state) {
  for (const stmt of splitStatements(sql)) {
    const t = stmt.text;
    if (/^(BEGIN|COMMIT)$/i.test(t)) continue;
    if (/^CREATE\s+(OR\s+REPLACE\s+)?FUNCTION\b/i.test(t)) continue;
    if (/^CREATE\s+TRIGGER\b/i.test(t)) continue;
    if (/^INSERT\s+INTO\b/i.test(t)) continue;

    const type = parseCreateType(t);
    if (type) {
      if (state.types.has(type.name)) failures.push(`중복 CREATE TYPE: ${type.name}`);
      state.types.set(type.name, type.values);
      continue;
    }

    const table = parseCreateTable(t);
    if (table) {
      if (state.tables.has(table.name)) failures.push(`중복 CREATE TABLE: ${table.name}`);
      state.tables.set(table.name, table.table);
      continue;
    }

    const index = parseCreateIndex(t);
    if (index) {
      if (state.indexes.has(index.name)) failures.push(`중복 CREATE INDEX: ${index.name}`);
      state.indexes.set(index.name, index);
      continue;
    }

    const alter = /^ALTER\s+TABLE\s+([A-Za-z_][A-Za-z0-9_]*)\s+(.*)$/i.exec(t);
    if (alter) {
      const tableName = alter[1];
      const body = alter[2];
      const tbl = state.tables.get(tableName);
      if (!tbl) {
        failures.push(`파싱 실패: ${stmt.firstLine} (없는 테이블 ${tableName})`);
        continue;
      }
      const add = /^ADD\s+(?:COLUMN\s+)?(.*)$/i.exec(body);
      if (add) {
        const col = parseColumnDef(add[1]);
        if (!col) {
          failures.push(`파싱 실패: ${stmt.firstLine}`);
        } else {
          tbl.columns.set(col.name, col);
        }
        continue;
      }
      const drop = /^DROP\s+(?:COLUMN\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*$/i.exec(body);
      if (drop) {
        tbl.columns.delete(drop[1]);
        continue;
      }
      failures.push(`파싱 실패: ${stmt.firstLine} (지원하지 않는 ALTER TABLE)`);
      continue;
    }

    failures.push(`파싱 실패: ${stmt.firstLine}`);
  }
}

const docState = emptyState();
const migState = emptyState();
parseStatements(docSql, docState);
parseStatements(migSql, migState);

// ── 4. 비교 ───────────────────────────────────────────────────────────────

function colDesc(c) {
  let s = c.type;
  if (c.notNull) s += " NOT NULL";
  if (c.hasDefault) s += ` DEFAULT ${c.defaultValue}`;
  return s;
}

const norm = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();

// 테이블 목록
const docTables = new Set(docState.tables.keys());
const migTables = new Set(migState.tables.keys());
for (const t of docTables) if (!migTables.has(t)) errors.push(`테이블: ${t} — 문서에 있음 / 마이그레이션에 없음`);
for (const t of migTables) if (!docTables.has(t)) errors.push(`테이블: ${t} — 문서에 없음 / 마이그레이션에 있음`);

// 테이블별 열·제약
let colCount = 0;
let constraintCount = 0;
for (const t of [...docTables].sort()) {
  if (!migTables.has(t)) continue;
  const dt = docState.tables.get(t);
  const mt = migState.tables.get(t);

  const dCols = new Set(dt.columns.keys());
  const mCols = new Set(mt.columns.keys());
  for (const c of dCols) if (!mCols.has(c)) errors.push(`열: ${t}.${c} — ${colDesc(dt.columns.get(c))} / 마이그레이션에 없음`);
  for (const c of mCols) if (!dCols.has(c)) errors.push(`열: ${t}.${c} — 문서에 없음 / ${colDesc(mt.columns.get(c))}`);
  for (const c of [...dCols].sort()) {
    if (!mCols.has(c)) continue;
    colCount++;
    const dc = dt.columns.get(c);
    const mc = mt.columns.get(c);
    if (norm(dc.type) !== norm(mc.type)) errors.push(`열 타입: ${t}.${c} — ${dc.type} / ${mc.type}`);
    if (dc.notNull !== mc.notNull) errors.push(`NOT NULL: ${t}.${c} — ${dc.notNull} / ${mc.notNull}`);
    if (dc.hasDefault !== mc.hasDefault) errors.push(`DEFAULT 유무: ${t}.${c} — ${dc.hasDefault} / ${mc.hasDefault}`);
    if (dc.hasDefault && norm(dc.defaultValue) !== norm(mc.defaultValue)) {
      errors.push(`DEFAULT 값: ${t}.${c} — ${dc.defaultValue} / ${mc.defaultValue}`);
    }
  }

  const dCon = new Set(dt.constraints.keys());
  const mCon = new Set(mt.constraints.keys());
  for (const c of dCon) if (!mCon.has(c)) errors.push(`CONSTRAINT: ${t}.${c} — ${dt.constraints.get(c)} / 마이그레이션에 없음`);
  for (const c of mCon) if (!dCon.has(c)) errors.push(`CONSTRAINT: ${t}.${c} — 문서에 없음 / ${mt.constraints.get(c)}`);
  for (const c of [...dCon].sort()) {
    if (!mCon.has(c)) continue;
    constraintCount++;
    if (norm(dt.constraints.get(c)) !== norm(mt.constraints.get(c))) {
      errors.push(`CONSTRAINT 종류: ${t}.${c} — ${dt.constraints.get(c)} / ${mt.constraints.get(c)}`);
    }
  }
}

// 열거형
let typeValueCount = 0;
const dTypes = new Set(docState.types.keys());
const mTypes = new Set(migState.types.keys());
for (const t of dTypes) if (!mTypes.has(t)) errors.push(`열거형: ${t} — 문서에 있음 / 마이그레이션에 없음`);
for (const t of mTypes) if (!dTypes.has(t)) errors.push(`열거형: ${t} — 문서에 없음 / 마이그레이션에 있음`);
for (const t of [...dTypes].sort()) {
  if (!mTypes.has(t)) continue;
  const dv = docState.types.get(t).map((v) => v.toLowerCase());
  const mv = migState.types.get(t).map((v) => v.toLowerCase());
  typeValueCount += dv.length;
  if (dv.join(",") !== mv.join(",")) {
    errors.push(`열거형 값: ${t} — ${docState.types.get(t).join(",")} / ${migState.types.get(t).join(",")}`);
  }
}

// 인덱스
const dIdx = new Set(docState.indexes.keys());
const mIdx = new Set(migState.indexes.keys());
for (const i of dIdx) if (!mIdx.has(i)) errors.push(`인덱스: ${i} — 문서에 있음 / 마이그레이션에 없음`);
for (const i of mIdx) if (!dIdx.has(i)) errors.push(`인덱스: ${i} — 문서에 없음 / 마이그레이션에 있음`);
for (const i of [...dIdx].sort()) {
  if (!mIdx.has(i)) continue;
  const di = docState.indexes.get(i);
  const mi = migState.indexes.get(i);
  if (di.unique !== mi.unique || norm(di.table) !== norm(mi.table) || norm(di.cols) !== norm(mi.cols)) {
    const fmt = (x) => `${x.unique ? "UNIQUE " : ""}${x.table} (${x.cols})`;
    errors.push(`인덱스: ${i} — ${fmt(di)} / ${fmt(mi)}`);
  }
}

// ── 5. 결과 출력 ──────────────────────────────────────────────────────────

let totalCols = 0;
let totalConstraints = 0;
for (const t of docState.tables.values()) {
  totalCols += t.columns.size;
  totalConstraints += t.constraints.size;
}

if (failures.length > 0) {
  console.error(`❌ 파싱 실패 ${failures.length}건 (조용히 건너뛰지 않음):`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}

if (errors.length > 0) {
  console.error(`❌ 스키마 문서 ↔ 마이그레이션 차이 ${errors.length}건:`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}

console.log(
  `✅ 스키마 대조 통과 — 테이블 ${docState.tables.size}개, 열 ${totalCols}개(비교 ${colCount}), ` +
  `열거형 ${docState.types.size}개(값 ${typeValueCount}개), 인덱스 ${docState.indexes.size}개, ` +
  `이름 붙은 CONSTRAINT ${totalConstraints}개(비교 ${constraintCount})`
);
process.exit(0);
