#!/usr/bin/env node
// CHECK-MOCKUP-UI.js — 목업 대조 검사 (지시 128 D-114)
// 코딩 규칙 8절 '목업 대조'의 수행 도구다. DB·서버·브라우저 없이 파일만 읽는 정적 검사다.
//
// 검사 A — 내비 정합(엄격): 내비 모델의 항목 표와 셸 소스의 내비 배열이 그룹·이름·순서
//          부터 같은지 본다. 항목 수 16이 아니거나 하나라도 다르면 실패한다.
// 검사 B — 화면별 목업 문구 반영(되돌림 방지): 목업 SVG 의 글자가 대응 소스 파일 안에
//          그대로 있는지 센다. 예시 자료(숫자·날짜 꼴)는 대상에서 빼고, 규칙으로 못 가리는
//          예시 글자는 대응표의 화면별 제외 목록으로 뺀다. 기준선보다 반영 수가 줄면 실패한다.
// 검사 C — 셸 색 규격(R-NAV-5): 선택 항목의 세 값이 셸 소스·전역 스타일에 있는지 본다.
//          기본 실행에서 미충족은 실패다. 느슨하게 보려면 --loose-shell 을 준다.
//
// 외부 의존성 없이 node 내장만 쓴다. 종료 코드: 통과 0, 실패 1.
// 사용: node tools/CHECK-MOCKUP-UI.js [저장소루트] [--update] [--allow-decrease] [--loose-shell] [--strict-shell]
//   --update          현재 수치를 기준선 파일에 쓴다.
//   --allow-decrease  반영 수가 줄어든 기준선도 쓴는다 (없으면 거부).
//   --loose-shell     검사 C 미충족을 출력만 하고 통과로 둔다.
//   --strict-shell    검사 C 미충족을 실패로 친다 (기본과 같다 — 관문 줄이 이 인자를
//                     쓰므로 그대로 두어도 동작하게 둔다, 지시 132).

import { readFileSync, existsSync, writeFileSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export const NAV_COUNT = 16;
export const MAP_PATH = "tools/MOCKUP-UI-MAP.json";
export const BASELINE_PATH = "tools/MOCKUP-UI-BASELINE.json";
export const NAV_MODEL_PATH = "docs/MOCKUPS/NAV-MODEL.md";
export const SHELL_PATH = "web/src/components/GlobalShell.tsx";
export const GLOBAL_CSS_PATH = "web/app/globals.css";
// 요구사항 R-NAV-5 — 선택 항목 배경 / 좌측 막대 / 텍스트 (목업 SVG 의 막대 색 #2563eb).
export const SHELL_COLORS = ["#eff6ff", "#2563eb", "#1d4ed8"];

// 공백을 정리한다 — 표기 차이는 공백뿐이므로 앞뒤·연속 공백만 접고 정확히 비교한다.
// 부분 일치로 넘기지 않는다 (지시 128 결정 2).
export function normalize(text) {
  return String(text).replace(/\s+/g, " ").trim();
}

// 문자열에서 작은따옴표·쌍따옴표 문자열 값 하나를 뽑는다.
function quoted(source, pattern) {
  const re = new RegExp(pattern.source, "gs");
  const out = [];
  let m;
  while ((m = re.exec(source)) !== null) out.push(m[1]);
  return out;
}

// 내비 모델 '내비게이션 항목' 절의 표에서 [그룹, 항목] 쌍을 뽑는다.
// 표는 절 안의 첫 표만 본다 (같은 문서의 다른 표와 섞이지 않게).
export function parseNavModel(md) {
  const section = md.split(/^## /m).find((s) => s.startsWith("내비게이션 항목"));
  if (!section) return null;
  const rows = [];
  for (const line of section.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("|")) continue;
    const cells = t.split("|").slice(1, -1).map((c) => normalize(c));
    if (cells.length < 2) continue;
    if (/^:?-{2,}:?$/.test(cells[0])) continue; // 구분행
    if (cells[0] === "그룹" && cells[1] === "항목") continue; // 머리글
    if (cells[1] === "") continue; // 칸이 비어 있는 행
    rows.push({ group: cells[0], label: cells[1] });
  }
  return rows;
}

// 셸 소스의 내비 배열에서 {group, label} 쌍을 뽑는다.
export function parseNavItems(tsx) {
  const start = tsx.indexOf("NAV_ITEMS");
  if (start < 0) return null;
  const body = tsx.slice(start);
  const groups = quoted(body, /group:\s*'((?:[^'\\]|\\.)*)'/);
  const labels = quoted(body, /label:\s*'((?:[^'\\]|\\.)*)'/);
  if (groups.length === 0 || labels.length === 0) return null;
  return groups.map((g, i) => ({ group: g, label: labels[i] ?? "" }));
}

