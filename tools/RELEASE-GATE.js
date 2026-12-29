#!/usr/bin/env node
// RELEASE-GATE.js — 릴리스 관문 (지시 119 D-105)
// 릴리스 전에 돌려야 하는 검사를 정해진 순서로 하나씩 실행한다.
// 검사 수는 여기에 적지 않는다 — 실제 목록의 길이를 읽는 시험이 대조한다
// (RELEASE-GATE-count.test.js, 지시 132). 손으로 세어 적으면 검사를 더
// 때마다 어긋나므로 숫자를 쓰지 않는다.
// 관문은 '커밋된 상태'만 검사한다 — 시작할 때 작업 폴더가 더러우면 아무것도
// 돌리지 않고 종료 코드 2, 끝날 때 다시 확인해 검사 도중 추적 파일이 바뀌었으면
// (문서 도구가 변환 HTML을 다시 써서 차이가 나는 경우 포함) 실패로 판정한다.
// 전부 0이면 통과 표식을 사용자 캐시 폴더에 쓴다 (RELEASE.js 가 그 표식을 확인한다).
// 하나라도 0이 아니면 표식을 쓰지 않고(있던 것은 지운다) 종료 코드 1 —
// 그래도 나머지 검사는 끝까지 돌린다 (무엇이 깨졌는지 다 보이게).
// Node 표준 모듈만 쓴다 — 새 의존성 없음.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const repoRoot = join(__dirname, "..");
export const serverDir = join(repoRoot, "server");
export const ingestDir = join(repoRoot, "ingest");

// 린트 경고 한도 — 4를 넘으면 실패 (지시 119, 기존 관문 규칙과 같음).
export const LINT_WARNING_LIMIT = 4;

// 검사 하나가 끝난 뒤 출력을 파일에 남길때 쓰는 최대 버퍼.
const MAX_BUFFER = 128 * 1024 * 1024;
// 검사 한 개의 시간 상한 (초과하면 실패로 본다).
const CHECK_TIMEOUT_MS = 15 * 60 * 1000;

// ── 순수 함수 (판정 논리 — 시험이 실제 git·go를 부르지 않게 여기서 검사한다) ──

// porcelain 출력이 비어 있지 않으면 '더러운 작업 폴더'.
export function isDirty(porcelain) {
	return (porcelain ?? "").trim().length > 0;
}

// 결과 목록 + 마지막 cleanliness → 관문 판정.
// 모든 검사의 종료 코드가 0이고 마지막에 작업 폴더가 깨끗해야 통과다.
export function decideGate(results, finalClean) {
	const failed = results.filter((r) => r.exit !== 0);
	return { ok: failed.length === 0 && finalClean, failed };
}

// 린트 출력에서 오류·경고 수를 파싱한다. 요약 줄이 없으면 null.
export function parseLintWarnings(text) {
	const m = (text ?? "").match(/(\d+)\s+errors?,\s+(\d+)\s+warnings?/);
	if (!m) return null;
	return { errors: Number(m[1]), warnings: Number(m[2]) };
}

// 린트 판정: 종료 코드가 0이 아니면 그 값, 0이어도 경고 수를 못 읽으면 실패
// (게이트를 느슨하게 하지 않는다), 경고 수가 한도를 넘으면 1.
export function lintOutcome(spawnExit, text) {
	if (spawnExit !== 0) return spawnExit;
	const w = parseLintWarnings(text);
	if (!w) return 1;
	return w.warnings > LINT_WARNING_LIMIT ? 1 : 0;
}

// 접속 문자열(scheme://…@ 안의 자격 증명)을 가린다 — 보고에 붙이기 전.
export function maskSecrets(text) {
	return (text ?? "").replace(
		/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^\/\s@]*@)/g,
		"$1***@",
	);
}

// 텍스트의 마지막 n줄.
export function lastLines(text, n) {
	const lines = (text ?? "").split("\n");
	return lines.slice(Math.max(0, lines.length - n));
}

// 통과 표식 내용 — 검사한 커밋 해시, 그 트리 해시, 검사 결과 줄들, 시각.
export function buildMarker(commit, tree, lines, at) {
	return { commit, tree, lines, at };
}

// 표식이 이 커밋·트리에 대한 통과인지.
export function markerValid(marker, commit, tree) {
	return Boolean(marker) && marker.commit === commit && marker.tree === tree;
}

// 표식 파일 경로 — 사용자 캐시 폴더 (운영체제 임시 폴더가 아니다).
export function markerPath() {
	return join(homedir(), ".cache", "knowledge-studio-gate", "gate-pass.json");
}

// ── 검사 목록 (지시 119 D-105 의 순서 그대로) ──

