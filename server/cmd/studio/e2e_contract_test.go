// 계약 테스트 (지시 66 H4) — 통합 테스트가 부른 2xx JSON 응답을 openapi 스키마로 검사한다.
//
// 원리: 하네스 클라이언트가 호출마다 (메서드, 경로, 상태, 본문)을 기록하고,
// 각 흐름 테스트의 정리 단계가 그 기록을 넘겨 스키마와 대조한다.
// 검사는 표준 라이브러리만 쓴다 (지시 H3).
//
// 규칙 (지시 H4):
//   - 2xx이고 본문이 있고 JSON인 응답만 검사한다 (204·텍스트 본문은 제외).
//   - 연산(메서드+경로 패턴)에 2xx JSON 스키마가 없으면 실패한다.
//   - 실패 형식 "메서드 경로: 필드 경로 — 사유", 값 원문은 80자로 자른다.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strings"
	"sync"
	"testing"
)

// ── 호출 기록 모음 ──────────────────────────────────────────────────────────

// e2eGlobalCalls는 전역 기록 모음 — 각 흐름 테스트의 정리가 여기에 모은다.
// 통합 테스트는 병렬로 돌리지 않으므로(t.Parallel 미사용) 락은 안전장치다.
var e2eGlobalCalls struct {
	mu    sync.Mutex
	calls []e2eCall
}

// mergeE2ECalls는 env의 기록을 전역 모음에 합친다.
func mergeE2ECalls(env *e2eEnv) {
	if env == nil || env.calls == nil {
		return
	}
	e2eGlobalCalls.mu.Lock()
	defer e2eGlobalCalls.mu.Unlock()
	e2eGlobalCalls.calls = append(e2eGlobalCalls.calls, env.calls.calls...)
}

// ── openapi 문서 로딩 ──────────────────────────────────────────────────────

// e2eOpenAPIDoc은 계약 검사가 쓰는 openapi 문서의 일부다.
type e2eOpenAPIDoc struct {
	Paths map[string]map[string]struct {
		Responses map[string]struct {
			Content map[string]struct {
				Schema json.RawMessage `json:"schema"`
			} `json:"content"`
		} `json:"responses"`
	} `json:"paths"`
	Components struct {
		Schemas map[string]json.RawMessage `json:"schemas"`
	} `json:"components"`
}

// e2eOpenAPILoad는 openapi.json을 읽어 문서를 돌려준다.
func e2eOpenAPILoad(t *testing.T) e2eOpenAPIDoc {
	t.Helper()
	data, err := os.ReadFile("../../internal/openapi/openapi.json")
	if err != nil {
		t.Fatalf("openapi.json 읽기 실패: %v", err)
	}
	var doc e2eOpenAPIDoc
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("openapi.json 파싱 실패: %v", err)
	}
	return doc
}

// ── 경로 패턴 매칭 ──────────────────────────────────────────────────────────

// e2eMatchPattern은 요청 경로를 openapi 경로 패턴으로 매칭한다.
// 규칙: 쿼리스트링 제거 → /api/v1 접두사 제거 → 후행 슬래시 정규화 →
// 세그먼트 수 동일 + 리터럴 세그먼트 일치 + 리터럴이 많은 패턴 우선
// (/tags/recalculate가 /tags/{tagId}에 매칭되는 것을 막는다).
func e2eMatchPattern(path string, patterns []string) string {
	path = strings.SplitN(path, "?", 2)[0]
	path = strings.TrimPrefix(path, "/api/v1")
	if path == "" || path == "/" {
		return "/"
	}
	segs := strings.Split(strings.Trim(path, "/"), "/")

	best := ""
	bestLiterals := -1
	for _, pattern := range patterns {
		p := strings.Trim(pattern, "/")
		if p == "" {
			if len(segs) == 0 {
				return "/"
			}
			continue
		}
		psegs := strings.Split(p, "/")
		if len(psegs) != len(segs) {
			continue
		}
		literals := 0
		ok := true
		for i := range psegs {
			if strings.HasPrefix(psegs[i], "{") && strings.HasSuffix(psegs[i], "}") {
				continue
			}
			if psegs[i] != segs[i] {
				ok = false
				break
			}
			literals++
		}
		if ok && literals > bestLiterals {
			best = pattern
			bestLiterals = literals
		}
	}
	return best
}

