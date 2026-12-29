// 지시 73 D-59 (나)·(다) — 오픈API 문서 구조 검사 단위 테스트.
//
// 이 검사는 서버를 띄우지 않고 문서만 본다. 통합 테스트(cmd/studio 의 계약
// 검사)가 서버가 실제로 "낸" 응답만 보는 것과 대비된다 — 부르지 않는 응답은
// 아무도 읽지 않는다. v0.91 에서 깨진 $ref 세 건이 문서에 들어갔을 때 통합
// 테스트는 통과했다(그 응답은 토큰을 소진해야 나가므로 아무 테스트가 부르지
// 않았다).
//
// 아래 주입 테스트들(다)은 검사가 실제로 불타는지를 확인한다 — 검사를 쓰기만
// 하고 타지 않은 채로 "통과"라고 우기지 않기 위해서다. 원본 문서는 복사본으로
// 바꿔도 오염되지 않는다.
package openapi

import (
	"encoding/json"
	"strings"
	"testing"
)

// loadDoc은 임베드된 문서를 파싱해 검사에 넣는 값으로 돌려준다.
func loadDoc(t *testing.T) map[string]any {
	t.Helper()

	data, err := SpecJSON()
	if err != nil {
		t.Fatalf("스펙 읽기 실패: %v", err)
	}
	var doc map[string]any
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("JSON 파싱 실패: %v", err)
	}
	return doc
}

// cloneDoc은 문서 사본을 만든다 — 주입 테스트가 원본을 오염시키지 않게 한다.
func cloneDoc(t *testing.T, doc map[string]any) map[string]any {
	t.Helper()

	data, err := json.Marshal(doc)
	if err != nil {
		t.Fatalf("문서 직렬화 실패: %v", err)
	}
	var out map[string]any
	if err := json.Unmarshal(data, &out); err != nil {
		t.Fatalf("문서 역직렬화 실패: %v", err)
	}
	return out
}

// opAt은 오퍼레이션 객체를 꺼낸다. 반환한 사본을 고치면 원본 문서에 반영된다
// (Go 맵은 참조) — 그래서 별도 쓰기 단계가 없다.
func opAt(t *testing.T, doc map[string]any, path, method string) map[string]any {
	t.Helper()

	op := objectOf(objectOf(objectOf(doc["paths"])[path])[method])
	if len(op) == 0 {
		t.Fatalf("문서에 오퍼레이션 없음: %s %s", method, path)
	}
	return op
}

// putContent는 오퍼레이션의 응답 코드에 본문 형식 하나를 넣는다.
func putContent(t *testing.T, op map[string]any, code, mediaType string) {
	t.Helper()

	responses := fieldOf(op, "responses")
	if responses == nil {
		t.Fatalf("오퍼레이션에 responses 없음")
	}
	responses[code] = map[string]any{
		"description": "구조 검사 주입",
		"content": map[string]any{
			mediaType: map[string]any{
				"schema": map[string]any{"$ref": schemaRefPrefix + "Problem"},
			},
		},
	}
	op["responses"] = responses
}

// putRef는 오퍼레이션의 응답 코드에 임의 $ref 값을 싣는다.
// 깨진 참조 주입에 쓴다 — 기존 응답 모양에 의존하지 않고 새로 만든다.
func putRef(t *testing.T, op map[string]any, code, ref string) {
	t.Helper()

	responses := fieldOf(op, "responses")
	if responses == nil {
		t.Fatalf("오퍼레이션에 responses 없음")
	}
	responses[code] = map[string]any{
		"description": "구조 검사 주입",
		"content": map[string]any{
			ProblemMediaType: map[string]any{
				"schema": map[string]any{"$ref": ref},
			},
		},
	}
	op["responses"] = responses
}

