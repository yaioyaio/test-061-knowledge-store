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
	"regexp"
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

// ── 문서에 없는 응답 코드와 오류 본문 (지시 70 D-56, 지시 71 D-57 (다)) ──────
//
// 지시 70에서는 검수 연산 3개만 실패시키고 나머지는 목록으로 뒀다.
// 지시 71에서 그 목록을 모두 채웠으므로 모든 연산에서 실패로 올렸고
// 예외 목록(e2eStrictPatterns)은 없어졌다.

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

// e2eCheckProblemBodies는 문서에 적힌 4xx·5xx 응답을 받은 본문을 그 코드가 적은
// 스키마로 검사한다 (지시 70 D-56 (라), 지시 71 D-57 (다)에서 모든 연산으로 확장).
//
// 검사기는 문서가 그 응답에 적은 스키마를 그대로 쓴다 — 문제 응답이면 Problem이고,
// 완전 삭제 확인 절차처럼 확장 멤버를 싣는 응답은 그 스키마(PurgeConfirmProblem)다.
// 문서가 그 코드에 본문을 적지 않았으면 검사하지 않는다(204 등 본문 없는 응답).
// 모든 불일치는 실패다 — 목록으로 숨기는 경로가 없다 (지시 71).
func e2eCheckProblemBodies(
	doc e2eOpenAPIDoc,
	validator *schemaValidator,
	recorded []e2eCall,
) []string {
	var failures []string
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

		methods, ok := doc.Paths[pattern]
		if !ok {
			continue
		}
		spec, ok := methods[strings.ToLower(method)]
		if !ok {
			continue
		}
		resp, ok := spec.Responses[fmt.Sprint(c.Status)]
		if !ok {
			continue // 문서에 없는 코드는 e2eUndocumentedCodes가 실패로 잡는다.
		}
		content, ok := resp.Content["application/problem+json"]
		if !ok || len(content.Schema) == 0 {
			continue // 문서가 이 코드에 본문 스키마를 적지 않았다.
		}

		var value any
		if err := json.Unmarshal(c.Body, &value); err != nil {
			failures = append(failures, label+": 본문 JSON 파싱 실패 — "+e2eClip(err.Error()))
			continue
		}
		for _, e := range validator.validate(content.Schema, value, "root") {
			failures = append(failures, label+": "+e2eClip(e))
		}
	}
	sort.Strings(failures)
	return failures
}

// ── 계약 검사 ──────────────────────────────────────────────────────────────

// e2eCheckContract는 모인 호출의 2xx JSON 응답 전부를 openapi 스키마로 검사한다.
// 이 함수를 각 흐름 테스트의 정리 단계에서 부른다.
//
// 지시 70 D-56으로 두 가지를 더했고 지시 71 D-57에서 모든 연산으로 올렸다:
//   - 문서 응답 표에 없는 (메서드, 경로, 상태 코드)를 받으면 실패한다.
//   - 문서에 적힌 4xx·5xx 응답 본문을 그 코드가 적은 스키마로 검사하고
//     어기면 실패한다. 목록으로 숨기는 경로는 없다.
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
	problemFailures := e2eCheckProblemBodies(doc, validator, recorded)

	// 지시 93 D-79 (라): 2xx 응답의 모든 시각이 명세 2.6절(UTC ISO-8601 'Z') 형식이어야 한다.
	timeFailures, emptyTimeCount, emptySamples := e2eCheckTimeFormats(doc, recorded)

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

	// 지시 71 D-57 (다): 문서에 없는 응답 코드는 모든 연산에서 실패다.
	if len(undocumented) > 0 {
		t.Errorf("문서에 없는 응답 코드를 받음 %d건:\n%s",
			len(undocumented), strings.Join(undocumented, "\n"))
	}

	if len(failures) > 0 || len(problemFailures) > 0 || len(timeFailures) > 0 {
		if len(failures) > 0 {
			sort.Strings(failures)
			t.Errorf("계약 검사 실패 %d건 (검사한 응답 %d개):\n%s",
				len(failures), checked, strings.Join(failures, "\n"))
		}
		if len(problemFailures) > 0 {
			t.Errorf("오류 응답 본문 불일치 %d건:\n%s",
				len(problemFailures), strings.Join(problemFailures, "\n"))
		}
		if len(timeFailures) > 0 {
			sort.Strings(timeFailures)
			t.Errorf("시각 형식 위반 %d건 (명세 2.6절 — UTC ISO-8601 'Z'):\n%s",
				len(timeFailures), strings.Join(timeFailures, "\n"))
		}
		return
	}
	if emptyTimeCount > 0 {
		// 지시 94 (바): 빈 문자열로 나가는 시각 필드는 이제 실패다.
		// 명세 2.6절의 모양이면 값이 있는 한 빈 문자열이 될 수 없고, 값이 없는
		// 시각은 애초에 이 검사 대상(문자열)이 아니다 — 나간다는 것은 조립을
		// 빠뜨렸다는 뜻이다.
		uniq := map[string]bool{}
		var listed []string
		for _, e := range emptySamples {
			if !uniq[e] {
				uniq[e] = true
				listed = append(listed, e)
			}
		}
		sort.Strings(listed)
		t.Errorf("빈 문자열 시각 필드 %d건 (명세 2.6절 위반 — 응답 조립에 시각이 빠져 있음):\n%s",
			emptyTimeCount, strings.Join(listed, "\n"))
	}
	t.Logf("계약 검사 통과: 연산 %d개 / 응답 %d개 검사, 미문서 응답 코드 0건, 오류 본문 불일치 0건, 시각 형식 위반 0건",
		seenOps, checked)
}