// 두 내비 목록을 비교한다. 어긋난 내용을 사람이 읽을 문장으로 돌려준다.
export function compareNav(tableRows, codeRows) {
  const problems = [];
  if (tableRows.length !== NAV_COUNT) {
    problems.push(`내비 모델 표의 항목이 ${tableRows.length}개다 — ${NAV_COUNT}개여야 한다`);
  }
  if (!codeRows) {
    problems.push(`셸 소스(${SHELL_PATH})에서 내비 배열을 읽지 못했다`);
    return problems;
  }
  if (codeRows.length !== NAV_COUNT) {
    problems.push(`셸 소스의 내비 항목이 ${codeRows.length}개다 — ${NAV_COUNT}개여야 한다`);
  }
  const n = Math.max(tableRows.length, codeRows.length);
  for (let i = 0; i < n; i++) {
    const a = tableRows[i];
    const b = codeRows[i];
    if (!a) {
      problems.push(`${i + 1}번째 항목: 셸 소스에만 있다 — 그룹 '${b.group}' 항목 '${b.label}'`);
    } else if (!b) {
      problems.push(`${i + 1}번째 항목: 내비 모델 표에만 있다 — 그룹 '${a.group}' 항목 '${a.label}'`);
    } else if (a.group !== b.group || a.label !== b.label) {
      problems.push(
        `${i + 1}번째 항목 순서가 다르다 — 표: 그룹 '${a.group}' 항목 '${a.label}' / 소스: 그룹 '${b.group}' 항목 '${b.label}'`
      );
    }
  }
  return problems;
}

// 목업 SVG 의 <text> 글자를 모은다 — 태그를 지우고 앞뒤 공백을 정리하고 두 글자 미만
// 은 버리고 같은 글자는 한 번만 센다 (지시 128 결정 3).
export function mockupTexts(svg) {
  const out = new Set();
  const re = /<text\b[^>]*>([\s\S]*?)<\/text>/g;
  let m;
  while ((m = re.exec(svg)) !== null) {
    const raw = m[1].replace(/<[^>]*>/g, ""); // 중첩 태그(tspan 등) 제거
    const t = normalize(raw);
    if (t.length < 2) continue;
    out.add(t);
  }
  return [...out];
}