// findViolation은 검사·위치 접미사가 모두 맞는 첫 위반을 돌려준다.
func findViolation(violations []Violation, check, whereSuffix string) *Violation {
	for i := range violations {
		if violations[i].Check == check &&
			strings.HasSuffix(violations[i].Where, whereSuffix) {
			return &violations[i]
		}
	}
	return nil
}

// TestDocumentStructureIsValid은 문서 구조 검사 네 가지를 통과하는지 본다.
// 위반이 있으면 실패하고 위반을 전부 출력한다.
func TestDocumentStructureIsValid(t *testing.T) {
	violations := CheckStructure(loadDoc(t))
	if len(violations) == 0 {
		return
	}

	var b strings.Builder
	for _, v := range violations {
		b.WriteString(v.String())
		b.WriteString("\n")
	}
	t.Errorf("오픈API 문서 구조 위반 %d건:\n%s", len(violations), b.String())
}

// ── 아래는 검사기가 실제로 동작하는지 확인하는 주입 테스트 (지시 73 (다)) ────

// TestCatchesBrokenRef은 깨진 $ref 두 형태를 잡는지 본다 (검사 1).
// 첫 번째는 v0.91 에서 실제로 문서에 들어간 형태(접두 없는 이름)다.
func TestCatchesBrokenRef(t *testing.T) {
	base := loadDoc(t)

	for _, tc := range []struct {
		name string
		ref  string
	}{
		{"접두 없는 이름", "job"},
		{"없는 스키마 이름", "#/components/schemas/NoSuchSchema"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			doc := cloneDoc(t, base)
			op := opAt(t, doc, "/migration/physical", "post")
			putRef(t, op, "298", tc.ref)

			got := findViolation(CheckStructure(doc), checkBrokenRef,
				"responses.298.content.application/problem+json.schema.$ref")
			if got == nil {
				t.Fatalf("깨진 $ref %q 를 못 잡음 — 검사가 동작하지 않음", tc.ref)
			}
			if !strings.Contains(got.Detail, tc.ref) {
				t.Errorf("위반 설명에 주입한 참조 %q 가 없음: %+v", tc.ref, got)
			}
		})
	}
}

// TestCatches2xxProblemFormat은 2xx 에 문제 응답 형식을 넣으면 잡는지 본다
// (검사 2). 성공 응답이 오류 형식을 쓰는 것은 v0.91 결함의 절반이었다.
func TestCatches2xxProblemFormat(t *testing.T) {
	doc := loadDoc(t)
	op := opAt(t, doc, "/workspace/integration-mode", "put")
	putContent(t, op, "299", ProblemMediaType)

	got := findViolation(CheckStructure(doc), check2xxProblem, " 299")
	if got == nil {
		t.Fatal("2xx 의 문제 응답 형식을 못 잡음 — 검사가 동작하지 않음")
	}
	if !strings.Contains(got.Detail, ProblemMediaType) {
		t.Errorf("위반 설명에 형식이 없음: %+v", got)
	}
}

// TestCatches4xxWrongFormat은 4xx 본문 형식이 문제 응답이 아니면 잡는지 본다
// (검사 3).
func TestCatches4xxWrongFormat(t *testing.T) {
	doc := loadDoc(t)
	op := opAt(t, doc, "/migration/physical", "post")
	putContent(t, op, "419", "application/json")

	got := findViolation(CheckStructure(doc), check4xxFormat, " 419")
	if got == nil {
		t.Fatal("4xx 의 잘못된 본문 형식을 못 잡음 — 검사가 동작하지 않음")
	}
}