// e2ePatterns는 문서의 경로 목록을 뽑는다.
func e2ePatterns(doc e2eOpenAPIDoc) []string {
	out := make([]string, 0, len(doc.Paths))
	for p := range doc.Paths {
		out = append(out, p)
	}
	sort.Strings(out)
	return out
}

// e2eFindSchema는 연산(메서드+경로 패턴)의 첫 2xx JSON 스키마를 찾는다.
func e2eFindSchema(doc e2eOpenAPIDoc, method, pattern string) (json.RawMessage, bool) {
	methods, ok := doc.Paths[pattern]
	if !ok {
		return nil, false
	}
	spec, ok := methods[strings.ToLower(method)]
	if !ok {
		return nil, false
	}
	// 상태 코드는 오름차순으로 세어 결정적으로 고른다.
	codes := make([]string, 0, len(spec.Responses))
	for code := range spec.Responses {
		codes = append(codes, code)
	}
	sort.Strings(codes)
	for _, code := range codes {
		if !strings.HasPrefix(code, "2") {
			continue
		}
		content, ok := spec.Responses[code].Content["application/json"]
		if ok && len(content.Schema) > 0 {
			return content.Schema, true
		}
	}
	return nil, false
}

// ── 문서에 없는 응답 코드 (지시 70 D-56 (다)·(라)) ──────────────────────────

// e2eStrictPatterns는 문서에 없는 응답 코드를 받으면 실패시키는 연산이다.
// 그 외 연산은 목록으로만 남긴다(t.Logf) — 이번 목적은 목록 파악이다.
// 검수 연산은 reviewhandler 실측 코드를 openapi에 넣었으므로 여기서 막는다.
var e2eStrictPatterns = map[string]bool{
	"/review/items/{gid}/approve": true,
	"/review/items/{gid}/edit":    true,
	"/review/items/{gid}/reject":  true,
}

// e2eUndocumentedCodes는 받은 (메서드, 경로 패턴, 상태 코드) 중 openapi 응답 표에
// 없는 코드를 모아 정렬해 돌려준다. 항목 형식: "메서드 경로 코드 (받은 횟수회)".
func e2eUndocumentedCodes(doc e2eOpenAPIDoc, recorded []e2eCall) []string {
	seen := map[string]int{}
	for _, c := range recorded {
		pattern := e2eMatchPattern(c.Path, e2ePatterns(doc))
		if pattern == "" {
			continue // openapi에 없는 경로는 어차피 계약 대상이 아니다.
		}
		method := strings.ToUpper(c.Method)
		key := method + " " + pattern + " " + fmt.Sprint(c.Status)
		seen[key]++
	}

	out := make([]string, 0, len(seen))
	for key, n := range seen {
		fields := strings.Split(key, " ")
		method, pattern, code := fields[0], fields[1], fields[2]

		methods, ok := doc.Paths[pattern]
		if !ok {
			continue
		}
		spec, ok := methods[strings.ToLower(method)]
		if !ok {
			continue
		}
		if _, ok := spec.Responses[code]; ok {
			continue
		}
		out = append(out, fmt.Sprintf("%s %s %s (받은 횟수 %d회)", method, pattern, code, n))
	}
	sort.Strings(out)
	return out
}

