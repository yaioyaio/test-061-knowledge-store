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
import { readFileSync } from "node:fs";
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

// 릴리스 단계 라벨 — 시험에서 순서 확인용 (지시 119 결정 6).
export const RELEASE_STEP_LABELS = [
	"push feature",
	"PR → develop (생성)",
	"머지 → develop (squash)",
	"PR → main (생성)",
	"머지 → main (merge commit)",
	"switch main",
	"pull main",
	"태그",
	"push 태그",
	"switch develop",
	"pull develop",
];

function git(args) {
	return spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" });
}

// PR 생성 후 번호를 뽑아낸다 — "https://.../pull/123" 에서 숫자만.
function prNumber(output) {
	const m = output.match(/\/pull\/(\d+)/);
	return m ? m[1] : null;
}

function run(label, cmd, args, capture, allowFail) {
	console.log(`▶ ${label}: ${cmd} ${args.join(" ")}`);
	const opts = capture
		? { cwd: repoRoot, encoding: "utf8" }
		: { cwd: repoRoot, stdio: "inherit" };
	const r = spawnSync(cmd, args, opts);
	if (r.status !== 0) {
		if (allowFail) {
			// 이미 있는 PR 등 — 실패해도 계속한다. 출력에서 번호를 뽑는다.
			return (r.stdout ?? "") + (r.stderr ?? "");
		}
		console.error(`✗ ${label} 실패 (종료 코드 ${r.status}) — 여기서 멈춘다. 아무것도 되돌리지 않았다.`);
		if (r.stderr) console.error(r.stderr);
		process.exit(1);
	}
	return r.stdout ?? "";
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
	// 태그 유무 — 로컬·원격 모두 확인한다.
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
		console.log("\n[dry-run] 아래 단계를 실행할 예정 (실행하지 않음):");
		console.log("  1. git push -u origin " + branch);
		console.log("  2. gh pr create --base develop --head " + branch);
		console.log("  3. gh pr merge --squash (PR 번호는 2의 출력에서 추출)");
		console.log("  4. gh pr create --base main --head develop");
		console.log("  5. gh pr merge --merge (PR 번호는 4의 출력에서 추출)");
		console.log("  6. git switch main && git pull --ff-only");
		console.log("  7. git tag " + tag + " && git push origin " + tag);
		console.log("  8. git switch develop && git pull --ff-only");
		process.exit(0);
	}

	// 1. 푸시
	run("push feature", "git", ["push", "-u", "origin", branch]);

	// 2. PR → develop — 이미 있으면 그 번호를 쓴다.
	const pr1Out = run("PR → develop (생성)", "gh", [
		"pr", "create", "--base", "develop", "--head", branch,
		"--title", title, "--body", title,
	], true, true);
	const pr1 = prNumber(pr1Out);
	if (!pr1) {
		console.error("✗ PR 번호를 뽑지 못함 — 출력: " + pr1Out);
		process.exit(1);
	}
	console.log("  PR #" + pr1);

	// 3. 머지 → develop (squash)
	run("머지 → develop (squash)", "gh", ["pr", "merge", pr1, "--squash"]);

	// 4. PR → main — 이미 있으면 그 번호를 쓴다.
	const pr2Out = run("PR → main (생성)", "gh", [
		"pr", "create", "--base", "main", "--head", "develop",
		"--title", `릴리스 ${tag}`, "--body", `릴리스 ${tag}`,
	], true, true);
	const pr2 = prNumber(pr2Out);
	if (!pr2) {
		console.error("✗ PR 번호를 뽑지 못함 — 출력: " + pr2Out);
		process.exit(1);
	}
	console.log("  PR #" + pr2);

	// 5. 머지 → main (merge commit)
	run("머지 → main (merge commit)", "gh", ["pr", "merge", pr2, "--merge"]);

	// 6. main 으로 가서 최신화
	run("switch main", "git", ["switch", "main"]);
	run("pull main", "git", ["pull", "--ff-only"]);

	// 7. 태그
	run("태그", "git", ["tag", tag]);
	run("push 태그", "git", ["push", "origin", tag]);

	// 8. develop 으로 복귀
	run("switch develop", "git", ["switch", "develop"]);
	run("pull develop", "git", ["pull", "--ff-only"]);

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