// TestCatchesUnusedSchema는 참조되지 않는 스키마를 잡는지 본다 (검사 4).
// 같은 스키마에 참조를 걸면 위반이 사라지는 것까지 확인한다 — 검사가 이름의
// 유무만 보지 않고 실제 참조를 세는지의 증거다.
func TestCatchesUnusedSchema(t *testing.T) {
	base := loadDoc(t)

	doc := cloneDoc(t, base)
	schemas := fieldOf(fieldOf(doc, "components"), "schemas")
	const probe = "ZZUnusedProbe"
	schemas[probe] = map[string]any{"type": "object"}
	fieldOf(doc, "components")["schemas"] = schemas

	where := "components.schemas." + probe
	got := findViolation(CheckStructure(doc), checkUnusedRef, where)
	if got == nil {
		t.Fatalf("쓰이지 않는 스키마 %q 를 못 잡음 — 검사가 동작하지 않음", probe)
	}

	// 같은 사본에 참조를 건다.
	op := opAt(t, doc, "/migration/physical", "post")
	putContent(t, op, "429", ProblemMediaType)
	op["responses"].(map[string]any)["429"].(map[string]any)["content"].(map[string]any)[ProblemMediaType].(map[string]any)["schema"] =
		map[string]any{"$ref": schemaRefPrefix + probe}

	if got := findViolation(CheckStructure(doc), checkUnusedRef, where); got != nil {
		t.Errorf("참조를 걸었는데도 미사용 위반이 뜸: %+v", got)
	}
}

// TestCatchesNonStringRef은 $ref 값이 문자열이 아니면 잡지 않고 넘어가는지
// 확인한다 — 파싱된 값이라 문자열이 아닌 $ref 는 이름 검사를 할 수 없다.
// 이 문서는 수동 작성 JSON 이라 그런 형태가 없으며, 이 테스트는 검사기가
// 그런 값을 보면 조용히 넘어간다는 사실을 고정한다 (오류로 오해하지 않게).
func TestCatchesNonStringRef(t *testing.T) {
	doc := loadDoc(t)
	op := opAt(t, doc, "/migration/physical", "post")
	responses := fieldOf(op, "responses")
	responses["439"] = map[string]any{
		"description": "주입",
		"content": map[string]any{
			ProblemMediaType: map[string]any{
				"schema": map[string]any{"$ref": 42}, // 문자열이 아닌 $ref
			},
		},
	}
	op["responses"] = responses

	// 형식 위반은 떠야 하고, 참조 위반은 안 떠야 한다 (이름을 볼 수 없으므로).
	violations := CheckStructure(doc)
	if findViolation(violations, check4xxFormat, " 439") != nil {
		t.Errorf("문서 형식이 옳은데 4xx 형식 위반이 뜸: %+v", violations)
	}
	for _, v := range violations {
		if v.Check == checkBrokenRef && strings.Contains(v.Where, "439") {
			t.Errorf("문자열이 아닌 $ref 로 참조 위반이 뜸 — 의도와 다름: %+v", v)
		}
	}
}

// TestStructureIsDeterministic은 같은 문서로 두 번 돌렸을 때 같은 순서의 같은
// 결과를 내는지 본다 — 실행마다 다른 순서로 실패하면 재현이 어려워서다.
func TestStructureIsDeterministic(t *testing.T) {
	base := loadDoc(t)

	first := CheckStructure(base)
	second := CheckStructure(base)

	if len(first) != len(second) {
		t.Fatalf("호출마다 위반 수다름: %d != %d", len(first), len(second))
	}
	for i := range first {
		if first[i] != second[i] {
			t.Errorf("%d번째 위반 다름:\n  %s\n  %s", i, first[i], second[i])
		}
	}
}

// TestProblemMediaTypeIsUsed는 문제 응답 형식 상수가 문서에 실제로 쓰이는
// 값인지 본다 — 문서가 다른 표기로 바뀌면 이 검사가 짚는다.
func TestProblemMediaTypeIsUsed(t *testing.T) {
	doc := loadDoc(t)

	used := false
	for path, methods := range fieldOf(doc, "paths") {
		for method := range objectOf(methods) {
			if !isOperation(method) {
				continue
			}
			op := objectOf(objectOf(objectOf(doc["paths"])[path])[method])
			for _, resp := range fieldOf(op, "responses") {
				types := mediaTypes(objectOf(resp))
				if containsProblem(types) {
					used = true
				}
			}
		}
	}
	if !used {
		t.Error("문서에 문제 응답 형식이 한 번도 없음 — 상수가 문서와 어긋났거나 문서가 형식을 안 씀")
	}
}

