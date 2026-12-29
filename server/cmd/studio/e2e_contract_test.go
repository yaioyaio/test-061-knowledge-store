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
		// RequestBody는 지시 108 D-94 — 2xx 요청 본문의 스키마 검사용.
		RequestBody *struct {
			Content map[string]struct {
				Schema json.RawMessage `json:"schema"`
			} `json:"content"`
		} `json:"requestBody"`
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

		// 지시 112 D-98 4번: 받은 오류 본문의 type 이 그 상태 코드에
		// 허용된 코드인지 본다 — 명세 2.4절 표의 짝과 다르면 실패다.
		if m, ok := value.(map[string]any); ok {
			if typeStr, ok := m["type"].(string); ok {
				code := strings.TrimPrefix(typeStr, "https://knowledge-studio.dev/errors/")
				if code != typeStr {
					allowed, ok := problemCodeStatusPairs[code]
					if !ok {
						failures = append(failures, label+": 본문 type 의 코드가 표에 없음: "+code)
					} else if !allowed[c.Status] {
						failures = append(failures, label+": 본문 코드 "+code+" 가 상태 "+
							strings.TrimSpace(fmt.Sprint(c.Status))+" 와 짝이 아님")
					}
				}
			}
		}
	}
	sort.Strings(failures)
	return failures
}

