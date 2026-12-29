#!/usr/bin/env node
// 지시 132 B-1 — 관문 검사 수를 적은 곳과 실제 목록이 같은지 본다.
//
// 왜 이 시험이 필요한가: 관문에 검사를 하나 더할 때마다 주석·문서의 숫자를
// 손으로 고쳐 왔다. 한 곳이라도 놓치면 어긋난 채로 남고 그 어긋남을 잡을
// 데가 없다. 실제 목록의 길이를 읽어 숫자를 적은 곳 전부랑 대조한다.
//
// 숫자를 적지 않은 파일은 대조하지 않는다 — 없는 숫자를 강제하지 않는다.
// 검사 목록·순서·명령은 바꾸지 않는다.
//
// 낱말 단위로 나눈다: 한 줄에서 숫자+‘개’ 낱말과 ‘검사’ 낱말이 같이 나오면
// 그 숫자를 검사 수로 본다. 정규식으로 낱말 사이를 이어 붙이면 한글이
// 갈려서 못 찾는 일이 있어 그렇게 하지 않는다.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { checkList } from "./RELEASE-GATE.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);

// 실제 검사 개수 — 목록을 부러 세는 것이 아니라 도구가 돌려주는 목록의 길이.
const 실제개수 = checkList().length;

// 검사 수를 적은 곳.
const 숫자를적은곳 = [
	["RELEASE-GATE.js", join(HERE, "RELEASE-GATE.js")],
	["AGENTS.md", join(ROOT, "AGENTS.md")],
	["코딩 규칙 문서", join(ROOT, "docs/KNOWLEDGE-STUDIO-CODING-STANDARDS.md")],
];

// 한 줄에서 검사 수로 쓸 숫자를 뽑는다. 조건: '검사'가 그 줄에 있고, 그
// 숫자가 '개' 바로 뒤(옵션 '의'와 공백)에 오거나 '검사' 바로 앞에 온다.
// 즉 숫자가 검사 낱말에 붙어 있어야 검사 수다 — "검수 연산 3개" 처럼 관련
// 없는 숫자는 세지 않는다.
function 검사수숫자(줄) {
	const 나온 = [];
	let 위 = 0;
	while (위 < 줄.length) {
		const 개위 = 줄.indexOf("개", 위);
		if (개위 < 1) break;
		let 숫자위 = 개위 - 1;
		while (숫자위 >= 0 && 줄[숫자위] >= "0" && 줄[숫자위] <= "9") 숫자위--;
		if (숫자위 === 개위 - 1) {
			위 = 개위 + 1;
			continue;
		}
		const 숫자문자 = 줄.slice(숫자위 + 1, 개위);
		// '개' 뒤로 이어지는 낱말
		let 뒤 = 개위 + 1;
		while (뒤 < 줄.length && (줄[뒤] === " " || 줄[뒤] === "의")) 뒤++;
		const 뒤문자 = 줄.slice(뒤, 뒤 + 3);
		// '개 검사'·'개의 검사'·… 'NNN개' 앞에는 검사 어간이 오지 않는다.
		const 앞문자 = 줄.slice(Math.max(0, 숫자위 - 3), 숫자위 + 1);
		if (뒤문자.startsWith("검사") || 앞문자.includes("검사")) {
			나온.push(Number(숫자문자));
		}
		위 = 개위 + 1;
	}
	return 나온;
}

test("관문 검사 수를 적은 곳의 숫자가 실제 목록 길이와 같다", () => {
	assert.ok(실제개수 > 0, "관문에 등록된 검사가 없다");

	const 어긋난 = [];
	let 찾은숫자 = 0;
	for (const [이름, 파일] of 숫자를적은곳) {
		const 본문 = readFileSync(파일, "utf8");
		for (const 줄 of 본문.split("\n")) {
			for (const 적힌숫자 of 검사수숫자(줄)) {
				찾은숫자++;
				if (적힌숫자 !== 실제개수) {
					어긋난.push(`${이름}: ${적힌숫자}개 (실제 ${실제개수}개)`);
				}
			}
		}
	}

	// 대조할 숫자를 하나도 못 찾으면 이 시험은 아무것도 보증하지 않는다.
	assert.ok(찾은숫자 > 0, "관문 검사 수를 적은 곳을 찾지 못했다 — 대조 대상이 비었다");
	assert.deepEqual(
		어긋난,
		[],
		`관문 검사 수를 적은 곳과 실제 목록이 다릅니다 — ${어긋난.join(", ")}`,
	);
});