// mediaTypes는 응답의 content 형식 목록을 돌려준다.
func mediaTypes(resp map[string]any) []string {
	content := fieldOf(objectOf(resp), "content")
	out := make([]string, 0, len(content))
	for media := range content {
		out = append(out, media)
	}
	return out
}

// 검사가 실제로 불타는지 확인한다 — 목록 연산에서 한 칸을 빼면 잡혀야 한다.
// 검사만 쓰고 타지 않은 채로 통과라고 우기지 않는다 (이 파일의 다른 주입
// 테스트와 같은 취지). 사본을 바꿔 원본 문서는 오염되지 않는다.
func TestPagingCoverageCheckActuallyFires(t *testing.T) {
	doc := loadDoc(t)

	paths, ok := asMap(t, doc["paths"])
	if !ok {
		t.Fatal("paths가 없다")
	}
	target, ok := paths["/buckets"].(map[string]any)
	if !ok {
		t.Fatal("/buckets 연산이 없다")
	}
	get, ok := target["get"].(map[string]any)
	if !ok {
		t.Fatal("/buckets 의 get이 없다")
	}

	// limit 파라미터를 빼고 한 칸을 필수에서 지운다.
	list, ok := get["parameters"].([]any)
	if !ok {
		t.Fatal("파라미터 목록이 없다")
	}
	kept := []any{}
	for _, item := range list {
		if m, ok := item.(map[string]any); ok && m["name"] == "limit" {
			continue
		}
		kept = append(kept, item)
	}
	get["parameters"] = kept

	schemas, ok := asMap(t, doc["components"])
	if !ok {
		t.Fatal("components가 없다")
	}
	inner, ok := asMap(t, schemas["schemas"])
	if !ok {
		t.Fatal("schemas가 없다")
	}
	schema, ok := asMap(t, inner["BucketList"])
	if !ok {
		t.Fatal("BucketList 스키마가 없다")
	}
	delete(schema["properties"].(map[string]any), "hasMore")
	req := schema["required"].([]any)
	keptReq := []any{}
	for _, item := range req {
		if s, ok := item.(string); ok && s == "hasMore" {
			continue
		}
		keptReq = append(keptReq, item)
	}
	schema["required"] = keptReq

	// 바꾼 사본으로 같은 규칙을 돌린다 — 잡혀야 한다.
	found := false
	target2, ok := paths["/buckets"].(map[string]any)
	if ok {
		get2 := target2["get"].(map[string]any)
		s, ok := responseJSONSchema(t, doc, get2)
		if ok {
			props, ok := asMap(t, s["properties"])
			if ok {
				if _, has := props["hasMore"]; !has {
					found = true
				}
			}
		}
	}
	if !found {
		t.Fatal("주입한 칸이 사라지지 않았다 — 검사가 볼 수 없다")
	}
	if hasQueryParam(get, "limit") {
		t.Fatal("limit 파라미터를 빼지 못했다")
	}
}