export function checkList() {
	const list = [];
	const push = (name, cwd, cmd, args) => list.push({ name, cwd, cmd, args });
	push("go-build", serverDir, "go", ["build", "./..."]);
	push("go-vet", serverDir, "go", ["vet", "./..."]);
	push("gofmt", serverDir, "gofmt", ["-l", "."]);
	for (let i = 1; i <= 10; i++) {
		push(`go-test-${i}`, serverDir, "go", ["test", "-count=1", "./..."]);
	}
	push("check-doc-chars", repoRoot, "node", ["tools/CHECK-DOC-CHARS.js"]);
	push("check-schema-doc", repoRoot, "node", ["tools/CHECK-SCHEMA-DOC.js"]);
	push("build-docs", repoRoot, "node", ["tools/BUILD-DOCS.js"]);
	push("build-mockup-html", repoRoot, "node", ["tools/BUILD-MOCKUP-HTML.js"]);
	push("verify-consumer-layout", repoRoot, "node", ["tools/VERIFY-CONSUMER-LAYOUT.js"]);
	push("check-links", repoRoot, "node", ["tools/CHECK-LINKS.js"]);
	push("check-doc-versions", repoRoot, "node", ["tools/CHECK-DOC-VERSIONS.js"]);
	push("check-mockup-ui", repoRoot, "node", ["tools/CHECK-MOCKUP-UI.js", "--strict-shell"]);
	push("web-test", repoRoot, "pnpm", ["--filter", "web", "test"]);
	push("web-typecheck", repoRoot, "pnpm", ["--filter", "web", "typecheck"]);
	push("web-lint", repoRoot, "pnpm", ["--filter", "web", "lint"]);
	push("pytest", ingestDir, "python3", ["-m", "pytest", "-q"]);
	push("mypy", ingestDir, "python3", ["-m", "mypy", "studio_ingest"]);
	// 관문 도구 자신의 시험 — 목록의 마지막 줄 (지시 119 결정 6).
	// 디렉토리를 직접 넘기면 모듈 해석 오류가 나므로 glob 패턴으로 넘긴다.
	push("tools-test", repoRoot, "node", ["--test", "tools/*.test.js"]);
	return list;
}

// gofmt 는 종료 코드가 아니라 출력 줄 수가 기준이다 (줄 수 = 미서식 파일 수).
function gofmtExit(out) {
	return out.split("\n").filter((l) => l.trim().length > 0).length;
}

// ── 실행 ──

function git(args) {
	return spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" });
}

function main() {
	// 시작 확인 — 커밋하지 않은 변경이 있으면 아무것도 돌리지 않는다.
	const before = git(["status", "--porcelain"]);
	if (before.status !== 0) {
		console.error("git status 실패:", before.stderr);
		process.exit(2);
	}
	if (isDirty(before.stdout)) {
		console.error("커밋하지 않은 변경이 있다 — 관문은 커밋된 상태만 검사한다.");
		console.error(before.stdout);
		process.exit(2);
	}

	const commit = git(["rev-parse", "HEAD"]).stdout.trim();
	const tree = git(["rev-parse", "HEAD^{tree}"]).stdout.trim();

	// 실행마다 새로 만드는 출력 폴더 — 운영체제 임시 폴더 아래, 지우지 않는다.
	const runDir = mkdtempSync(join(tmpdir(), "release-gate-"));
	const results = [];

	for (const [idx, c] of checkList().entries()) {
		const file = join(runDir, `${String(idx + 1).padStart(2, "0")}-${c.name}.txt`);
		const res = spawnSync(c.cmd, c.args, {
			cwd: c.cwd,
			encoding: "utf8",
			timeout: CHECK_TIMEOUT_MS,
			maxBuffer: MAX_BUFFER,
		});
		const out = `${res.stdout ?? ""}${res.stderr ?? ""}`;
		let exit = res.status === null ? 1 : res.status;
		if (c.name === "gofmt") exit = gofmtExit(out);
		if (c.name === "web-lint") exit = lintOutcome(res.status === null ? 1 : res.status, out);
		writeFileSync(file, out);
		results.push({ name: c.name, exit, file });
		console.log(`${c.name}=${exit}`);
	}

	// 끝 확인 — 검사 도중 추적 파일이 바뀌었으면 변환 결과가 커밋되지 않은 것이다.
	const after = git(["status", "--porcelain"]);
	const finalClean = after.status === 0 && !isDirty(after.stdout);
	if (!finalClean) {
		console.error("검사 도중 추적 파일이 바뀌었다 — 변환 결과가 커밋돼 있지 않다.");
	}

	const { ok, failed } = decideGate(results, finalClean);
	const marker = markerPath();
	if (ok) {
		const lines = results.map((r) => `${r.name}=${r.exit}`);
		mkdirSync(dirname(marker), { recursive: true });
		writeFileSync(
			marker,
			JSON.stringify(buildMarker(commit, tree, lines, new Date().toISOString()), null, 2) + "\n",
		);
	} else {
		// 실패하면 그 커밋의 표식을 쓰지 않는다 — 있던 것은 지운다.
		if (existsSync(marker)) rmSync(marker);
		for (const f of failed) {
			console.error(`\n── 실패: ${f.name} — 출력 끝 40줄 (접속 문자열 가림) ──`);
			const text = maskSecrets(readFileSync(f.file, "utf8"));
			console.error(lastLines(text, 40).join("\n"));
		}
	}

	console.log(runDir.split("/").pop());
	console.log(ok ? "판정: 통과" : "판정: 실패");
	process.exit(ok ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	main();
}