// e2eClip은 값 원문을 80자로 자른다 (지시 H4).
func e2eClip(s string) string {
	r := []rune(s)
	if len(r) <= 80 {
		return s
	}
	return string(r[:80]) + "…"
}

// ── 시각 형식 검사 (지시 93 D-79 (라)) ──────────────────────────────────────
//
// 명세 2.6절: 모든 시각은 UTC ISO-8601(2026-12-26T09:14:03Z)이다.
// 초 단위, 소수 초 없음, 오프셋 없음 — 'Z' 로 끝나는 한 가지 모양이다.

// e2eUTCZRegexp는 2.6절이 정한 유일한 모양이다.
var e2eUTCZRegexp = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$`)

// e2eCheckTimeFormats는 2xx 응답 본문을 재귀로 훑어 시각 필드의 형식을 검사한다.
//
// 대상은 둘이다:
//
//	① 키 이름이 'At' 으로 끝나는 문자열 값
//	② openapi 스키마가 format: date-time 으로 적은 필드 값
//
// 정규식에 맞지 않으면 실패로 집계한다. 빈 문자열은 실패가 아니라 따로 세서
// 보고에 쓴다 (지시 93 (가) — 빈 문자열로 내보내는 자리를 목록으로).
// 반환: (실패 목록, 빈 문자열 자리 수)
func e2eCheckTimeFormats(doc e2eOpenAPIDoc, recorded []e2eCall) ([]string, int, []string) {
	var failures []string
	emptyCount := 0
	var emptySamples []string

	// 이 응답에 format: date-time 인 필드 경로가 있는지 본다.
	dateTimePaths := e2eDateTimeFieldPaths(doc)

	for _, c := range recorded {
		if c.Status < 200 || c.Status >= 300 {
			continue
		}
		if len(strings.TrimSpace(string(c.Body))) == 0 {
			continue
		}
		if !json.Valid(c.Body) {
			continue
		}
		var value any
		if err := json.Unmarshal(c.Body, &value); err != nil {
			continue
		}

		var walk func(v any, path string)
		walk = func(v any, path string) {
			switch t := v.(type) {
			case map[string]any:
				for k, val := range t {
					child := path + "." + k
					if s, ok := val.(string); ok {
						byName := strings.HasSuffix(k, "At")
						byFormat := e2ePathInSet(dateTimePaths, child)
						if byName || byFormat {
							if s == "" {
								emptyCount++
								// 지시 93 (가): 빈 문자열로 나가는 자리는 목록으로 보고한다.
								emptySamples = append(emptySamples, fmt.Sprintf(
									"%s %s: %s",
									strings.ToUpper(c.Method), c.Path, e2eClip(child)))
								continue
							}
							if !e2eUTCZRegexp.MatchString(s) {
								failures = append(failures, fmt.Sprintf(
									"%s %s: %s = %q",
									strings.ToUpper(c.Method), c.Path,
									e2eClip(child), e2eClip(s)))
							}
						}
					}
					walk(val, child)
				}
			case []any:
				for i, item := range t {
					walk(item, fmt.Sprintf("%s[%d]", path, i))
				}
			}
		}
		walk(value, "root")
	}
	return failures, emptyCount, emptySamples
}

// e2eDateTimeFieldPaths는 오픈API 전 스키마에서 format: date-time 인 필드 이름을 모은다.
// 반환값은 필드 이름 세트다 (경로가 아니라 이름으로 본다 — 중첩 응답에서도 같은 필드다).
func e2eDateTimeFieldPaths(doc e2eOpenAPIDoc) map[string]bool {
	set := map[string]bool{}
	for _, raw := range doc.Components.Schemas {
		var sch map[string]any
		if err := json.Unmarshal(raw, &sch); err != nil {
			continue
		}
		collectDateTimeNames(sch, set, 0)
	}
	return set
}

func collectDateTimeNames(sch map[string]any, set map[string]bool, depth int) {
	if depth > 6 || sch == nil {
		return
	}
	if props, ok := sch["properties"].(map[string]any); ok {
		for name, sub := range props {
			if m, ok := sub.(map[string]any); ok {
				if f, ok := m["format"].(string); ok && f == "date-time" {
					set[name] = true
				}
			}
			collectDateTimeNames(toMap(sub), set, depth+1)
		}
	}
	for _, key := range []string{"items", "allOf", "anyOf", "oneOf"} {
		switch v := sch[key].(type) {
		case map[string]any:
			collectDateTimeNames(v, set, depth+1)
		case []any:
			for _, item := range v {
				collectDateTimeNames(toMap(item), set, depth+1)
			}
		}
	}
}

func toMap(v any) map[string]any {
	if m, ok := v.(map[string]any); ok {
		return m
	}
	return nil
}

// e2ePathInSet은 필드 경로 끝 이름이 세트에 있는지 본다.
func e2ePathInSet(set map[string]bool, path string) bool {
	// root.a[0].b → 마지막 '.' 뒤, '[' 앞.
	seg := path
	if i := strings.LastIndex(seg, "."); i >= 0 {
		seg = seg[i+1:]
	}
	if i := strings.Index(seg, "["); i >= 0 {
		seg = seg[:i]
	}
	return set[seg]
}