// e2eCheckProblemBodies는 문서에 적힌 4xx·5xx 응답을 받은 본문을 problem 스키마로
// 검사한다. problem 스키마가 없으면 검사하지 않는다.
//
// 대상은 문서가 그 코드에 application/problem+json 본문을 적어 둔 응답뿐이다 —
// 일부 422는 문제 응답이 아니라 정해진 본문(예: 정리 미리보기)을 내보내므로
// 그 코드는 problem으로 검사하면 오히려 거짓 불일치가 난다.
// 실패 사유는 검수 연산이면 failures에, 그 외에는 목록으로 넘긴다.
func e2eCheckProblemBodies(
	doc e2eOpenAPIDoc,
	validator *schemaValidator,
	recorded []e2eCall,
) (failures []string, others []string) {
	problemSchema, ok := doc.Components.Schemas["Problem"]
	if !ok {
		return nil, nil
	}
	patterns := e2ePatterns(doc)

	for _, c := range recorded {
		if c.Status < 400 {
			continue
		}
		if len(strings.TrimSpace(string(c.Body))) == 0 {
			continue
		}
		if !json.Valid(c.Body) {
			continue
		}
		pattern := e2eMatchPattern(c.Path, patterns)
		if pattern == "" {
			continue
		}
		method := strings.ToUpper(c.Method)
		label := fmt.Sprintf("%s %s %d", method, pattern, c.Status)

		// 문서가 이 코드에 problem+json 본문을 적었는지 먼저 본다.
		methods := doc.Paths[pattern]
		spec, ok := methods[strings.ToLower(method)]
		if !ok {
			continue
		}
		resp, ok := spec.Responses[fmt.Sprint(c.Status)]
		if !ok {
			continue // 문서에 없는 코드는 (다)가 집계한다.
		}
		if len(resp.Content["application/problem+json"].Schema) == 0 {
			continue // 문서가 problem 본문을 적지 않은 코드 — 검사하지 않는다.
		}

		var value any
		if err := json.Unmarshal(c.Body, &value); err != nil {
			others = append(others, label+": 본문 JSON 파싱 실패 — "+e2eClip(err.Error()))
			continue
		}
		for _, e := range validator.validate(problemSchema, value, "root") {
			line := label + ": " + e2eClip(e)
			if e2eStrictPatterns[pattern] {
				failures = append(failures, line)
			} else {
				others = append(others, line)
			}
		}
	}
	sort.Strings(failures)
	sort.Strings(others)
	return failures, others
}

// ── 계약 검사 ──────────────────────────────────────────────────────────────

