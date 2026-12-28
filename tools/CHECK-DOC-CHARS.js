#!/usr/bin/env node
// CHECK-DOC-CHARS.js — 문서 문자 검사 (지시 85 D-71, 지시 86 D-72 개정)
// docs/*.md 와 AGENTS.md 에서 한자·가나·키릴 문자와 한글 문장 속 영어 접속어를 찾는다.
// 한자·가나·키릴 검사는 코드 펜스와 인라인 코드 안까지 포함한다 (지시 86 —
// 지시 85 에서 고친 한자 2건이 배포 형상도 그림 안이라 펜스 밖만 보면 놓쳤다).
// 영어 접속어 검사만 코드 펜스·인라인 코드 밖에서 한다 (코드 안의 and/so 는 정상이다).
// 예외 파일·예외 줄 목록은 없다. 1건이라도 있으면 종료 코드 1, 없으면 0.
// 외부 의존성 없이 node 내장만 쓴다.

import { readFileSync, readdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = join(__dirname, "..");

// 검사 대상: docs/*.md (최상위) + AGENTS.md
const targets = [];
for (const name of readdirSync(join(repoRoot, "docs"))) {
  if (name.endsWith(".md")) targets.push(join("docs", name));
}
targets.push("AGENTS.md");

// 한자(U+4E00–9FFF)·가나(U+3040–30FF)·키릴(U+0400–04FF)
const FOREIGN = /[\u4E00-\u9FFF\u3040-\u30FF\u0400-\u04FF]/;
// 한글 뒤 공백 + 영어 접속어 + 공백 + 한글·따옴표 (영어 접속어 오용)
const CONNECTIVE = /[\uAC00-\uD7A3] (but|and|however|so) (?=[\uAC00-\uD7A3"'])/;

// 지시 92 D-78 — 공백 없이 붙은 모양도 잡는다.
// 위 규칙은 앞뒤 공백이 있는 모양만 잡아서 '실패…and류로' 같은 깨진 문장을
// 그냥 통과시켰다(v0.110 변경 이력에 실제로 들어갔다).
// 낱말 경계는 '앞뒤가 영문자·숫자가 아님'으로 본다 — 그래서 영어 낱말 속
// and(standard·command·band)는 걸리지 않는다.
const HAN = "\\uAC00-\\uD7A3";
const KR_PUNCT = "\\u2026\\u00B7"; // 말줄임(…)·가운뎃점(·)
// (a) 앞이 공백 없이 한글 또는 한국어 문장부호에 붙음 — '했다but', '실패…and'
const CONNECTIVE_GLUED_BEFORE = new RegExp(
  `(?<![A-Za-z0-9])[${HAN}${KR_PUNCT}](but|and|however|so)(?![A-Za-z])`
);
// (b) 뒤가 공백 없이 한글 또는 한국어 문장부호에 붙음 — 'and류로', 'so류'
const CONNECTIVE_GLUED_AFTER = new RegExp(
  `(?<![A-Za-z0-9])(but|and|however|so)[${HAN}${KR_PUNCT}](?![A-Za-z])`
);

// 접속어 검사용: 코드 펜스(``` … ```)와 인라인 코드(`…`)를 공백으로 지운 사본.
// 한자 검사용 사본은 만들지 않는다 — 펜스 안도 검사한다 (지시 86).
// 줄 수는 원본과 맞추기 위해 글자만 치환하고 줄바꿈은 보존한다.
function stripCode(text) {
  let out = "";
  let inFence = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out += "\n";
      continue;
    }
    if (inFence) {
      out += "\n";
      continue;
    }
    // 인라인 코드: 백틱 구간을 같은 길이의 공백으로
    out += line.replace(/`[^`]*`/g, (m) => " ".repeat(m.length)) + "\n";
  }
  return out;
}

const findings = [];

for (const rel of targets) {
  let text;
  try {
    text = readFileSync(join(repoRoot, rel), "utf-8");
  } catch (e) {
    console.error(`❌ ${rel} 읽기 실패 — ${e.message}`);
    process.exit(1);
  }

  const stripped = stripCode(text);
  const lines = text.split("\n");
  const connLines = stripped.split("\n");

  lines.forEach((line, i) => {
    const lineNo = i + 1;

    // 1) 한자·가나·키릴 문자 — 펜스 안까지 포함 (지시 86)
    const foreignHits = [...new Set(line.match(new RegExp(FOREIGN.source, "g")) || [])];
    for (const ch of foreignHits) {
      findings.push(`${rel}:${lineNo}: ${ch}`);
    }

    // 2) 한글 문장 속 영어 접속어 — 펜스·인라인 코드 밖에서만 (지시 86)
    const conn = connLines[i].match(CONNECTIVE);
    if (conn) {
      findings.push(`${rel}:${lineNo}: ${conn[0].trim()}`);
    }

    // 3) 공백 없이 붙은 영어 접속어 (지시 92 D-78) — 같은 사본(펜스 밖)에서.
    const glued =
      connLines[i].match(CONNECTIVE_GLUED_BEFORE) ||
      connLines[i].match(CONNECTIVE_GLUED_AFTER);
    if (glued) {
      findings.push(`${rel}:${lineNo}: ${glued[0]}`);
    }
  });
}

if (findings.length > 0) {
  console.error(`❌ 문서 문자 위반 ${findings.length}건:`);
  for (const f of findings) console.error(`  ${f}`);
  process.exit(1);
} else {
  console.log(`✅ 문서 문자 검사 통과 — 대상 ${targets.length}개 파일, 한자·가나·키릴 위반 0건 (펜스 포함), 영어 접속어 위반 0건 (펜스 밖)`);
  process.exit(0);
}