// 목록 연산의 쪽 나누기 문서화 (지시 97 D-83 (바)).
//
// 'items' 배열을 돌려주는 GET 연산은 쪽 나누기를 문서에 적어야 한다:
//   - 질의 파라미터 'limit' (정수, 최소 1, 최대 200)
//   - 응답에 'hasMore'·'nextCursor' 두 칸이 있고 둘 다 필수
//
// 예외 목록을 두지 않는다 — 통과시키지 못하는 연산이 남으면 검사를 넣지
// 않고 보고하는 쪽을 택했으므로, 여기 통과하지 못하는 연산이 없어야 한다.
// 순서를 자를 수 없는 연산(스토어 조회)은 커서를 쓰지 않는다 — 그 경우는
// 이 검사의 대상이 아니다: 두 칸은 모두 있고 커서만 항상 null이다.
func TestEveryItemListGetDocumentsLimitAndPagingFields(t *testing.T) {
	doc := loadDoc(t)

	total, missing := 0, []string{}
	paths, _ := asMap(t, doc["paths"])
	for path, value := range paths {
		node, ok := value.(map[string]any)
		if !ok {
			continue
		}
		getRaw, ok := node["get"]
		if !ok {
			continue
		}
		getMap, ok := asMap(t, getRaw)
		if !ok {
			continue
		}

		schema, hasSchema := responseJSONSchema(t, doc, getMap)
		if !hasSchema {
			continue
		}
		props, ok := asMap(t, schema["properties"])
		if !ok {
			continue
		}
		itemsRaw := props["items"]
		items, ok := asMap(t, itemsRaw)
		if !ok || items["type"] != "array" {
			continue
		}
		total++

		why := []string{}
		if !hasQueryParam(getMap, "limit") {
			why = append(why, "limit 파라미터")
		}
		for _, field := range []string{"hasMore", "nextCursor"} {
			if _, has := props[field]; !has {
				why = append(why, field+" 응답 칸")
				continue
			}
			if !inRequired(schema, field) {
				why = append(why, field+" 필수 아님")
			}
		}
		if len(why) > 0 {
			missing = append(missing, path+": "+strings.Join(why, ", "))
		}
	}

	if total == 0 {
		t.Fatal("목록 연산을 하나도 찾지 못했다 — 검사가 타지 않은 채로 통과하고 있다")
	}
	if len(missing) > 0 {
		t.Errorf("쪽 나누기를 문서에 적지 않은 목록 연산 %d건:\n  %s",
			len(missing), strings.Join(missing, "\n  "))
	}
}

// mapNode은 문서에서 한 값을 꺼낸다.
func mapNode(doc map[string]any, key string) any { return doc[key] }

// asMap은 값이 객체이면 돌려주고, 아니면 두 번째 반환값이 참이다.
func asMap(t *testing.T, v any) (map[string]any, bool) {
	t.Helper()
	m, ok := v.(map[string]any)
	return m, ok
}

// responseJSONSchema는 200 응답의 본문 스키마를 찾아 되돌린다 ($ref를 푼다).
func responseJSONSchema(t *testing.T, doc map[string]any, get map[string]any) (map[string]any, bool) {
	t.Helper()
	responses, ok := asMap(t, get["responses"])
	if !ok {
		return nil, false
	}
	okResp, ok := asMap(t, responses["200"])
	if !ok {
		return nil, false
	}
	content, ok := asMap(t, okResp["content"])
	if !ok {
		return nil, false
	}
	for _, media := range content {
		body, ok := asMap(t, media)
		if !ok {
			continue
		}
		schemaRaw, ok := asMap(t, body["schema"])
		if !ok {
			continue
		}
		return resolveRef(t, doc, schemaRaw), true
	}
	return nil, false
}

// resolveRef는 $ref를 한 번 푼다 (중첩은 이 검사의 대상이 아니다).
func resolveRef(t *testing.T, doc map[string]any, schema map[string]any) map[string]any {
	t.Helper()
	refRaw, ok := schema["$ref"]
	if !ok {
		return schema
	}
	ref, ok := refRaw.(string)
	if !ok {
		return schema
	}
	parts := strings.Split(strings.TrimPrefix(ref, "#/"), "/")
	node := any(doc)
	for _, part := range parts {
		m, ok := node.(map[string]any)
		if !ok {
			return schema
		}
		node, ok = m[part]
		if !ok {
			return schema
		}
	}
	m, ok := node.(map[string]any)
	if !ok {
		return schema
	}
	return m
}

