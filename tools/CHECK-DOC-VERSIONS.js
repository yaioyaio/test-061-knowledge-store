#!/usr/bin/env node
// CHECK-DOC-VERSIONS.js — AGENTS.md 2절 표와 문서 머리말·변경 이력 버전 대조 (지시 12-A, 지시 16-A 재작업)
// 고정값 없이 세 값(표 버전, 머리말 버전, 변경 이력 최고 버전)이 모두 같아야 통과한다.
// 불일치가 있으면 목록을 출력하고 종료 코드 1을 반환한다.

import { readFileSync, readdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = join(__dirname, "..");

const errors = [];

// ── 1. AGENTS.md 2절 표 파싱: 문서 경로 → 표 버전 ──
const agentsPath = join(repoRoot, "AGENTS.md");
let agentsContent;
try {
  agentsContent = readFileSync(agentsPath, "utf-8");
} catch (e) {
  console.error(`❌ AGENTS.md 읽기 실패 — ${e.message}`);
  process.exit(1);
}

// 2절 표에서 문서 행 파싱: | `경로` | v버전 | 역할 |
// 전체 문서에서 표 행을 직접 찾음
const tableRows = agentsContent.matchAll(/^\| `([^`]+)` \| v([\d.]+) \|/gm);
const tableVersions = new Map();
for (const row of tableRows) {
  tableVersions.set(row[1], row[2]);
}

if (tableVersions.size === 0) {
  console.error("❌ AGENTS.md 2절 표에서 문서 행을 파싱하지 못함");
  process.exit(1);
}

// ── 2. docs/ 디렉토리에서 KNOWLEDGE-STUDIO-*.md 파일 목록 ──
const docsDir = join(repoRoot, "docs");
let docFiles;
try {
  docFiles = readdirSync(docsDir).filter((f) => f.startsWith("KNOWLEDGE-STUDIO-") && f.endsWith(".md"));
} catch (e) {
  console.error(`❌ docs/ 디렉토리 읽기 실패 — ${e.message}`);
  process.exit(1);
}

// 표에 있는데 파일이 없는 경우 확인
for (const docPath of tableVersions.keys()) {
  const fileName = docPath.split("/").pop();
  if (!docFiles.includes(fileName)) {
    errors.push(`표에 있는데 파일 없음: ${docPath}`);
  }
}

// 파일이 있는데 표에 없는 경우 확인
for (const fileName of docFiles) {
  const docPath = `docs/${fileName}`;
  if (!tableVersions.has(docPath)) {
    errors.push(`표에 없는 문서: ${docPath}`);
  }
}

// 변경 이력 행 시작 모양 — 세로줄 + 버전 숫자 + 세로줄 + 날짜 + 세로줄.
const ROW_START = /\|\s*([\d.]+)\s*\|\s*(\d{4}-\d{2}-\d{2})\s*\|/g;

// 버전 두 개를 숫자 비교한다. a > b 면 1, 같으면 0, 작으면 -1.
function compareVersion(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

// 변경 이력 표 본문을 뽑는다 — 표 머리 다음부터 파일 끝까지.
// (이 문서들의 변경 이력은 파일 끝에 있다.)
function changelogBody(content) {
  const m = content.match(/## 부록\. 변경 이력\n\n\| 버전 \| 날짜 \| 내용 \|\n\|---\|---\|---\|\n/);
  if (!m) return null;
  return content.slice(m.index + m[0].length);
}

// ── 3. 각 문서의 버전 확인 (표 버전, 머리말 버전, 변경 이력 최고 버전) ──
for (const [docPath, tableVersion] of tableVersions.entries()) {
  const path = join(repoRoot, docPath);
  let content;
  try {
    content = readFileSync(path, "utf-8");
  } catch (e) {
    errors.push(`${docPath}: 파일 읽기 실패 — ${e.message}`);
    continue;
  }

  // (a) 머리말 버전: 첫 10줄 내 '문서 버전: X.Y'
  const headerLines = content.split("\n").slice(0, 10);
  const versionLine = headerLines.find((l) => l.includes("문서 버전"));
  if (!versionLine) {
    errors.push(`${docPath}: 머리말에 '문서 버전' 줄을 찾을 수 없음`);
    continue;
  }

  const match = versionLine.match(/문서 버전:\s*([\d.]+)/);
  if (!match) {
    errors.push(`${docPath}: 버전 패턴 불일치 — "${versionLine}"`);
    continue;
  }

  const headerVersion = match[1];

  // 표 버전과 대조
  if (headerVersion !== tableVersion) {
    errors.push(
      `${docPath}: 머리말 버전(${headerVersion})이 표 버전(${tableVersion})과 불일치`
    );
  }

  // (b) 변경 이력 표의 최고 버전
  const changelogMatch = content.match(/## 부록\. 변경 이력\n\n\| 버전 \| 날짜 \| 내용 \|\n\|---\|---\|---\|\n([\s\S]*?)\n\n/);
  if (changelogMatch) {
    const changelogText = changelogMatch[1];
    const versions = [...changelogText.matchAll(/\| ([\d.]+) \|/g)].map((m) => m[1]);
    if (versions.length > 0) {
      // 최대 버전 추출 (숫자 비교)
      const maxVersion = versions.reduce((a, b) => {
        const pa = a.split(".").map(Number);
        const pb = b.split(".").map(Number);
        if (pb[0] > pa[0]) return b;
        if (pb[0] === pa[0] && pb[1] > pa[1]) return b;
        return a;
      });
      if (headerVersion !== maxVersion) {
        errors.push(
          `${docPath}: 머리말 버전(${headerVersion})이 변경 이력 최고 버전(${maxVersion})과 불일치`
        );
      }
    }
  }

  // (c) 변경 이력 행 모양 검사 (지시 92 D-78).
  //
  // 위 (b)는 '버전 숫자'만 찾으므로 한 줄에 두 행이 붙어도 그 둘을 다 보고
  // 최고 버전이 우연히 맞아 통과해 버린다 — v0.110에서 실제로 그 구멍으로
  // 깨진 행이 들어갔다(행이 붙어 HTML 변환에서 그 행이 사라졌다).
  // 여기서 행 모양 자체를 검사한다: 붙은 행, 순서 뒤바뀜, 머리말-마지막 행 불일치.
  checkChangelogRows(docPath, content, headerVersion, errors);
}

function checkChangelogRows(docPath, content, headerVersion, errors) {
  const body = changelogBody(content);
  if (body === null) return; // 변경 이력 표가 없는 문서 (예: 요구사항)

  // 행 번호는 문서 전체 기준으로 센다 (보고에 쓸 파일:행).
  const bodyStartLine = content.slice(0, content.indexOf(body)).split("\n").length;
  const lines = body.split("\n");

  const rows = []; // { lineNo, version, date }
  lines.forEach((line, i) => {
    // ① 한 줄 안에 행 시작 모양이 두 번 이상 → 붙은 행.
    ROW_START.lastIndex = 0;
    const hits = [...line.matchAll(ROW_START)];
    if (hits.length >= 2) {
      errors.push(
        `${docPath}:${bodyStartLine + i}: 변경 이력 행이 붙어 있음 — 한 줄에 행 시작 ${hits.length}개 ` +
          `(${hits.map((h) => h[1]).join(", ")})`
      );
    }
    for (const h of hits) {
      rows.push({ lineNo: bodyStartLine + i, version: h[1], date: h[2] });
    }
  });

  if (rows.length === 0) return;

  // ② 버전이 위에서 아래로 엄격히 증가해야 한다.
  //    (이 저장소는 오름차순이다 — 0.1 이 위, 최고 버전이 아래.)
  for (let i = 1; i < rows.length; i++) {
    if (compareVersion(rows[i].version, rows[i - 1].version) <= 0) {
      errors.push(
        `${docPath}:${rows[i].lineNo}: 변경 이력 버전 순서 불일치 — ` +
          `이전 행(${rows[i - 1].version})보다 크지 않음(${rows[i].version})`
      );
    }
  }

  // ③ 머리말 버전이 마지막 행의 버전과 같아야 한다.
  const last = rows[rows.length - 1];
  if (headerVersion !== last.version) {
    errors.push(
      `${docPath}: 머리말 버전(${headerVersion})이 변경 이력 마지막 행 버전(${last.version})과 불일치`
    );
  }
}

// ── 4. 결과 출력 ──
if (errors.length > 0) {
  console.error("❌ 문서 버전 불일치:");
  errors.forEach((e) => console.error(`  - ${e}`));
  process.exit(1);
} else {
  console.log(`✅ 문서 버전 정합 확인 — ${tableVersions.size}개 문서의 표 버전·머리말 버전·변경 이력 최고 버전이 모두 일치`);
  process.exit(0);
}
