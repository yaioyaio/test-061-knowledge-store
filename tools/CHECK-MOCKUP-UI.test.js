// CHECK-MOCKUP-UI.js 판정 논리 시험 (지시 128 D-114 결정 5).
// 임시 폴더에 만든 가짜 저장소를 도구 인자로 넘겨 실행한다 — 실제 저장소는 건드리지 않는다.
// 실행: node --test tools/CHECK-MOCKUP-UI.test.js

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync as read } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TOOL = join(__dirname, "CHECK-MOCKUP-UI.js");

// 내비 항목 16개 — 실제 내비 모델(버킷 4·넣기 2·찾기 5·관리 4·알림 1)과 같은 모양.
const NAV_ROWS = [
	["버킷", "개요"],
	["버킷", "코드 / 프로젝트"],
	["버킷", "지식 / 문서"],
	["버킷", "개인 노트"],
	["넣기", "인제스트"],
	["넣기", "검수 큐"],
	["찾기", "통합 검색"],
	["찾기", "그래프"],
	["찾기", "위키"],
	["찾기", "리포트"],
	["찾기", "태그"],
	["관리", "버킷 관리"],
	["관리", "스토어"],
	["관리", "백업 / 복원"],
	["관리", "설정"],
	["알림", "알림"],
];

function navModelMd(rows) {
	const body = rows.map(([g, n]) => `| ${g} | ${n} | [SCREEN-01](SCREEN-01.html) | 비고 |`).join("\n");
	return [
		"# 내비 모델",
		"",
		"## 내비게이션 항목",
		"",
		`내비 항목은 ${rows.length}개다.`,
		"",
		"| 그룹 | 항목 | 대상 화면 | 비고 |",
		"|---|---|---|---|",
		body,
		"",
		"## 내비 항목이 아닌 화면의 진입 경로",
		"",
		"| 화면 | 경로 |",
		"|---|---|",
		"| 다른 표 | 이 표는 읽지 않는다 |",
		"",
	].join("\n");
}

function shellTsx(rows) {
	const items = rows.map(([g, n], i) => `  { group: '${g}', label: '${n}', href: '/s${i}' },`).join("\n");
	return [
		"'use client';",
		"",
		"export interface NavItemDef {",
		"  group: string;",
		"  label: string;",
		"  href: string;",
		"}",
		"",
		"export const NAV_ITEMS: NavItemDef[] = [",
		items,
		"];",
		"",
		"export function GlobalShell() { return null; }",
		"",
		// 검사 C 용 — 선택 표시 세 색을 셸에 둔다 (기본이 엄격해졌으므로 모범 답안처럼 둔다).
		"// 선택 배경 #eff6ff 선택 막대 #2563eb 선택 글자 #1d4ed8",
		"",
	].join("\n");
}

// 목업 SVG — 실제 글자 두 개와 예시 자료 두 개(건수·날짜)를 넣는다.
function mockupSvg(texts) {
	const body = texts.map((t, i) => `  <text x="20" y="${30 + i * 20}" fill="#111827" font-size="13">${t}</text>`).join("\n");
	return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">\n${body}\n</svg>\n`;
}

function pageTsx(texts) {
	const body = texts.map((t) => `    <p>${t}</p>`).join("\n");
	return ["'use client';", "", "/**", " * 가짜 화면 (화면 01)", " */", "", "export default function Page() {", "  return (", "    <div>", body, "    </div>", "  );", "}", ""].join("\n");
}

let root;

// 표(내비 모델)와 셸 소스는 따로 바꿀 수 있어야 어긋남을 만들 수 있다.
function makeRepo({ rows = NAV_ROWS, 셸Rows = rows, svgTexts = ["검수 큐", "승인"], pageTexts = ["검수 큐", "승인"] } = {}) {
	root = mkdtempSync(join(tmpdir(), "mockup-ui-"));
	mkdirSync(join(root, "docs", "MOCKUPS"), { recursive: true });
	mkdirSync(join(root, "web", "src", "components"), { recursive: true });
	mkdirSync(join(root, "web", "app"), { recursive: true });
	mkdirSync(join(root, "tools"), { recursive: true });

	writeFileSync(join(root, "docs", "MOCKUPS", "NAV-MODEL.md"), navModelMd(rows));
	writeFileSync(join(root, "docs", "MOCKUPS", "SCREEN-01-FIXTURE.svg"), mockupSvg(svgTexts));
	writeFileSync(join(root, "web", "src", "components", "GlobalShell.tsx"), shellTsx(셸Rows));
	writeFileSync(join(root, "web", "app", "page.tsx"), pageTsx(pageTexts));
	writeFileSync(
		join(root, "tools", "MOCKUP-UI-MAP.json"),
		JSON.stringify({
			"화면 01": { 목업: "SCREEN-01-FIXTURE.svg", 소스: ["web/app/page.tsx"] },
		}, null, 2) + "\n"
	);
	writeFileSync(
		join(root, "tools", "MOCKUP-UI-BASELINE.json"),
		JSON.stringify({ "화면 01": { 대상: 2, 반영: 2 } }, null, 2) + "\n"
	);
	return root;
}

