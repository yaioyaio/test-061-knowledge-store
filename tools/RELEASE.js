#!/usr/bin/env node
// RELEASE.js — 릴리스 실행기 (지시 119 D-105)
// RELEASE-GATE.js 통과 표식이 있어야만 동작한다 — 관문을 대신 돌리지 않는다.
// 사전 확인(브랜치·깨끗한 폴더·표식·훅·태그 없음)을 모두 통과한 뒤에만
// push → PR → 머지 → 태그를 진행한다. 하나라도 어긋나면 그 자리에서 멈추고
// 종료 코드 1 — 아무것도 되돌리지 않는다 (이미 한 단계는 그대로 두고
// 어디서 멈췄는지 출력한다).
// 금지 플래그(--force, --admin, --no-verify, --delete-branch)를 쓰지 않고
// 브랜치를 지우지 않는다.
// 사용법: node tools/RELEASE.js <태그 이름> <커밋 제목> [--dry-run]

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");

// 표식 파일 경로 — RELEASE-GATE.js 와 같은 위치.
export function markerPath() {
	return join(process.env.HOME, ".cache", "knowledge-studio-gate", "gate-pass.json");
}

// 표식 파일 읽기 — 없거나 깨졌으면 null.
export function readMarker() {
	try {
		return JSON.parse(readFileSync(markerPath(), "utf8"));
	} catch {
		return null;
	}
}

// 사전 확인 — 어긋난 항목들을 배열로 반환. 비어 있으면 전부 통과.
// 각 항목은 {code, msg} — code 는 멈춘 자리 표시용.
// 시험이 실제 git·gh·go를 부르지 않게 태그 유무는 부울로 받아 온다.
export function preflight({ branch, porcelain, marker, headCommit, headTree, hooksOut, tag, tagExists }) {
	const errs = [];
	if (!branch.startsWith("feature/")) {
		errs.push({ code: "branch", msg: `현재 브랜치가 feature/ 로 시작하지 않음: ${branch}` });
	}
	if (porcelain.trim().length > 0) {
		errs.push({ code: "dirty", msg: "작업 폴더가 깨끗하지 않음 — 커밋하지 않은 변경 있음" });
	}
	if (!marker) {
		errs.push({ code: "no-marker", msg: "통과 표식 없음 — 'node tools/RELEASE-GATE.js' 를 먼저 돌려라" });
	} else {
		if (marker.commit !== headCommit) {
			errs.push({ code: "marker-commit", msg: `표식의 커밋(${marker.commit})이 HEAD(${headCommit})와 다름 — 관문을 먼저 돌려라` });
		}
		if (marker.tree !== headTree) {
			errs.push({ code: "marker-tree", msg: `표식의 트리 해시(${marker.tree})가 현재 트리(${headTree})와 다름 — 관문을 먼저 돌려라` });
		}
	}
	if (!hooksOut.includes("github-email-guard")) {
		errs.push({ code: "hooks", msg: "github-email-guard 훅이 pre-push 에 없음" });
	}
	if (tagExists) {
		errs.push({ code: "tag-exists", msg: `태그가 이미 있음: ${tag}` });
	}
	return errs;
}

// 릴리스 단계 목록 — 각 단계는 {label, cmd, args}.
export function releaseSteps({ branch, tag, title }) {
	return [
		{ label: "push feature", cmd: "git", args: ["push", "-u", "origin", branch] },
		{ label: "PR → develop", cmd: "gh", args: ["pr", "create", "--base", "develop", "--head", branch, "--title", title, "--body", title] },
		{ label: "머지 → develop (squash)", cmd: "gh", args: ["pr", "merge", "--squash", "--head", branch] },
		{ label: "PR → main", cmd: "gh", args: ["pr", "create", "--base", "main", "--head", "develop", "--title", `릴리스 ${tag}`, "--body", `릴리스 ${tag}`] },
		{ label: "머지 → main (merge commit)", cmd: "gh", args: ["pr", "merge", "--merge", "--head", "develop"] },
		{ label: "switch main", cmd: "git", args: ["switch", "main"] },
		{ label: "pull main", cmd: "git", args: ["pull", "--ff-only"] },
		{ label: "태그", cmd: "git", args: ["tag", tag] },
		{ label: "push 태그", cmd: "git", args: ["push", "origin", tag] },
		{ label: "switch develop", cmd: "git", args: ["switch", "develop"] },
		{ label: "pull develop", cmd: "git", args: ["pull", "--ff-only"] },
	];
}

function git(args) {
	return spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" });
}

function run(label, cmd, args) {
	console.log(`▶ ${label}: ${cmd} ${args.join(" ")}`);
	const r = spawnSync(cmd, args, { cwd: repoRoot, stdio: "inherit" });
	if (r.status !== 0) {
		console.error(`✗ ${label} 실패 (종료 코드 ${r.status}) — 여기서 멈춘다. 아무것도 되돌리지 않았다.`);
		process.exit(1);
	}
}

function main() {
	const [, , tag, title, dryRunFlag] = process.argv;
	if (!tag || !title) {
		console.error("사용법: node tools/RELEASE.js <태그 이름> <커밋 제목> [--dry-run]");
		process.exit(1);
	}
	const dryRun = dryRunFlag === "--dry-run";

	const branch = git(["branch", "--show-current"]).stdout.trim();
	const porcelain = git(["status", "--porcelain"]).stdout;
	const headCommit = git(["rev-parse", "HEAD"]).stdout.trim();
	const headTree = git(["rev-parse", "HEAD^{tree}"]).stdout.trim();
	const marker = readMarker();
	const hooksOut = git(["hook", "list", "--show-scope", "pre-push"]).stdout;
	// 태그 유무 — 로컬·원격 모두 확인한다 (원격은 push 전에 알 수 있으면 좋다).
	const tagLocal = git(["rev-parse", "-q", "--verify", `refs/tags/${tag}`]).status === 0;
	const tagRemote = git(["ls-remote", "--tags", "--exit-code", "origin", `refs/tags/${tag}`]).status === 0;

	const errs = preflight({ branch, porcelain, marker, headCommit, headTree, hooksOut, tag, tagExists: tagLocal || tagRemote });
	if (errs.length > 0) {
		console.error("사전 확인 실패 — 릴리스를 진행하지 않는다:");
		for (const e of errs) console.error(`  [${e.code}] ${e.msg}`);
		process.exit(1);
	}
	console.log("사전 확인 통과.");

	if (dryRun) {
		console.log("\n[dry-run] 아래 명령을 실행할 예정 (실행하지 않음):");
		for (const s of releaseSteps({ branch, tag, title })) {
			console.log(`  ${s.label}: ${s.cmd} ${s.args.join(" ")}`);
		}
		process.exit(0);
	}

	for (const s of releaseSteps({ branch, tag, title })) {
		run(s.label, s.cmd, s.args);
	}

	// 마지막 상태 출력.
	const devLog = git(["log", "develop", "--oneline", "-1"]).stdout.trim();
	const mainLog = git(["log", "main", "--oneline", "-1"]).stdout.trim();
	const tagLog = git(["log", "-1", "--oneline", tag]).stdout.trim();
	console.log("\n릴리스 완료:");
	console.log(`  develop: ${devLog}`);
	console.log(`  main:    ${mainLog}`);
	console.log(`  ${tag}: ${tagLog}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	main();
}