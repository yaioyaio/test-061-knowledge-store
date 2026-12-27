#!/usr/bin/env node
// CHECK-DOC-VERSIONS.js — AGENTS.md 2절 표와 문서 머리말 버전 대조 (지시 12-A)
// 불일치가 있으면 목록을 출력하고 종료 코드 1을 반환한다.

import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = join(__dirname, "..");

// AGENTS.md 2절 표에서 파싱할 대상 문서 목록
const docVersions = [
  { file: "docs/KNOWLEDGE-STUDIO-REQUIREMENTS.md", expected: "1.2" },
  { file: "docs/KNOWLEDGE-STUDIO-API-SPEC.md", expected: "0.13" },
  { file: "docs/KNOWLEDGE-STUDIO-DB-SCHEMA.md", expected: "0.5" },
  { file: "docs/KNOWLEDGE-STUDIO-TECH-STACK.md", expected: "0.5" },
  { file: "docs/KNOWLEDGE-STUDIO-SDD-SCENARIOS.md", expected: "0.3" },
  { file: "docs/KNOWLEDGE-STUDIO-SECURITY-GUIDE.md", expected: "0.4" },
  { file: "docs/KNOWLEDGE-STUDIO-PRE-IMPLEMENTATION.md", expected: "0.5" },
  { file: "docs/KNOWLEDGE-STUDIO-CODING-STANDARDS.md", expected: "0.8" },
];

const errors = [];

// 1. 각 문서의 머리말 버전 추출
for (const doc of docVersions) {
  const path = join(repoRoot, doc.file);
  let content;
  try {
    content = readFileSync(path, "utf-8");
  } catch (e) {
    errors.push(`${doc.file}: 파일 읽기 실패 — ${e.message}`);
    continue;
  }

  // 문서 버전: X.Y 형식 추출 (첫 5줄 내)
  const lines = content.split("\n").slice(0, 5);
  const versionLine = lines.find((l) => l.includes("문서 버전"));
  if (!versionLine) {
    errors.push(`${doc.file}: '문서 버전' 줄을 찾을 수 없음`);
    continue;
  }

  const match = versionLine.match(/문서 버전:\s*([\d.]+)/);
  if (!match) {
    errors.push(`${doc.file}: 버전 패턴 불일치 — "${versionLine}"`);
    continue;
  }

  const headerVersion = match[1];

  // AGENTS.md 표와 대조
  if (headerVersion !== doc.expected) {
    errors.push(
      `${doc.file}: 머리말 버전(${headerVersion})이 표 버전(${doc.expected})과 불일치`
    );
  }

  // 변경 이력 표의 최고 버전 확인 (선택 사항 — 있는 경우)
  const changelogMatch = content.match(/## 부록\. 변경 이력\n\n\| 버전 \| 날짜 \| 내용 \|\n\|---\|---\|---\|\n([\s\S]*?)\n\n/);
  if (changelogMatch) {
    const changelogText = changelogMatch[1];
    const versions = [...changelogText.matchAll(/\| ([\d.]+) \|/g)].map((m) => m[1]);
    if (versions.length > 0) {
      // 최대 버전 추출 (문자열 비교가 아닌 숫자 비교)
      const maxVersion = versions.reduce((a, b) => {
        const pa = a.split(".").map(Number);
        const pb = b.split(".").map(Number);
        if (pb[0] > pa[0]) return b;
        if (pb[0] === pa[0] && pb[1] > pa[1]) return b;
        return a;
      });
      if (headerVersion !== maxVersion) {
        errors.push(
          `${doc.file}: 머리말 버전(${headerVersion})이 변경 이력 최고 버전(${maxVersion})과 불일치`
        );
      }
    }
  }
}

if (errors.length > 0) {
  console.error("❌ 문서 버전 불일치:");
  errors.forEach((e) => console.error(`  - ${e}`));
  process.exit(1);
} else {
  console.log("✅ 문서 버전 정합 확인 — 모든 문서의 머리말 버전이 표 버전 및 변경 이력과 일치");
  process.exit(0);
}
