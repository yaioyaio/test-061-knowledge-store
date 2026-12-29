// RELEASE-GATE.js 판정 논리 시험 (지시 119 결정 6).
// 실제 git·go·pnpm을 부르지 않는다 — 순수 함수만 검사한다.
// 실행: node --test tools/RELEASE-GATE.test.js

import { test } from "node:test";
import assert from "node:assert/strict";

import {
	decideGate,
	parseLintWarnings,
	lintOutcome,
	maskSecrets,
	lastLines,
	isDirty,
	buildMarker,
	markerValid,
	checkList,
} from "./RELEASE-GATE.js";

// ── 판정: 결과 목록 → 통과 여부, 표식 쓰기 여부 ──

test("모든 검사가 0이고 폴더가 깨끗하면 통과", () => {
	const results = checkList().map((c) => ({ name: c.name, exit: 0 }));
	const { ok, failed } = decideGate(results, true);
	assert.equal(ok, true);
	assert.equal(failed.length, 0);
});

test("0이 아닌 줄이 하나라도 있으면 실패하고 그 검사가 목록에 남는다", () => {
	const results = checkList().map((c, i) => ({ name: c.name, exit: i === 8 ? 1 : 0 }));
	const { ok, failed } = decideGate(results, true);
	assert.equal(ok, false);
	assert.equal(failed.length, 1);
	assert.equal(failed[0].name, "go-test-6");
});

test("검사는 전부 0이어도 검사 도중 폴더가 더러우면 실패", () => {
	const results = checkList().map((c) => ({ name: c.name, exit: 0 }));
	const { ok } = decideGate(results, false);
	assert.equal(ok, false);
});

test("표식 쓰기는 판정만 따른다 — 실패하면 쓰지 않는다는 것을 decideGate 로 확인", () => {
	// 통과 → 표식 쓰기(true), 실패 → 쓰지 않음(false)이 유일한 규칙이다.
	const pass = decideGate([{ name: "a", exit: 0 }], true);
	const fail = decideGate([{ name: "a", exit: 2 }], true);
	assert.equal(pass.ok, true);
	assert.equal(fail.ok, false);
});

// ── 검사 목록 구성 ──

test("검사 목록은 27개이고 순서와 이름이 규칙대로다", () => {
	const names = checkList().map((c) => c.name);
	assert.equal(names.length, 27);
	assert.equal(names[0], "go-build");
	assert.equal(names[1], "go-vet");
	assert.equal(names[2], "gofmt");
	assert.equal(names[3], "go-test-1");
	assert.equal(names[12], "go-test-10");
	assert.equal(names[13], "check-doc-chars");
	assert.equal(names[19], "check-doc-versions");
	// 지시 131 D-117 — 목업 대조 검사를 문서 도구 묶음 끝에 넣었다.
	assert.equal(names[20], "check-mockup-ui");
	assert.equal(names[21], "web-test");
	assert.equal(names[22], "web-typecheck");
	assert.equal(names[23], "web-lint");
	assert.equal(names[24], "pytest");
	assert.equal(names[25], "mypy");
	assert.equal(names[26], "tools-test");
});

// 지시 131 D-117 — 새 검사의 명령과 인수, 자리(문서 도구 묶음 끝).
test("목업 대조 검사는 strict 셸 검사로 등록돼 있다", () => {
	const list = checkList();
	const at = list.findIndex((c) => c.name === "check-mockup-ui");
	assert.equal(at, 20);
	assert.deepEqual(list[at].args, ["tools/CHECK-MOCKUP-UI.js", "--strict-shell"]);
	// 문서 도구 묶음의 바로 다음 자리다.
	assert.equal(list[at - 1].name, "check-doc-versions");
	assert.equal(list[at + 1].name, "web-test");
});

// ── 린트 경고 수 파싱과 한도 ──

test("린트 요약 줄에서 오류·경고 수를 파싱한다", () => {
	const w = parseLintWarnings("✖ 4 problems (0 errors, 4 warnings)\n");
	assert.deepEqual(w, { errors: 0, warnings: 4 });
});

test("요약 줄이 없으면 null", () => {
	assert.equal(parseLintWarnings("some output without summary"), null);
	assert.equal(parseLintWarnings(""), null);
});

test("경고 4건은 통과, 5건은 실패", () => {
	assert.equal(lintOutcome(0, "✖ 4 problems (0 errors, 4 warnings)"), 0);
	assert.equal(lintOutcome(0, "✖ 5 problems (0 errors, 5 warnings)"), 1);
});

test("린트 종료 코드가 0이 아니면 경고 수와 무관하게 실패", () => {
	assert.equal(lintOutcome(2, "✖ 1 problems (1 error, 0 warnings)"), 2);
});

test("경고 수를 못 읽으면 실패 — 게이트를 느슨하게 하지 않는다", () => {
	assert.equal(lintOutcome(0, "알 수 없는 출력"), 1);
});

// ── 접속 문자열 가리기 ──

test("접속 문자열의 자격 증명을 가린다", () => {
	const masked = maskSecrets("connect failed: postgres://user:secretpw@127.0.0.1:5433/db");
	assert.ok(!masked.includes("secretpw"), "비밀번호가 남으면 안 된다");
	assert.ok(!masked.includes("user@"), "사용자명이 남으면 안 된다");
	assert.ok(masked.includes("postgres://***@"), "스킴과 @는 유지한다");
});

test("가릴 것이 없는 출력은 그대로 둔다", () => {
	const plain = "ok  package  0.5s";
	assert.equal(maskSecrets(plain), plain);
});

// ── 마지막 줄 출력 ──

test("마지막 40줄만 남긴다", () => {
	const lines = Array.from({ length: 100 }, (_, i) => `line-${i}`);
	const out = lastLines(lines.join("\n"), 40);
	assert.equal(out.length, 40);
	assert.equal(out[0], "line-60");
	assert.equal(out[39], "line-99");
});

test("줄 수가 요청 수보다 적으면 전부 남긴다", () => {
	assert.deepEqual(lastLines("a\nb", 40), ["a", "b"]);
});

// ── 더러운 작업 폴더 거부 ──

test("porcelain 이 비어 있지 않으면 더러운 폴더", () => {
	assert.equal(isDirty(""), false);
	assert.equal(isDirty("\n"), false);
	assert.equal(isDirty(" M AGENTS.md\n"), true);
	assert.equal(isDirty("?? tools/new-file.js\n"), true);
});

// ── 통과 표식 ──

test("표식은 커밋·트리 해시·줄들·시각을 담는다", () => {
	const m = buildMarker("abc123", "tree456", ["go-build=0"], "2026-12-29T00:00:00.000Z");
	assert.equal(m.commit, "abc123");
	assert.equal(m.tree, "tree456");
	assert.deepEqual(m.lines, ["go-build=0"]);
	assert.equal(m.at, "2026-12-29T00:00:00.000Z");
});

test("표식은 같은 커밋·트리에서만 유효", () => {
	const m = buildMarker("abc123", "tree456", [], "2026-12-29T00:00:00.000Z");
	assert.equal(markerValid(m, "abc123", "tree456"), true);
	assert.equal(markerValid(m, "other999", "tree456"), false);
	assert.equal(markerValid(m, "abc123", "othertree"), false);
	assert.equal(markerValid(null, "abc123", "tree456"), false);
});