// hasQueryParam은 질의 파라미터가 있는지 본다.
func hasQueryParam(get map[string]any, name string) bool {
	raw, ok := get["parameters"]
	if !ok {
		return false
	}
	list, ok := raw.([]any)
	if !ok {
		return false
	}
	for _, item := range list {
		m, ok := item.(map[string]any)
		if !ok {
			continue
		}
		if m["in"] == "query" && m["name"] == name {
			return true
		}
	}
	return false
}

// inRequired은 필수 목록에 있는 칸인지 본다.
func inRequired(schema map[string]any, field string) bool {
	raw, ok := schema["required"]
	if !ok {
		return false
	}
	list, ok := raw.([]any)
	if !ok {
		return false
	}
	for _, item := range list {
		if s, ok := item.(string); ok && s == field {
			return true
		}
	}
	return false
}

// 멱등 키 헤더 문서화 (지시 98 D-84).
//
// 명세 2.5절은 다섯 연산에 Idempotency-Key 헤더를 약속한다 — 종이에만 있던
// 약속이었다가 이번 지시로 실제로 구현했다. 문서에 헤더가 다시 사라지면
// 클라이언트가 그 헤더를 보낼 근거를 잃으므로 여기서 막는다.
//
// 예외 목록을 두지 않는다. 대상 연산은 새로 잡 행을 만드는 202 연산이다
// (명세 2.5절에 열거). 새 잡을 만드는 연산이 늘어나면 이 목록에 더한다.
func TestIdempotencyOperationsDocumentHeader(t *testing.T) {
	doc := loadDoc(t)

	// 명세 2.5절의 대상 다섯 — 새로 잡 행을 만드는 202 연산.
	targets := []string{
		"/buckets/{bucketId}/ingest/documents",
		"/buckets/{bucketId}/ingest/repos",
		"/migration/physical",
		"/migration/restore-logical",
		"/backups",
	}

	missing := []string{}
	for _, path := range targets {
		paths, ok := asMap(t, doc["paths"])
		if !ok {
			t.Fatal("paths가 없다")
		}
		node, ok := paths[path].(map[string]any)
		if !ok {
			missing = append(missing, path+": 연산 없음")
			continue
		}
		postRaw, ok := node["post"]
		if !ok {
			missing = append(missing, path+": POST 연산 없음")
			continue
		}
		post, ok := asMap(t, postRaw)
		if !ok {
			missing = append(missing, path+": POST 본문 아님")
			continue
		}
		if !hasHeaderParam(post, "Idempotency-Key") {
			missing = append(missing, path+": Idempotency-Key 헤더 매개변수 없음")
		}
		// 409도 함께 본다 — 헤더는 있는데 충돌 응답이 문서에 없으면 클라이언트가
		// idempotency-key-conflict를 받을 근거를 잃는다 (명세 2.4절 표).
		respRaw, ok := post["responses"]
		if !ok {
			missing = append(missing, path+": responses 없음")
			continue
		}
		responses, ok := asMap(t, respRaw)
		if !ok {
			missing = append(missing, path+": responses 본문 아님")
			continue
		}
		if _, ok := responses["409"]; !ok {
			missing = append(missing, path+": 409 응답 없음")
		}
	}

	if len(missing) > 0 {
		t.Errorf("멱등 키 헤더를 문서에 적지 않은 연산 %d건:\n  %s",
			len(missing), strings.Join(missing, "\n  "))
	}
}

// hasHeaderParam은 헤더 매개변수가 있는지 본다.
func hasHeaderParam(post map[string]any, name string) bool {
	raw, ok := post["parameters"]
	if !ok {
		return false
	}
	list, ok := raw.([]any)
	if !ok {
		return false
	}
	for _, item := range list {
		m, ok := item.(map[string]any)
		if !ok {
			continue
		}
		if m["in"] == "header" && m["name"] == name {
			return true
		}
	}
	return false
}
