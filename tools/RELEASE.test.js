// RELEASE.js 사전 확인 논리 시험 (지시 119 결정 6).
// 실제 git·gh·go를 부르지 않는다 — 순수 함수만 검사한다.
// 실행: node --test tools/RELEASE.test.js

import { test } from "node:test";
import assert from "node:assert/strict";

import { preflight, releaseSteps } from "./RELEASE.js";

const GOOD = {
	branch: "feature/20261229-release-gate-tool",
	porcelain: "",
	marker: { commit: "abc123", tree: "tree456", lines: [], at: "2026-12-29T00:00:00.000Z" },
	headCommit: "abc123",
	headTree: "tree456",
	hooksOut: "global\tgithub-email-guard\n",
	tag: "v0.138",
	tagExists: false,
};

const codes = (errs) => errs.map((e) => e.code);

test("모든 조건이 맞으면 사전 확인은 빈 배열", () => {
	assert.deepEqual(preflight(GOOD), []);
});

test("표식이 없으면 거부 — '관문을 먼저 돌려라'", () => {
	const errs = preflight({ ...GOOD, marker: null });
	assert.deepEqual(codes(errs), ["no-marker"]);
	assert.ok(errs[0].msg.includes("RELEASE-GATE"));
});

test("표식의 커밋 해시가 HEAD와 다르면 거부", () => {
	const errs = preflight({ ...GOOD, headCommit: "zzz999" });
	assert.deepEqual(codes(errs), ["marker-commit"]);
	assert.ok(errs[0].msg.includes("관문"));
});

test("표식의 트리 해시가 현재 트리와 다르면 거부", () => {
	const errs = preflight({ ...GOOD, headTree: "zzz999" });
	assert.deepEqual(codes(errs), ["marker-tree"]);
});

test("브랜치가 feature/ 로 시작하지 않으면 거부", () => {
	for (const branch of ["develop", "main", "hotfix/x", ""]) {
		const errs = preflight({ ...GOOD, branch });
		assert.ok(codes(errs).includes("branch"), `브랜치 ${branch || "(빈 값)"} 는 거부해야 한다`);
	}
});

test("작업 폴더가 더러우면 거부", () => {
	const errs = preflight({ ...GOOD, porcelain: " M AGENTS.md\n" });
	assert.deepEqual(codes(errs), ["dirty"]);
});

test("github-email-guard 훅이 없으면 거부", () => {
	const errs = preflight({ ...GOOD, hooksOut: "global\tsome-other-hook\n" });
	assert.deepEqual(codes(errs), ["hooks"]);
});

test("태그가 이미 있으면 거부", () => {
	const errs = preflight({ ...GOOD, tagExists: true });
	assert.deepEqual(codes(errs), ["tag-exists"]);
	assert.ok(errs[0].msg.includes("v0.138"));
});

test("여러 항목이 어긋나면 전부 보고한다", () => {
	const errs = preflight({ ...GOOD, branch: "develop", marker: null, tagExists: true });
	assert.deepEqual(codes(errs), ["branch", "no-marker", "tag-exists"]);
});

// ── 릴리스 단계 ──

test("단계는 push → PR(develop) → squash 머지 → PR(main) → merge 머지 → 태그 → 푸시 → 복귀 순서", () => {
	const steps = releaseSteps({ branch: "feature/x", tag: "v9.9", title: "제목" });
	const labels = steps.map((s) => s.label);
	assert.deepEqual(labels, [
		"push feature",
		"PR → develop",
		"머지 → develop (squash)",
		"PR → main",
		"머지 → main (merge commit)",
		"switch main",
		"pull main",
		"태그",
		"push 태그",
		"switch develop",
		"pull develop",
	]);
});

test("금지 플래그를 어느 단계에도 쓰지 않는다", () => {
	const banned = ["--force", "--admin", "--no-verify", "--delete-branch"];
	for (const s of releaseSteps({ branch: "feature/x", tag: "v9.9", title: "제목" })) {
		for (const arg of s.args) {
			assert.ok(!banned.includes(arg), `${s.label} 에 금지 플래그 ${arg} 가 있다`);
		}
		assert.ok(!s.args.includes("--delete"), `${s.label} 에 브랜치 삭제가 있다`);
	}
});