// VERIFY-SCHEMA.js 의 문서 추출 논리 시험 (지시 134).
// 실제 psql·DB 를 부르지 않는다 — 순수 함수만 검사한다.
// 실행: node --test tools/VERIFY-SCHEMA.test.js
//
// 왜 이 시험이 필요한가: 예전 정규식이 숫자도 이름으로 받아들여 문서의 서술
// 문구 "이름 붙은 CONSTRAINT 54개"에서 '54' 를 제약 이름으로 집어넣었다.
// 그 결과 실제 DB 에 없는 이름으로 "누락"이 나와 도구가 종료 코드 1 로 멈췄다.

import { test } from "node:test";
import assert from "node:assert/strict";

import { docConstraintNames } from "./VERIFY-SCHEMA.js";

test("서술 문구의 숫자는 제약 이름으로 잡지 않는다", () => {
	const 본문 = "인덱스 23개·이름 붙은 CONSTRAINT 54개 — 대조 도구와 문서가 같은 모습을 본다";
	assert.deepEqual(docConstraintNames(본문), []);
});

test("숫자가 괄호로 싸여 있어도 이름으로 잡지 않는다", () => {
	const 본문 = "스키마 대조 결과 차이는 0건(…이름 붙은 CONSTRAINT 54).";
	assert.deepEqual(docConstraintNames(본문), []);
});

test("실제 이름은 잡는다 — 이름 뒤 공백", () => {
	const 본문 = "CONSTRAINT bucket_name_len CHECK (char_length(bucket_name) <= 200)";
	assert.deepEqual(docConstraintNames(본문), ["bucket_name_len"]);
});

test("실제 이름은 잡는다 — 이름 뒤 괄호", () => {
	const 본문 = "CONSTRAINT backup_idem_key_unique (idempotency_key)";
	assert.deepEqual(docConstraintNames(본문), ["backup_idem_key_unique"]);
});

test("밑줄로 시작하는 이름도 잡는다", () => {
	const 본문 = "CONSTRAINT _leading CHECK (true)";
	assert.deepEqual(docConstraintNames(본문), ["_leading"]);
});

test("이름 뒤 숫자가 와도 그 이름은 잡는다", () => {
	const 본문 = "CONSTRAINT bucket_id_check REFERENCES bucket";
	assert.deepEqual(docConstraintNames(본문), ["bucket_id_check"]);
});

test("같은 이름이 두 번 나와도 한 번만 센다", () => {
	const 본문 = [
		"CONSTRAINT bucket_name_len CHECK (char_length(bucket_name) <= 200)",
		"",
		"CONSTRAINT bucket_name_len CHECK (char_length(bucket_name) <= 200)",
	].join("\n");
	assert.deepEqual(docConstraintNames(본문), ["bucket_name_len"]);
});

test("서술 문구와 실제 이름이 섞이면 실제 이름만 남긴다", () => {
	const 본문 = [
		"# 스키마",
		"",
		"CONSTRAINT bucket_name_len CHECK (char_length(bucket_name) <= 200)",
		"",
		"변경 이력 — 이름 붙은 CONSTRAINT 54개",
	].join("\n");
	assert.deepEqual(docConstraintNames(본문), ["bucket_name_len"]);
});

test("제약 문구가 없으면 빈 목록", () => {
	assert.deepEqual(docConstraintNames("이 문서에는 제약 문구가 없다"), []);
});