// problemCodeStatusPairs 는 명세 2.4절 표의 '코드 → 허용 상태' 사원이다.
// 지시 123 D-109 으로 상태별 일반 코드를 나누면서 각 코드는 상태 하나하고만
// 짝을 짓는다 (validation-failed 는 400, conflict 는 409,
// payload-too-large 는 413, unprocessable 은 422).
// internal/problem 의 짝 검사와 같은 표에서 가져온 것이다 — 표를 고치면
// 이 사원도 함께 고친다.
var problemCodeStatusPairs = map[string]map[int]bool{
	"validation-failed":              {400: true},
	"invalid-gid":                    {400: true},
	"session-expired":                {401: true},
	"host-not-allowed":               {403: true},
	"single-user-locked":             {403: true},
	"bucket-not-found":               {404: true},
	"node-not-found":                 {404: true},
	"not-found":                      {404: true},
	"store-busy":                     {409: true},
	"bucket-not-empty":               {409: true},
	"bucket-archived":                {409: true},
	"migration-in-progress":          {409: true},
	"idempotency-key-conflict":       {409: true},
	"conflict":                       {409: true},
	"upload-too-large":               {413: true},
	"payload-too-large":              {413: true},
	"physical-integration-forbidden": {422: true},
	"unprocessable":                  {422: true},
	"rate-limited":                   {429: true},
	"internal-error":                 {500: true},
	"not-implemented":                {501: true},
	"store-unavailable":              {503: true},
	"llm-backend-unavailable":        {503: true},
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

	// 지시 105 D-91: 노드 계열 스키마의 type 이 빈 문자열이면 실패다.
	// label·excerpt·reason 의 빈 문자열은 값이 없을 수 있으므로 실패가 아니라 자리 수로만 센다.
	emptyTextFailures, emptyLabelCount, emptyExcerptCount, emptyReasonCount :=
		e2eCheckEmptyTextFields(doc, recorded)

	for _, key := range keys {
		parts := strings.SplitN(key, " ", 2)
		k := opKey{parts[0], parts[1]}
		calls := ops[k]

		// 지시 108 D-94: 2xx를 받은 요청의 JSON 본문을 그 연산의 requestBody
		// 스키마로 검사한다. 통과하는 요청이 선언된 스키마에 맞지 않으면
		// 선언이 틀린 것이므로 실패다.
		reqFailures := e2eCheckRequestBodies(doc, validator, calls)
		failures = append(failures, reqFailures...)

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

	if len(failures) > 0 || len(problemFailures) > 0 || len(timeFailures) > 0 || len(emptyTextFailures) > 0 {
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
		if len(emptyTextFailures) > 0 {
			sort.Strings(emptyTextFailures)
			t.Errorf("빈 문자열 유형 필드 %d건 (명세 2.7절 위반 — 노드의 유형이 비어 있음):\n%s",
				len(emptyTextFailures), strings.Join(emptyTextFailures, "\n"))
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
	t.Logf("계약 검사 통과: 연산 %d개 / 응답 %d개 검사, 미문서 응답 코드 0건, 오류 본문 불일치 0건, 시각 형식 위반 0건, 빈 유형 0건, 빈 텍스트 자리 label %d·excerpt %d·reason %d",
		seenOps, checked, emptyLabelCount, emptyExcerptCount, emptyReasonCount)
}

// ── 요청 본문 검사 (지시 108 D-94) ───────────────────────────────────────────
//
// 흐름 테스트(A~N)가 2xx를 받은 요청의 JSON 본문을 그 연산의 requestBody
// 스키마로 검사한다. 통과하는 요청이 선언된 스키마에 맞지 않으면 선언이 틀린
// 것이므로 실패다 — 이 검사는 1번에서 손으로 쓴 스키마를 실제 요청으로
// 확인하는 장치다.
//
// 검사 대상: 2xx이고 요청 본문이 있고 JSON인 요청만. requestBody가 선언된
// 연산만 (선언 없는 연산은 검사할 것이 없다). multipart 요청은 대상이 아니다.

// e2eCheckRequestBodies는 한 연산의 호출들 중 2xx 요청 본문을 requestBody
// 스키마로 검사하고 어기면 사유 문구를 모아 돌려준다.
func e2eCheckRequestBodies(
	doc e2eOpenAPIDoc,
	validator *schemaValidator,
	calls []e2eCall,
) []string {
	if len(calls) == 0 {
		return nil
	}
	// 첫 호출로 연산을 찾는다 (같은 키이므로 하나면 충분).
	c := calls[0]
	methods, ok := doc.Paths[e2eMatchPattern(c.Path, e2ePatterns(doc))]
	if !ok {
		return nil
	}
	method := strings.ToUpper(c.Method)
	spec, ok := methods[strings.ToLower(method)]
	if !ok {
		return nil
	}
	if spec.RequestBody == nil {
		return nil // 선언 없는 연산은 검사 대상이 아니다.
	}
	content, ok := spec.RequestBody.Content["application/json"]
	if !ok || len(content.Schema) == 0 {
		return nil // JSON 본문을 선언하지 않은 연산 (multipart 등)은 대상이 아니다.
	}
	// 지시 109 D-95: 한정을 없앤다 — application/json requestBody가 선언된
	// 모든 연산의 2xx 요청을 검사한다 (컴포넌트 참조든 그 자리에 직접 쓴
	// 스키마든). 실패가 나오면 선언이 틀린 것이므로 선언을 구조체대로 고친다.

	pattern := e2eMatchPattern(c.Path, e2ePatterns(doc))
	var failures []string
	for _, call := range calls {
		if call.Status < 200 || call.Status >= 300 {
			continue
		}
		if len(call.ReqBody) == 0 {
			continue // 본문 없는 요청은 검사할 것이 없다.
		}
		// 지시 108: 본문이 리터럴 'null'이면 핸들러처럼 '본문 없음'으로 본다.
		// 예: 인제스트 커밋은 본문이 없거나 깨져도 전체 적재한다(핸들러가 Decode
		// 오류를 무시) — 하네스의 post(path, nil)이 보내는 'null'은 유효한 요청이다.
		// 이건 판정 완화가 아니라 핸들러 동작과의 일치다.
		if strings.TrimSpace(string(call.ReqBody)) == "null" {
			continue
		}
		if !json.Valid(call.ReqBody) {
			continue // 깨진 본선은 4xx를 받으므로 2xx 대상이 아니다.
		}
		var value any
		if err := json.Unmarshal(call.ReqBody, &value); err != nil {
			failures = append(failures, fmt.Sprintf("%s %s: 요청 본문 JSON 파싱 실패 — %s",
				method, pattern, e2eClip(err.Error())))
			continue
		}
		for _, e := range validator.validate(content.Schema, value, "root") {
			failures = append(failures, fmt.Sprintf("%s %s: 요청 본문 — %s",
				method, pattern, e2eClip(e)))
		}
	}
	sort.Strings(failures)
	return failures
}

// e2eClip은 값 원문을 80자로 자른다 (지시 H4).
func e2eClip(s string) string {
	r := []rune(s)
	if len(r) <= 80 {
		return s
	}
	return string(r[:80]) + "…"
}

// ── 빈 텍스트 필드 검사 (지시 105 D-91) ─────────────────────────────────────
//
// 명세 2.7절: label·type·excerpt·reason 은 오픈API에서 전부 type: string 이고
// nullable 이 아니며, 값이 없으면 빈 문자열로 준다. 네 필드의 뜻이 달라 판정도
// 다르다 —
//
//	type    노드에는 반드시 유형이 있어야 한다. 빈 문자열이면 조립 결함 → 실패.
//	          문제 응답의 type(오류 문서 URI, 명세 2.4절)와 간선의 type
//	          (간선 종류, 조립 때 기본값을 채운다)은 대상이 아니다.
//	label   이름 없는 노드가 있다(외부 참조 노드). 빈 값은 자리 수로만 센다.
//	excerpt 발췌가 없는 노드가 있다. 빈 값은 자리 수로만 센다.
//	reason  원문을 읽지 못한 사유가 없는 맥락이 있다. 빈 값은 자리 수로만 센다.

// e2eNodeTypeFailSchemas는 노드 계열 스키마 이름이다. 이 이름의 스키마가 응답
// 본문 어디에 나타나든 그 안의 type 이 빈 문자열이면 실패로 본다. 문제 응답
// 계열(Problem·ConfirmTokenProblem·PurgeConfirmProblem)과 간선 계열
// (ExploreEdge)은 의도적으로 넣지 않는다.
var e2eNodeTypeFailSchemas = map[string]bool{
	"Node":       true,
	"SearchItem": true,
	"NodeRef":    true,
}

// e2eCheckEmptyTextFields는 2xx 응답 본문을 재귀로 훑어 빈 텍스트 필드를 본다.
//
// 판정은 연산의 응답 스키마에서 내린다. 응답 본문은 감싸져 있으므로(예: 검색
// 응답은 items[] 안에 SearchItem) 스키마 트리에서 노드 계열 객체가 놓인 경로를
// 먼저 모으고, 그 경로 안의 값만 판정에 넣는다. 판정은 각 객체의 자기 경로로
// 한다 — 응답 맨 위(root)는 노드 계열이 아니라 세지 않는다.
//
// 예외 하나: dangling 행(대상 버킷을 못 찾아 유형을 읽지 못한 행)의 type 빈 값은
// 실패가 아니다. 값이 없는 행이지 조립을 빠뜨린 것이 아니고, 명세 2.7절이 정한
// '값이 없는 선택 텍스트는 빈 문자열'에 해당한다.
//
// 반환: (실패 목록, 빈 label 자리 수, 빈 excerpt 자리 수, 빈 reason 자리 수)
func e2eCheckEmptyTextFields(
	doc e2eOpenAPIDoc,
	recorded []e2eCall,
) ([]string, int, int, int) {
	var failures []string
	labelCount, excerptCount, reasonCount := 0, 0, 0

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
		pattern := e2eMatchPattern(c.Path, e2ePatterns(doc))
		if pattern == "" {
			continue // openapi에 없는 경로는 계약 대상이 아니다.
		}
		schema, ok := e2eFindSchema(doc, strings.ToUpper(c.Method), pattern)
		if !ok {
			continue
		}
		// 이 응답에서 노드 계열 객체가 나타나는 경로를 모은다.
		roots := e2eNodeObjectPaths(doc, schema)
		if len(roots) == 0 {
			continue // 이 응답에 노드 계열이 없다 — 볼 것이 없다.
		}
		var body any
		if err := json.Unmarshal(c.Body, &body); err != nil {
			continue
		}

		// 값 경로를 노드 계열 객체 경로와 대조한다 (배열 항목 번호는 [*]로).
		var walk func(v any, path string)
		walk = func(v any, path string) {
			switch t := v.(type) {
			case map[string]any:
				// 판정은 이 객체의 경로로 한다 (부모에게 물려받지 않는다) —
				// 응답 맨 위(root)나 간선 객체는 노드 계열이 아니라 세지 않는다.
				inNode := e2ePathInNodePaths(roots, path)
				// dangling 행(대상을 못 찾음)은 유형을 읽을 수 없는 자리다 —
				// 명세 2.7절의 '조립 실수로 빠진 빈 문자열'이 아니라 값이 없는
				// 행이다. 유형 검사는 이 행을 건너뛴다 (라벨은 세 필드 중 하나라
				// 자리 수에 그대로 센다 — 이름 없는 노드와 같은 자리다).
				dangling, _ := t["dangling"].(bool)
				for k, val := range t {
					child := path + "." + k
					s, isString := val.(string)
					if inNode && isString && s == "" {
						// 노드 계열 객체 안의 빈 문자열만 본다.
						if k == "type" && !dangling {
							failures = append(failures, fmt.Sprintf(
								"%s %s: %s = \"\" — 노드 계열 응답의 유형이 비어 있음",
								strings.ToUpper(c.Method), c.Path, e2eClip(child)))
						}
						switch k {
						case "label":
							labelCount++
						case "excerpt":
							excerptCount++
						case "reason":
							reasonCount++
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
		walk(body, "root")
	}
	return failures, labelCount, excerptCount, reasonCount
}

// e2eNodeObjectPaths는 응답 스키마 트리에서 노드 계열 스키마가 들어 있는 객체
// 경로를 모은다. 배열 항목은 [*]로 표시한다 (본문의 항목 번호와 자리만 맞춘다 —
// 실제 번호는 비교 때 e2eNormalizeIndexPath가 [*]로 바꾼다).
func e2eNodeObjectPaths(doc e2eOpenAPIDoc, schema json.RawMessage) map[string]bool {
	paths := map[string]bool{}
	var walk func(raw json.RawMessage, path string, depth int)
	walk = func(raw json.RawMessage, path string, depth int) {
		if depth > 6 || len(raw) == 0 {
			return
		}
		var sch map[string]any
		if err := json.Unmarshal(raw, &sch); err != nil {
			return
		}
		if ref, ok := sch["$ref"].(string); ok {
			name := strings.TrimPrefix(ref, "#/components/schemas/")
			if e2eNodeTypeFailSchemas[name] {
				paths[path] = true
				return
			}
			walk(doc.Components.Schemas[name], path, depth+1)
			return
		}
		if props, ok := sch["properties"].(map[string]any); ok {
			for field, sub := range props {
				child := path + "." + field
				if b, err := json.Marshal(sub); err == nil {
					walk(b, child, depth+1)
				}
			}
		}
		if items, ok := sch["items"]; ok {
			if b, err := json.Marshal(items); err == nil {
				walk(b, path+"[*]", depth+1)
			}
		}
		for _, key := range []string{"allOf", "anyOf", "oneOf"} {
			if sub, ok := sch[key]; ok {
				if b, err := json.Marshal(sub); err == nil {
					walk(b, path, depth+1)
				}
			}
		}
	}
	walk(schema, "root", 0)
	return paths
}

// e2ePathInNodePaths는 값 경로가 노드 계열 객체 경로인지 본다.
// 본문의 실제 항목 번호(root.items[0].type)를 와일드카드 자리로 바꿔 비교한다.
func e2ePathInNodePaths(paths map[string]bool, path string) bool {
	if len(paths) == 0 {
		return false
	}
	normalized := e2eNormalizeIndexPath(path)
	// 노드 객체 자신 또는 그 안의 속성 경로를 본다.
	for target := range paths {
		if normalized == target ||
			strings.HasPrefix(normalized, target+".") ||
			strings.HasPrefix(normalized, target+"[") {
			return true
		}
	}
	return false
}

// e2eNormalizeIndexPath는 경로 안의 배열 항목 번호를 [*]로 바꾼다.
// 예: root.items[0].type → root.items[*].type
func e2eNormalizeIndexPath(path string) string {
	var b strings.Builder
	for i := 0; i < len(path); i++ {
		if path[i] == '[' {
			j := strings.IndexByte(path[i:], ']')
			if j < 0 {
				b.WriteByte(path[i])
				continue
			}
			b.WriteString("[*]")
			i += j
			continue
		}
		b.WriteByte(path[i])
	}
	return b.String()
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