// e2eCheckContract는 모인 호출의 2xx JSON 응답 전부를 openapi 스키마로 검사한다.
// 이 함수를 각 흐름 테스트의 정리 단계에서 부른다.
//
// 지시 70 D-56으로 두 가지를 더한다:
//   - (다) 문서 응답 표에 없는 (메서드, 경로, 상태 코드)를 집계해 정렬해 출력한다.
//     검수 연산 3개만 실패시키고 나머지는 목록으로 남긴다.
//   - (라) 문서에 적힌 4xx·5xx 응답 본문을 problem 스키마로 검사한다.
//     검수 연산 3개만 실패시키고 나머지는 목록으로 남긴다.
func e2eCheckContract(t *testing.T) {
	t.Helper()

	doc := e2eOpenAPILoad(t)
	validator := newSchemaValidator(doc.Components.Schemas)
	patterns := e2ePatterns(doc)

	e2eGlobalCalls.mu.Lock()
	recorded := append([]e2eCall(nil), e2eGlobalCalls.calls...)
	e2eGlobalCalls.mu.Unlock()

	// 연산(메서드+패턴)별로 모은다.
	type opKey struct{ method, pattern string }
	ops := map[opKey][]e2eCall{}
	for _, c := range recorded {
		pattern := e2eMatchPattern(c.Path, patterns)
		if pattern == "" {
			continue // openapi에 없는 경로는 계약 대상이 아니다.
		}
		k := opKey{strings.ToUpper(c.Method), pattern}
		ops[k] = append(ops[k], c)
	}

	// 연산 키를 정렬해 보고 순서를 안정적으로 만든다.
	keys := make([]string, 0, len(ops))
	for k := range ops {
		keys = append(keys, k.method+" "+k.pattern)
	}
	sort.Strings(keys)

	var failures []string
	checked := 0
	seenOps := 0

	// 지시 70 D-56 (다)·(라)의 집계 대상 — 아래에서 한 번만 부른다.
	undocumented := e2eUndocumentedCodes(doc, recorded)
	problemFailures, problemOthers := e2eCheckProblemBodies(doc, validator, recorded)

	for _, key := range keys {
		parts := strings.SplitN(key, " ", 2)
		k := opKey{parts[0], parts[1]}
		calls := ops[k]

		// 2xx + 본문 있음 + JSON인 응답만 검사 대상.
		var targets []e2eCall
		for _, c := range calls {
			if c.Status < 200 || c.Status >= 300 {
				continue
			}
			if len(strings.TrimSpace(string(c.Body))) == 0 {
				continue
			}
			if !json.Valid(c.Body) {
				continue
			}
			targets = append(targets, c)
		}
		if len(targets) == 0 {
			continue
		}
		seenOps++

		schema, ok := e2eFindSchema(doc, k.method, k.pattern)
		if !ok {
			failures = append(failures, fmt.Sprintf("%s %s: 2xx JSON 응답 스키마 없음", k.method, k.pattern))
			continue
		}

		for _, c := range targets {
			var value any
			if err := json.Unmarshal(c.Body, &value); err != nil {
				failures = append(failures, fmt.Sprintf("%s %s: 본문 JSON 파싱 실패 — %s", k.method, k.pattern, e2eClip(err.Error())))
				continue
			}
			// 사유 문구는 이미 "필드 경로 — 사유" 형식이다 (지시 H4).
			for _, e := range validator.validate(schema, value, "root") {
				failures = append(failures, fmt.Sprintf("%s %s: %s", k.method, k.pattern, e2eClip(e)))
			}
			checked++
		}
	}

	// 문서에 없는 응답 코드가 검수 연산에서 나오면 실패시킨다.
	var strictMissing []string
	for _, line := range undocumented {
		for pattern := range e2eStrictPatterns {
			if strings.Contains(line, " "+pattern+" ") {
				strictMissing = append(strictMissing, line)
				break
			}
		}
	}
	if len(strictMissing) > 0 {
		t.Errorf("검수 연산이 문서에 없는 응답 코드를 받음 %d건:\n%s",
			len(strictMissing), strings.Join(strictMissing, "\n"))
	}

	if len(failures) > 0 || len(strictMissing) > 0 || len(problemFailures) > 0 {
		if len(failures) > 0 {
			sort.Strings(failures)
			t.Errorf("계약 검사 실패 %d건 (검사한 응답 %d개):\n%s",
				len(failures), checked, strings.Join(failures, "\n"))
		}
		if len(problemFailures) > 0 {
			t.Errorf("검수 연산 problem 본문 불일치 %d건:\n%s",
				len(problemFailures), strings.Join(problemFailures, "\n"))
		}
		return
	}
	t.Logf("계약 검사 통과: 연산 %d개 / 응답 %d개 검사", seenOps, checked)

	// 지시 70 D-56 (다): 문서에 없는 응답 코드 집계 — 검수 외 연산은 목록으로만 남긴다.
	if len(undocumented) == 0 {
		t.Log("문서에 없는 응답 코드: 없음")
	} else {
		t.Logf("문서에 없는 응답 코드 %d종 (검수 연산은 위에서 실패 처리했다):", len(undocumented))
		for _, line := range undocumented {
			t.Logf("  %s", line)
		}
	}

	// 지시 70 D-56 (라): 검수 외 연산의 problem 본문 불일치는 목록으로만 남긴다.
	if len(problemOthers) > 0 {
		t.Logf("problem 본문 불일치(검수 외, 실패시키지 않음) %d건:", len(problemOthers))
		for _, line := range problemOthers {
			t.Logf("  %s", line)
		}
	}
}

// e2eClip은 값 원문을 80자로 자른다 (지시 H4).
func e2eClip(s string) string {
	r := []rune(s)
	if len(r) <= 80 {
		return s
	}
	return string(r[:80]) + "…"
}