// 예시 자료인지 판정한다 — 숫자·구두점만으로 된 글자, 날짜·시각, 예시 경로.
// 규칙으로 못 가리는 예시(예시 노드 이름)는대응표의 제외 목록으로 뺀다.
export function isExampleOnly(text) {
  const t = normalize(text);
  if (t === "") return true;
  // (1) 숫자·구두점·공백만 — 건수 '1,204', 백분율 '42%', 번호 '3.'
  if (/^[\d\s.,%~·+\-/:|]+$/.test(t)) return true;
  // (2) 날짜·시각 꼴 — 2026-12-29, 2026.12.29, 14:03, 2026년 3분기에 이어지는 수
  if (/^\d{4}[-.\/]\d{1,2}([-.\/]\d{1,2})?/.test(t)) return true;
  if (/^\d{1,2}:\d{2}/.test(t)) return true;
  if (/^\d{4}년/.test(t)) return true;
  // (3) 예시 경로·파일명 — 공백 없고 한글 없으며 슬래시·점·밑줄이 든 토큰
  if (!/\s/.test(t) && !/[^\x00-\x7F]/.test(t) && /[./_\-]/.test(t) && !/^#[0-9a-f]{3,8}$/i.test(t)) return true;
  return false;
}

// 화면 하나의 글자를 대조한다.
export function scoreScreen({ texts, sources, excluded }) {
  const skip = new Set(excluded.map(normalize));
  const targets = [];
  const examples = [];
  const droppedByList = [];
  for (const t of texts) {
    if (skip.has(t)) {
      droppedByList.push(t);
    } else if (isExampleOnly(t)) {
      examples.push(t);
    } else {
      targets.push(t);
    }
  }
  const haystack = sources.join("\n");
  const found = targets.filter((t) => haystack.includes(t));
  const missing = targets.filter((t) => !haystack.includes(t));
  return {
    대상: targets.length,
    반영: found.length,
    제외: examples.length + droppedByList.length,
    예시제외: examples.length,
    목록제외: droppedByList.length,
    빠진글자: missing,
  };
}

// 출력 한 줄 — 화면 번호, 목업 파일, 반영/대상, 비율, 기준선 대비 증감, 제외 수.
export function formatScreenLine(no, mockup, score, base) {
  const { 반영, 대상, 제외 } = score;
  const 비율 = 대상 === 0 ? "—" : `${Math.round((반영 / 대상) * 1000) / 10}%`;
  let 증감 = "기준선 없음";
  if (base) {
    const 차 = 반영 - base.반영;
    증감 = 차 >= 0 ? `기준선 +${차}` : `기준선 ${차}`;
  }
  return `화면 ${String(no).padStart(2, "0")} ${mockup} 반영 ${반영}/${대상} (${비율}) ${증감} 제외 ${제외}`;
}

function readJson(path, what) {
  if (!existsSync(path)) return { error: `${what} 파일이 없다 — ${path}` };
  try {
    return { value: JSON.parse(readFileSync(path, "utf-8")) };
  } catch (e) {
    return { error: `${what} 파일을 읽지 못했다 — ${path} (${e.message})` };
  }
}

function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const positional = argv.filter((a) => !a.startsWith("--"));
  const repoRoot = positional[0] ? resolve(positional[0]) : join(__dirname, "..");
  const p = (rel) => join(repoRoot, rel);

  const 실패 = [];

  // ── 검사 A: 내비 정합 ──
  {
    const 모델파일 = p(NAV_MODEL_PATH);
    const 셸파일 = p(SHELL_PATH);
    if (!existsSync(모델파일)) {
      실패.push(`검사 A — 내비 모델 파일이 없다 — ${NAV_MODEL_PATH}`);
    } else {
      const 표 = parseNavModel(readFileSync(모델파일, "utf-8"));
      if (표 === null) {
        실패.push(`검사 A — 내비 모델에서 항목 표를 읽지 못했다 — ${NAV_MODEL_PATH}`);
      } else {
        const 소스 = existsSync(셸파일) ? parseNavItems(readFileSync(셸파일, "utf-8")) : null;
        if (!existsSync(셸파일)) 실패.push(`검사 A — 셸 소스 파일이 없다 — ${SHELL_PATH}`);
        else if (소스 === null) 실패.push(`검사 A — 셸 소스에서 내비 배열을 읽지 못했다 — ${SHELL_PATH}`);
        else {
          const 문제 = compareNav(표, 소스);
          for (const 문열 of 문제) 실패.push(`검사 A — ${문열}`);
          if (문제.length === 0) {
            console.log(`✅ 검사 A 통과 — 내비 항목 ${표.length}개가 표와 소스의 그룹·이름·순서대로 같다`);
          }
        }
      }
    }
  }

  // ── 검사 B: 화면별 목업 문구 반영 ──
  let 기준선쓰기 = null;
  {
    const map = readJson(p(MAP_PATH), "대응표");
    const base = readJson(p(BASELINE_PATH), "기준선");
    const 화면들 = [];
    const 대응없음 = [];
    if (map.error) {
      실패.push(`검사 B — ${map.error}`);
    } else {
      for (const [화면, 정의] of Object.entries(map.value)) {
        // 화면 번호가 아닌 키는 설명용이다 (화면 항목으로 세지 않는다).
        if (!/^화면 \d+$/.test(화면)) continue;
        // 대응 소스가 없으면(모바일 등) 대상 글자를 세지 않고 따로 적는다.
        const 소스원 = 정의.소스 ?? [];
        if (소스원.length === 0) {
          대응없음.push({ 화면, 이유: 정의._주 ?? "(이유 없음)" });
          continue;
        }
        const 목업Rel = 정의.목업;
        const 목업Path = 목업Rel ? p(join("docs/MOCKUPS", 목업Rel)) : null;
        if (!목업Path || !existsSync(목업Path)) {
          실패.push(`검사 B — ${화면}: 목업 SVG 파일이 없다 — ${목업Rel ?? "(대응표에 목업 칸 없음)"}`);
          continue;
        }
        // 모든 화면에 공용 셸을 소스로 더한다 — 내비·상단 바 글자가 거기 있다.
        const 소스목록 = [...new Set([소스원, SHELL_PATH].flat())];
        const 없는소스 = 소스목록.filter((s) => !existsSync(p(s)));
        if (없는소스.length > 0) {
          실패.push(`검사 B — ${화면}: 대응 소스 파일이 없다 — ${없는소스.join(", ")} (조용히 0으로 세지 않는다)`);
          continue;
        }
        const 글자 = mockupTexts(readFileSync(목업Path, "utf-8"));
        const 점수 = scoreScreen({
          texts: 글자,
          sources: 소스목록.map((s) => readFileSync(p(s), "utf-8")),
          excluded: 정의.제외 ?? [],
        });
        화면들.push({ 화면, 목업Rel, 점수 });
      }
    }

    const 기준 = base.error ? null : base.value;
    const 갱신모드 = flags.has("--update");
    const 감소허용 = flags.has("--allow-decrease");
    let 합계대상 = 0;
    let 합계반영 = 0;
    let 합계제외 = 0;
    const 갱신 = {};
    const 감소 = [];
    for (const 항목 of 화면들) {
      const 기준행 = 기준?.[항목.화면];
      if (기준행 && 항목.점수.반영 < 기준행.반영) 감소.push({ 화면: 항목.화면, 이전: 기준행.반영, 현재: 항목.점수.반영 });
      합계대상 += 항목.점수.대상;
      합계반영 += 항목.점수.반영;
      합계제외 += 항목.점수.제외;
      갱신[항목.화면] = { 대상: 항목.점수.대상, 반영: 항목.점수.반영 };
      console.log(formatScreenLine(항목.화면.match(/\d+/)?.[0] ?? 0, 항목.목업Rel, 항목.점수, 기준행));
      if (항목.점수.빠진글자.length > 0) {
        console.log(`    안 잡힌 글자 ${항목.점수.빠진글자.length}개 — 예: ${항목.점수.빠진글자.slice(0, 3).join(" / ")}`);
      }
    }

    // 되돌림 판정: --update 로 기준선을 쓰는 회차는 갱신 자체가 목적이므로,
    // 감소를 승인한 경우(--allow-decrease)에는 실패로 잡지 않는다.
    const 되돌림 = [];
    for (const 감 of 감소) {
      if (갱신모드 && 감소허용) continue;
      되돌림.push(`${감.화면} 반영 수가 줄었다 — 기준선 ${감.이전} → 현재 ${감.현재} (감소)`);
    }
    if (갱신모드 && 감소.length > 0 && !감소허용) {
      실패.push(
        `검사 B — 기준선 갱신을 거부한다: 반영 수가 줄었다(${감소.map((감) => `${감.화면} ${감.이전} → ${감.현재}`).join(", ")})` +
          " — 줄어든 기준선은 --allow-decrease 를 함께 줘야 쓴다"
      );
    }
    for (const 문열 of 되돌림) 실패.push(`검사 B — ${문열}`);
    if (되돌림.length === 0 && 화면들.length > 0) {
      console.log(`✅ 검사 B 통과 — 되돌림 0건 (기준선 대비)`);
    }
    for (const 항목 of 대응없음) {
      console.log(`화면 ${항목.화면.match(/\d+/)?.[0] ?? 0} — 대응 없음: ${항목.이유}`);
    }
    const 전체비율 = 합계대상 === 0 ? "—" : `${Math.round((합계반영 / 합계대상) * 1000) / 10}%`;
    console.log(`전체 합계 — 반영 ${합계반영}/${합계대상} (${전체비율}), 예시·목록 제외 ${합계제외}개, 화면 ${화면들.length}개 + 대응 없음 ${대응없음.length}개`);

    기준선쓰기 = 갱신모드 ? 갱신 : null;
  }

  // ── 검사 C: 셸 색 규격 ──
  {
    const 모을 = [SHELL_PATH, GLOBAL_CSS_PATH]
      .filter((r) => existsSync(p(r)))
      .map((r) => readFileSync(p(r), "utf-8"))
      .join("\n");
    const 없는색 = SHELL_COLORS.filter((c) => !모을.includes(c));
    if (없는색.length === 0) {
      console.log(`✅ 검사 C 통과 — 셸 색 규격 ${SHELL_COLORS.join("·")} 모두 있다`);
    } else if (flags.has("--loose-shell")) {
      console.log(`⚠️  검사 C 미충족 — 셸 색 규격 중 ${없는색.join("·")} 이(가) ${SHELL_PATH} 또는 ${GLOBAL_CSS_PATH} 에 없다 (느슨한 실행 — 기본은 실패)`);
    } else {
      실패.push(`검사 C — 셸 색 규격 미충족: ${없는색.join("·")} 가 ${SHELL_PATH} 또는 ${GLOBAL_CSS_PATH} 에 없다`);
    }
  }

  if (기준선쓰기 && 실패.length === 0) {
    writeFileSync(p(BASELINE_PATH), `${JSON.stringify(기준선쓰기, null, 2)}\n`);
    console.log(`✅ 기준선을 썼다 — ${BASELINE_PATH}`);
  }

  if (실패.length > 0) {
    for (const 문열 of 실패) console.error(`❌ ${문열}`);
    console.error("판정: 실패");
    process.exit(1);
  }
  console.log("판정: 통과");
  process.exit(0);
}

// 기준선을 쓸지 정하는 판정은 검사 B 안에서 한다 (감소 판정과 목적이 같아 여기서 나눈다).

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  main(process.argv.slice(2));
}