function run(args = []) {
	try {
		const out = execFileSync(process.execPath, [TOOL, root, ...args], { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
		return { code: 0, out };
	} catch (e) {
		return { code: e.status === undefined ? -1 : e.status, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
	}
}

function screenLine(out, n = 1) {
	const m = out.match(new RegExp(`^화면 ${String(n).padStart(2, "0")}.*$`, "m"));
	assert.ok(m, `화면 ${n} 줄이 출력에 없다:\n${out}`);
	return m[0];
}

function counts(line) {
	const m = line.match(/반영 (\d+)\/(\d+)/);
	assert.ok(m, `반영/대상 숫자가 없다: ${line}`);
	return { 반영: Number(m[1]), 대상: Number(m[2]) };
}

beforeEach(() => {
	root = undefined;
});

afterEach(() => {
	if (root) rmSync(root, { recursive: true, force: true });
	root = undefined;
});

// ── 통과 ──

test("내비와 문구가 맞으면 통과한다", () => {
	makeRepo();
	const r = run();
	assert.equal(r.code, 0, r.out);
	assert.match(r.out, /판정: 통과/);
	assert.deepEqual(counts(screenLine(r.out)), { 반영: 2, 대상: 2 });
});

// ── 검사 A: 내비 정합 ──

test("내비 항목 순서가 다르면 실패하고 다른 항목을 대며 끝낸다", () => {
	const 셸Rows = [NAV_ROWS[0], NAV_ROWS[1], ...NAV_ROWS.slice(2).reverse()];
	makeRepo({ 셸Rows });
	const r = run();
	assert.equal(r.code, 1, r.out);
	assert.match(r.out, /검사 A/);
	assert.match(r.out, /순서/);
	assert.match(r.out, /개인 노트/);
});

test("내비 이름이 다르면 실패하고 표 이름과 코드 이름을 같이 대며 끝낸다", () => {
	const 셸Rows = NAV_ROWS.slice();
	셸Rows[6] = ["찾기", "통합찾기"];
	makeRepo({ 셸Rows });
	const r = run();
	assert.equal(r.code, 1, r.out);
	assert.match(r.out, /검사 A/);
	assert.match(r.out, /통합 검색/);
	assert.match(r.out, /통합찾기/);
});

test("내비 항목이 15개면 실패하고 개수를 대며 끝낸다", () => {
	makeRepo({ rows: NAV_ROWS.slice(0, 15) });
	const r = run();
	assert.equal(r.code, 1, r.out);
	assert.match(r.out, /검사 A/);
	assert.match(r.out, /16개/);
	assert.match(r.out, /15개/);
});

// ── 검사 B: 기준선 ──

test("문구 반영 수가 기준선보다 줄면 실패하고 그 화면을 대며 끝낸다", () => {
	makeRepo({ svgTexts: ["검수 큐", "승인", "거부"], pageTexts: ["검수 큐", "승인"] });
	writeFileSync(join(root, "tools", "MOCKUP-UI-BASELINE.json"), JSON.stringify({ "화면 01": { 대상: 3, 반영: 3 } }, null, 2) + "\n");
	const r = run();
	assert.equal(r.code, 1, r.out);
	assert.match(r.out, /검사 B/);
	assert.match(r.out, /화면 01/);
	assert.match(r.out, /감소/);
});

test("문구 반영 수가 기준선과 같으면 통과한다", () => {
	makeRepo({ svgTexts: ["검수 큐", "승인", "거부"], pageTexts: ["검수 큐", "승인"] });
	writeFileSync(join(root, "tools", "MOCKUP-UI-BASELINE.json"), JSON.stringify({ "화면 01": { 대상: 3, 반영: 2 } }, null, 2) + "\n");
	const r = run();
	assert.equal(r.code, 0, r.out);
	assert.deepEqual(counts(screenLine(r.out)), { 반영: 2, 대상: 3 });
});

test("문구 반영 수가 기준선보다 늘면 통과한다", () => {
	makeRepo();
	writeFileSync(join(root, "tools", "MOCKUP-UI-BASELINE.json"), JSON.stringify({ "화면 01": { 대상: 2, 반영: 1 } }, null, 2) + "\n");
	const r = run();
	assert.equal(r.code, 0, r.out);
	assert.match(screenLine(r.out), /\+1/);
});

// ── 기준선 갱신 ──

test("--update 는 반영 수가 늘어난 기준선을 쓴다", () => {
	makeRepo();
	writeFileSync(join(root, "tools", "MOCKUP-UI-BASELINE.json"), JSON.stringify({ "화면 01": { 대상: 2, 반영: 1 } }, null, 2) + "\n");
	const r = run(["--update"]);
	assert.equal(r.code, 0, r.out);
	const after = JSON.parse(read(join(root, "tools", "MOCKUP-UI-BASELINE.json"), "utf-8"));
	assert.equal(after["화면 01"].반영, 2);
	assert.equal(run().code, 0);
});

test("--update 는 반영 수가 줄어든 기준선을 거부한다", () => {
	makeRepo({ svgTexts: ["검수 큐", "승인", "거부"], pageTexts: ["검수 큐", "승인"] });
	writeFileSync(join(root, "tools", "MOCKUP-UI-BASELINE.json"), JSON.stringify({ "화면 01": { 대상: 3, 반영: 3 } }, null, 2) + "\n");
	const r = run(["--update"]);
	assert.equal(r.code, 1, r.out);
	assert.match(r.out, /거부/);
	const after = JSON.parse(read(join(root, "tools", "MOCKUP-UI-BASELINE.json"), "utf-8"));
	assert.equal(after["화면 01"].반영, 3, "거부했는데 기준선이 바뀌었다");
});

test("--update 는 --allow-decrease 가 있을 때만 감소를 쓴다", () => {
	makeRepo({ svgTexts: ["검수 큐", "승인", "거부"], pageTexts: ["검수 큐", "승인"] });
	writeFileSync(join(root, "tools", "MOCKUP-UI-BASELINE.json"), JSON.stringify({ "화면 01": { 대상: 3, 반영: 3 } }, null, 2) + "\n");
	const r = run(["--update", "--allow-decrease"]);
	assert.equal(r.code, 0, r.out);
	const after = JSON.parse(read(join(root, "tools", "MOCKUP-UI-BASELINE.json"), "utf-8"));
	assert.equal(after["화면 01"].반영, 2);
});

// ── 검사 B: 예시 자료 규칙 ──

test("숫자·구두점과 날짜 꼴 글자는 대상에서 빠지고 제외 수에 잡힌다", () => {
	makeRepo({ svgTexts: ["검수 큐", "승인", "1,204", "2026-12-29 14:03"], pageTexts: ["검수 큐", "승인"] });
	writeFileSync(join(root, "tools", "MOCKUP-UI-BASELINE.json"), JSON.stringify({ "화면 01": { 대상: 2, 반영: 2 } }, null, 2) + "\n");
	const r = run();
	assert.equal(r.code, 0, r.out);
	const line = screenLine(r.out);
	assert.deepEqual(counts(line), { 반영: 2, 대상: 2 });
	assert.match(line, /제외 2/);
});

test("화면별 제외 목록에 적은 글자는 대상·반영에서 빠진다", () => {
	makeRepo({ svgTexts: ["검수 큐", "승인", "알파 노드"], pageTexts: ["검수 큐", "승인"] });
	writeFileSync(
		join(root, "tools", "MOCKUP-UI-MAP.json"),
		JSON.stringify({ "화면 01": { 목업: "SCREEN-01-FIXTURE.svg", 소스: ["web/app/page.tsx"], 제외: ["알파 노드"] } }, null, 2) + "\n"
	);
	writeFileSync(join(root, "tools", "MOCKUP-UI-BASELINE.json"), JSON.stringify({ "화면 01": { 대상: 2, 반영: 2 } }, null, 2) + "\n");
	const r = run();
	assert.equal(r.code, 0, r.out);
	const line = screenLine(r.out);
	assert.deepEqual(counts(line), { 반영: 2, 대상: 2 });
	assert.match(line, /제외 1/);
});

// ── 검사 B: 빠진 파일은 조용히 0 으로 세지 않는다 ──

test("대응 소스 파일이 없으면 실패하고 그 경로를 대며 끝낸다", () => {
	makeRepo();
	writeFileSync(
		join(root, "tools", "MOCKUP-UI-MAP.json"),
		JSON.stringify({ "화면 01": { 목업: "SCREEN-01-FIXTURE.svg", 소스: ["web/app/missing.tsx"] } }, null, 2) + "\n"
	);
	const r = run();
	assert.equal(r.code, 1, r.out);
	assert.match(r.out, /검사 B/);
	assert.match(r.out, /web\/app\/missing\.tsx/);
});

test("목업 SVG 파일이 없으면 실패하고 그 경로를 대며 끝낸다", () => {
	makeRepo();
	writeFileSync(
		join(root, "tools", "MOCKUP-UI-MAP.json"),
		JSON.stringify({ "화면 01": { 목업: "SCREEN-99-NONE.svg", 소스: ["web/app/page.tsx"] } }, null, 2) + "\n"
	);
	const r = run();
	assert.equal(r.code, 1, r.out);
	assert.match(r.out, /검사 B/);
	assert.match(r.out, /SCREEN-99-NONE\.svg/);
});

// ── 검사 C: 셸 색 규격 ──
// 지시 132 B-2: 기본이 엄격하다. 느슨하게 보려면 --loose-shell 을 준다.
// 관문 줄의 --strict-shell 은 그대로 두어도 동작한다(기본과 같음).

test("기본 실행에서 셸 색이 없으면 실패로 친다", () => {
	makeRepo();
	// 모범 답안에서 세 색 줄을 뺀다 — 기본 실행이 실패해야 하는 자리다.
	const shell = read(join(root, "web", "src", "components", "GlobalShell.tsx"), "utf-8");
	writeFileSync(
		join(root, "web", "src", "components", "GlobalShell.tsx"),
		shell.split("\n").filter((줄) => !줄.includes("#eff6ff")).join("\n"),
	);
	const r = run();
	assert.equal(r.code, 1, r.out);
	assert.match(r.out, /검사 C/);
	assert.match(r.out, /#eff6ff/);
});

test("--loose-shell 은 셸 색이 없어도 통과하고 미충족만 적는다", () => {
	makeRepo();
	const shell = read(join(root, "web", "src", "components", "GlobalShell.tsx"), "utf-8");
	writeFileSync(
		join(root, "web", "src", "components", "GlobalShell.tsx"),
		shell.split("\n").filter((줄) => !줄.includes("#eff6ff")).join("\n"),
	);
	const r = run(["--loose-shell"]);
	assert.equal(r.code, 0, r.out);
	assert.match(r.out, /검사 C/);
	assert.match(r.out, /미충족/);
});

test("--strict-shell 은 셸 색이 없으면 실패로 친다", () => {
	makeRepo();
	const shell = read(join(root, "web", "src", "components", "GlobalShell.tsx"), "utf-8");
	writeFileSync(
		join(root, "web", "src", "components", "GlobalShell.tsx"),
		shell.split("\n").filter((줄) => !줄.includes("#eff6ff")).join("\n"),
	);
	const r = run(["--strict-shell"]);
	assert.equal(r.code, 1, r.out);
	assert.match(r.out, /검사 C/);
	assert.match(r.out, /#eff6ff/);
});

test("--strict-shell 은 셸에 세 색이 있으면 통과한다", () => {
	makeRepo();
	const shell = read(join(root, "web", "src", "components", "GlobalShell.tsx"), "utf-8");
	writeFileSync(join(root, "web", "src", "components", "GlobalShell.tsx"), `${shell}\n// 배경 #eff6ff 막대 #2563eb 텍스트 #1d4ed8\n`);
	const r = run(["--strict-shell"]);
	assert.equal(r.code, 0, r.out);
	assert.doesNotMatch(r.out, /미충족/);
});

