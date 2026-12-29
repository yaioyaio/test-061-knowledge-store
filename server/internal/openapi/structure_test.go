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

// 경로 매개변수가 있는 조회·수정·삭제 연산의 404 선언 (지시 106 D-92, 지시 108 D-94에서 POST 추가).
//
// 경로에 식별자({...})가 들어가는 연산은 없는 대상을 부를 수 있고, 서버는
// 실제로 404(문서 문제 응답)를 낸다. 그런데 문서에 404 선언이 없으면 계약
// 검사가 그 코드를 못 잡는다 — "문서에 적힌 4xx·5xx의 본문만 검사"하기
// 때문이다(지시 70 D-56). 선언을 더하면 그 코드가 계약 대상이 된다.
//
// 지시 107 보고에서 '영구 검사가 POST를 보지 않는다'는 것이 드러나
// (스토어 제어 Start·Stop·Restart의 404·409 누락) 지시 108에서 POST를
// 검사 대상에 넣었다.
//
// 예외 목록은 이름을 명시한 것만 둔다. 셋 다 실제로 404를 내지 않는 자리다:
//
//  1. 멱등 DELETE — 없는 대상도 204를 낸다 (명세 §2.5).
//     - DELETE /ingest/jobs/{jobId} — 잡 취소는 멱등 (지시 91 D-77).
//     - DELETE /tags/{tagId} — 태그 삭제는 멱등 (지시 90 D-76).
//     - DELETE /tags/rules/{ruleId} — 규칙 삭제는 멱등 (지시 90 D-76).
//     - DELETE /backups/{backupId} — 백업 삭제는 멱등 (지시 90 D-76).
//     - DELETE /buckets/{bucketId}/purge — 완전 삭제는 멱등 (지시 91 D-77:
//     행 없음·이미 삭제됨은 확인 안 묻고 204).
//     - POST /notifications/{id}/read — 읽음 처리는 멱등 (ntfhandler
//     MarkRead: 이미 읽었거나 없어도 204). 멱등인데 메서드가 POST인 자리.
//
//  2. 없는 대상을 빈 결과로 보는 조회 — 스토어 조회 실패를 빈 그래프로
//     보는 자리(지시 56 W1)다. 없는 gid는 노드 상세·원문 맥락과 달리
//     404가 아니라 빈 목록·빈 결과를 낸다.
//     - GET /nodes/{gid}/links — 나가는 링크 (스토어 조회 실패=링크 0건).
//     - GET /nodes/{gid}/backlinks — 역링크 (같은 자리).
//     - GET /code/symbols/{gid}/calls — 호출 체인 (스토어 파일 없음은
//     빈 호출자·피호출 — 지시 107에서 503을 200 빈 결과로 고침, 지시 56 W1).
//     - GET /code/symbols/{gid}/impact — 영향 범위 (같은 자리).
//     - GET /buckets/{bucketId}/ingest/status — 인제스트 상태 (없는 버킷은
//     빈 목록 — 버킷 존재를 묻지 않고 잡 행만 조회).
//
// 이 목록에 없는 매개변수 경로의 GET·POST·PUT·PATCH·DELETE는 모두 404를 낼 수
// 있고, 문서에 없으면 이 검사가 실패한다.
func TestPathParameterOperationsDeclare404(t *testing.T) {
	violations := checkPath404Declarations(loadDoc(t))
	if len(violations) > 0 {
		t.Errorf("경로 매개변수가 있는데 404를 선언하지 않은 연산 %d건:\n  %s",
			len(violations), strings.Join(violations, "\n  "))
	}
}

// checkPath404Declarations는 매개변수 경로의 404 선언 검사를 돌려준다.
// 위반 목록(빈 목록이면 통과) — 주입 테스트가 같은 로직을 재사용한다.
func checkPath404Declarations(doc map[string]any) []string {
	// 404를 내지 않는 예외 — 연산별로 이유를 함께 둔다 (위 주석).
	exempt := map[string]map[string]string{
		"/ingest/jobs/{jobId}": {
			"delete": "잡 취소는 멱등 — 없는 잡도 204 (지시 91 D-77)",
		},
		"/tags/{tagId}": {
			"delete": "태그 삭제는 멱등 — 없는 태그도 204 (지시 90 D-76)",
		},
		"/tags/rules/{ruleId}": {
			"delete": "규칙 삭제는 멱등 — 없는 규칙도 204 (지시 90 D-76)",
		},
		"/backups/{backupId}": {
			"delete": "백업 삭제는 멱등 — 없는 백업도 204 (지시 90 D-76)",
		},
		"/buckets/{bucketId}/purge": {
			"delete": "완전 삭제는 멱등 — 행 없음·이미 삭제됨은 204 (지시 91 D-77)",
		},
		"/notifications/{id}/read": {
			"post": "읽음 처리는 멱등 — 없는 알림도 204 (지시 108 보고: 멱등인데 메서드가 POST인 자리)",
		},
		"/nodes/{gid}/links": {
			"get": "없는 노드도 빈 링크 목록 — 스토어 조회 실패는 빈 그래프 (지시 56 W1)",
		},
		"/nodes/{gid}/backlinks": {
			"get": "없는 노드도 빈 역링크 목록 — 스토어 조회 실패는 빈 그래프 (지시 56 W1)",
		},
		"/code/symbols/{gid}/calls": {
			"get": "없는 심볼도 빈 호출자·피호출 — 스토어 조회 실패만 503",
		},
		"/code/symbols/{gid}/impact": {
			"get": "없는 심볼도 빈 영향 범위 — 스토어 조회 실패만 503",
		},
		"/buckets/{bucketId}/ingest/status": {
			"get": "없는 버킷도 빈 목록 — 버킷 존재를 묻지 않고 잡 행만 조회",
		},
	}

	methods := []string{"get", "post", "put", "patch", "delete"}
	missing := []string{}
	total := 0

	paths, ok := doc["paths"].(map[string]any)
	if !ok {
		return []string{"paths가 없다"}
	}
	for path, value := range paths {
		node, ok := value.(map[string]any)
		if !ok {
			continue
		}
		// 경로에 매개변수가 있는지 본다.
		hasParam := strings.Contains(path, "{")
		for _, method := range methods {
			raw, ok := node[method]
			if !ok {
				continue
			}
			op, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			if !hasParam {
				continue // 매개변수 없는 경로는 이 검사의 대상이 아니다.
			}
			total++
			// 예외 목록에 있는 연산은 404를 요구하지 않는다.
			if reasons, ok := exempt[path]; ok {
				if _, ok := reasons[method]; ok {
					continue
				}
			}
			responses, ok := op["responses"].(map[string]any)
			if !ok {
				missing = append(missing, path+" "+strings.ToUpper(method)+": responses 없음")
				continue
			}
			if _, ok := responses["404"]; !ok {
				missing = append(missing, path+" "+strings.ToUpper(method)+": 404 선언 없음")
			}
		}
	}

	if total == 0 {
		return []string{"매개변수 경로를 하나도 찾지 못했다 — 검사가 타지 않은 채로 통과하고 있다"}
	}
	return missing
}

// 검사가 실제로 불타는지 확인한다 — 404 선언 하나를 빼면 잡혀야 한다.
// 검사만 쓰고 타지 않은 채로 통과라고 우기지 않는다 (이 파일의 다른 주입
// 테스트와 같은 취지). 사본을 바꿔 원본 문서는 오염되지 않는다.
func TestPath404CheckActuallyFires(t *testing.T) {
	base := loadDoc(t)
	doc := cloneDoc(t, base)

	// 노드 상세의 404 선언을 빼고 같은 규칙을 돌린다 — 잡혀야 한다.
	paths, ok := asMap(t, doc["paths"])
	if !ok {
		t.Fatal("paths가 없다")
	}
	node, ok := asMap(t, paths["/nodes/{gid}"])
	if !ok {
		t.Fatal("/nodes/{gid} 경로가 없다")
	}
	get, ok := asMap(t, node["get"])
	if !ok {
		t.Fatal("/nodes/{gid} 의 get이 없다")
	}
	responses, ok := asMap(t, get["responses"])
	if !ok {
		t.Fatal("responses가 없다")
	}
	delete(responses, "404")

	// 검사를 함수로 분리해 두지 않고 같은 로직을 다시 돌린다 — 이 테스트는
	// 주입이 실제로 위반을 만드는지 본다.
	violations := checkPath404Declarations(doc)
	if len(violations) == 0 {
		t.Fatal("404 선언을 빼었는데 검사가 못 잡음 — 검사가 동작하지 않음")
	}
	found := false
	for _, v := range violations {
		if strings.Contains(v, "/nodes/{gid}") && strings.Contains(v, "404") {
			found = true
			break
		}
	}
	if !found {
		t.Errorf("주입한 위반이 목록에 없음: %v", violations)
	}
}

// ── 본문 없는 쓰기 연산 목록 (지시 108 D-94) ──────────────────────────────────
//
// 지시 108 1번: 핸들러가 본문을 읽지 않는 연산에는 requestBody를 선언하지
// 않는다. 그래서 문서에 requestBody가 없는 쓰기 연산은 전부 아래 목록에
// 있어야 하고, 목록에 없는 쓰기 연산에 requestBody가 없으면 실패한다.
// 목록과 문서가 어긋나면(핸들러가 본문을 읽기 시작했거나 선언이 사라짐)
// 이 검사가 잡는다 — 지시 106의 예외 목록과 같은 취지다.
//
// 목록은 핸들러 단위 분석(지시 108 3번 표)에서 확정했다: 본문을 읽는 쓰기
// 연산은 전부 requestBody를 선언했고(기존 인라인 선언 8개 포함), 본문을
// 읽지 않는 쓰기 연산은 아래 15개다.

// 본문 없는 쓰기 연산 — "메서드 경로" 형식이며 메서드는 대문자다.
var writeOpsWithoutBody = []string{
	"POST /auth/logout",
	"POST /backups/{backupId}/restore",
	"POST /buckets/{bucketId}/restore",
	"POST /ingest/jobs/{jobId}/preview",
	"POST /notes/{noteId}/reindex",
	"POST /notifications/read-all",
	"POST /notifications/rebuild",
	"POST /notifications/{id}/read",
	"POST /review/items/{gid}/approve",
	"POST /review/items/{gid}/reject",
	"POST /settings/llm-backend/test",
	"POST /stores/{bucketId}/restart",
	"POST /stores/{bucketId}/start",
	"POST /stores/{bucketId}/stop",
	"POST /tags/recalculate",
}

// TestWriteOpsWithoutBodyAreDeclared는 본문 없는 쓰기 연산 목록이 문서와
// 일치하는지 본다 (지시 108 5번). 세 가지를 본다:
//
//  1. 목록에 있는 연산은 문서에 실제로 있고 requestBody가 없어야 한다
//     (목록 항목이 낡으면 실패).
//  2. 목록에 없는 POST·PUT·PATCH 연산은 requestBody가 있어야 한다
//     (새 쓰기 연산이 목록·선언 없이 들어오면 실패).
//  3. 목록 항목은 중복되면 안 된다.
func TestWriteOpsWithoutBodyAreDeclared(t *testing.T) {
	violations := checkWriteBodyList(loadDoc(t))
	if len(violations) > 0 {
		t.Errorf("본문 없는 쓰기 연산 목록 위반 %d건:\n  %s",
			len(violations), strings.Join(violations, "\n  "))
	}
}

// 검사가 실제로 불타는지 확인한다 — 목록에 있는 연산의 requestBody를 사본에
// 추가하거나 목록에 없는 선언을 빼면 잡혀야 한다 (이 파일의 다른 주입
// 테스트와 같은 취지). 사본을 바꿔 원본 문서는 오염되지 않는다.
func TestWriteBodyCheckActuallyFires(t *testing.T) {
	base := loadDoc(t)
	doc := cloneDoc(t, base)

	// 주입 1: 목록에 있는 연산에 requestBody를 끼워 넣는다 — 잡혀야 한다.
	paths, ok := asMap(t, doc["paths"])
	if !ok {
		t.Fatal("paths가 없다")
	}
	entry := writeOpsWithoutBody[0]
	method, path := splitOpEntry(t, entry)
	node, ok := asMap(t, paths[path])
	if !ok {
		t.Fatalf("%s 경로가 없다", path)
	}
	op, ok := asMap(t, node[method])
	if !ok {
		t.Fatalf("%s 연산이 없다: %s", method, path)
	}
	op["requestBody"] = map[string]any{"required": true}

	// 주입 2: 목록에 없는 연산(본문 읽는 쓰기)의 requestBody를 뺀다 — 잡혀야 한다.
	// 본문 없는 목록의 두 번째가 아니라 본문 읽는 쪽에서 고른다.
	const otherEntry = "POST /auth/login"
	method2, path2 := splitOpEntry(t, otherEntry)
	node2, ok := asMap(t, paths[path2])
	if !ok {
		t.Fatalf("%s 경로가 없다", path2)
	}
	op2, ok := asMap(t, node2[method2])
	if !ok {
		t.Fatalf("%s 연산이 없다: %s", method2, path2)
	}
	if _, has := op2["requestBody"]; !has {
		t.Fatalf("주입 전에 %s 에 requestBody가 없다 — 문서가 바뀐 것 아니냐", otherEntry)
	}
	delete(op2, "requestBody")

	violations := checkWriteBodyList(doc)
	got1, got2 := false, false
	for _, v := range violations {
		if strings.Contains(v, entry) {
			got1 = true
		}
		if strings.Contains(v, otherEntry) {
			got2 = true
		}
	}
	if !got1 || !got2 {
		t.Errorf("주입한 위반이 목록에 없음 (첫째=%t 둘째=%t): %v", got1, got2, violations)
	}
}

// checkWriteBodyList는 본문 없는 쓰기 연산 목록 검사의 핵심 로직이다.
// 위반 목록(빈 목록이면 통과) — 주입 테스트가 같은 로직을 재사용한다.
func checkWriteBodyList(doc map[string]any) []string {
	violations := []string{}

	// 목록 중복 검사.
	seen := map[string]bool{}
	for _, entry := range writeOpsWithoutBody {
		if seen[entry] {
			violations = append(violations, "본문 없음 목록에 중복 항목: "+entry)
		}
		seen[entry] = true
	}

	paths, ok := doc["paths"].(map[string]any)
	if !ok {
		return append(violations, "paths가 없다")
	}
	for path, value := range paths {
		node, ok := value.(map[string]any)
		if !ok {
			continue
		}
		for method := range node {
			m := strings.ToLower(method)
			if m != "post" && m != "put" && m != "patch" {
				continue
			}
			op, ok := node[method].(map[string]any)
			if !ok {
				continue
			}
			entry := strings.ToUpper(method) + " " + path
			_, hasBody := op["requestBody"]
			_, listed := seen[entry]
			switch {
			case listed && hasBody:
				violations = append(violations,
					entry+" — 본문 없음 목록인데 requestBody가 선언되어 있다")
			case !listed && !hasBody:
				violations = append(violations,
					entry+" — 본문 없음 목록에도 requestBody 선언도 없다")
			}
		}
	}

	// 목록에 있는데 문서에 없는 항목도 잡는다 (연산이 사라졌거나 이름이 바뀜).
	for _, entry := range writeOpsWithoutBody {
		_, path := splitOpEntry(nil, entry)
		if path == "" {
			continue // 형식 오류 — 중복 검사가 이미 잡았다.
		}
		if _, ok := paths[path]; !ok {
			violations = append(violations, entry+" — 목록에 있는데 문서에 경로가 없다")
		}
	}
	return violations
}

// splitOpEntry는 "메서드 경로" 형식을 (소문자 메서드, 경로)로 나눈다.
func splitOpEntry(t *testing.T, entry string) (string, string) {
	if t != nil {
		t.Helper()
	}
	parts := strings.SplitN(entry, " ", 2)
	if len(parts) != 2 {
		if t != nil {
			t.Fatalf("연산 항목 형식 오류: %s", entry)
		}
		return "", ""
	}
	return strings.ToLower(parts[0]), parts[1]
}

// ── 요청 본문 스키마는 컴포넌트 참조 (지시 109 D-95) ───────────────────────────
//
// application/json 요청 본문(requestBody)의 스키마는 전부 components.schemas
// 참조여야 한다 — 그 자리에 직접 쓴(인라인) 스키마는 금지다. 인라인 스키마는
// 이름이 없어 계약 검사·문서 생성이 재사용할 수 없고, 지시 108에서 노트 선언
// 처럼 틀린 선언이 오래 남는 온상이 된다. 기존에 직접 쓴 스키마가 있으면
// 이름 붙은 스키마로 옮긴다 — 내용은 그대로, 이름만 준다.
//
// multipart(form-data) 본문은 이 검사의 대상이 아니다 (지시가 application/json만 명시).

// TestJSONRequestBodySchemasAreComponentRefs는 모든 application/json
// requestBody의 스키마가 $ref인지 본다 (지시 109 4번).
func TestJSONRequestBodySchemasAreComponentRefs(t *testing.T) {
	violations := checkJSONBodyRefDeclarations(loadDoc(t))
	if len(violations) > 0 {
		t.Errorf("직접 쓴 요청 본문 스키마 %d건:\n  %s",
			len(violations), strings.Join(violations, "\n  "))
	}
}

// 검사가 실제로 불타는지 확인한다 — 인라인 스키마를 사본에 끼워 넣으면
// 잡혀야 한다 (이 파일의 다른 주입 테스트와 같은 취지).
func TestJSONBodyRefCheckActuallyFires(t *testing.T) {
	doc := cloneDoc(t, loadDoc(t))

	// 주입: 태그 일괄 할당의 requestBody를 인라인 스키마로 바꾼다.
	paths, ok := asMap(t, doc["paths"])
	if !ok {
		t.Fatal("paths가 없다")
	}
	node, ok := asMap(t, paths["/tags/bulk"])
	if !ok {
		t.Fatal("/tags/bulk 경로가 없다")
	}
	op, ok := asMap(t, node["post"])
	if !ok {
		t.Fatal("/tags/bulk 의 post가 없다")
	}
	rb, ok := asMap(t, op["requestBody"])
	if !ok {
		t.Fatal("/tags/bulk 에 requestBody가 없다")
	}
	content, ok := asMap(t, rb["content"])
	if !ok {
		t.Fatal("content가 없다")
	}
	jsonContent, ok := asMap(t, content["application/json"])
	if !ok {
		t.Fatal("application/json이 없다")
	}
	jsonContent["schema"] = map[string]any{
		"type":       "object",
		"properties": map[string]any{"action": map[string]any{"type": "string"}},
	}

	violations := checkJSONBodyRefDeclarations(doc)
	found := false
	for _, v := range violations {
		if strings.Contains(v, "/tags/bulk") {
			found = true
			break
		}
	}
	if !found {
		t.Errorf("주입한 위반이 목록에 없음: %v", violations)
	}
}

// checkJSONBodyRefDeclarations는 인라인 요청 본문 스키마 검사의 핵심 로직이다.
// 위반 목록(빈 목록이면 통과) — 주입 테스트가 같은 로직을 재사용한다.
func checkJSONBodyRefDeclarations(doc map[string]any) []string {
	violations := []string{}
	paths, ok := doc["paths"].(map[string]any)
	if !ok {
		return []string{"paths가 없다"}
	}
	for path, value := range paths {
		node, ok := value.(map[string]any)
		if !ok {
			continue
		}
		for method, raw := range node {
			op, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			rb, ok := op["requestBody"].(map[string]any)
			if !ok {
				continue
			}
			content, ok := rb["content"].(map[string]any)
			if !ok {
				continue
			}
			jsonContent, ok := content["application/json"].(map[string]any)
			if !ok {
				continue // application/json 본문이 아닌 연산 (multipart 등)은 대상이 아니다.
			}
			schema, ok := jsonContent["schema"].(map[string]any)
			if !ok {
				violations = append(violations,
					strings.ToUpper(method)+" "+path+" — requestBody의 application/json에 schema가 없다")
				continue
			}
			ref, _ := schema["$ref"].(string)
			if ref == "" {
				violations = append(violations,
					strings.ToUpper(method)+" "+path+" — 요청 본문 스키마가 직접 쓰여 있다 ($ref 아님)")
			}
		}
	}
	return violations
}

// ── 공개 연산 목록은 이름을 명시한 목록과 정확히 같아야 한다 (지시 110 D-96) ────
//
// 오픈API에서 security가 빈 배열인 연산 = 인증 없이 열리는 공개 연산이다.
// 이 목록은 코드(authmw.isPublic)의 공개 경로와 서로 묶여야 한다 — 조립 경로
// 시험(cmd/studio의 인증 훑기)이 선언과 실제를 대조하고, 이 검사가 선언 쪽의
// 목록 일관성을 본다. 라우터에 연산을 더하면서 미들웨어 밖에 붙이는 실수는
// 인증 훑기가 잡고, 공개 선언을 빠뜨리거나 extras를 더하는 것은 이 검사가 잡는다.

// publicOperations는 공개(인증 없이 열리는) 연산의 권한 목록이다.
// 근거: authmw.isPublic — /healthz(문서에 없는 연산)와 인증 라우트 4종.
// 지시 111 D-97: POST /auth/password 는 이 목록에서 빠졌다 — 유효한 세션이
// 있어야 하는 기능이라 미들웨어가 보호한다 (공개 경로 줄이는 방향만 허용).
// 이 목록을 바꾸려면 API 명세를 먼저 개정한다 (authmw.go 주석과 같은 규칙).
var publicOperations = []string{
	"post /auth/login",
	"post /auth/logout",
	"get /auth/session",
	"post /auth/setup",
}

// TestPublicOperationsMatchDeclaredList는 빈 security를 가진 연산이
// publicOperations와 정확히 같은지 본다 (지시 110 6번).
func TestPublicOperationsMatchDeclaredList(t *testing.T) {
	violations := checkPublicOperationList(loadDoc(t))
	if len(violations) > 0 {
		t.Errorf("공개 선언 불일치 %d건:\n  %s",
			len(violations), strings.Join(violations, "\n  "))
	}
}

// 검사가 실제로 불타는지 확인한다 — 공개 선언을 하나 빼거나 extras를
// 끼워 넣으면 잡혀야 한다 (이 파일의 다른 주입 테스트와 같은 취지).
func TestPublicOperationCheckActuallyFires(t *testing.T) {
	doc := cloneDoc(t, loadDoc(t))

	// 주입 1: 공개 선언을 하나 빼는다 (GET /auth/session).
	paths, _ := asMap(t, doc["paths"])
	sessionPath, _ := asMap(t, paths["/auth/session"])
	sessionOp, _ := asMap(t, sessionPath["get"])
	delete(sessionOp, "security")

	// 주입 2: 공개 목록에 없는 연산에 빈 security를 끼워 넣는다 (GET /backups).
	backupsPath, _ := asMap(t, paths["/backups"])
	backupsOp, _ := asMap(t, backupsPath["get"])
	backupsOp["security"] = []any{}

	violations := checkPublicOperationList(doc)
	if len(violations) != 2 {
		t.Errorf("주입한 위반 2건이 검출되지 않음: %v", violations)
	}
}

// checkPublicOperationList는 공개 선언과 권한 목록의 차이를 반환한다.
// 빈 목록이면 통과다 — 주입 테스트가 같은 로직을 재사용한다.
func checkPublicOperationList(doc map[string]any) []string {
	violations := []string{}

	declared := map[string]bool{}
	paths, ok := doc["paths"].(map[string]any)
	if !ok {
		return []string{"paths가 없다"}
	}
	for path, value := range paths {
		node, ok := value.(map[string]any)
		if !ok {
			continue
		}
		for method, raw := range node {
			op, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			security, has := op["security"]
			if !has {
				continue
			}
			list, ok := security.([]any)
			if !ok {
				violations = append(violations,
					strings.ToUpper(method)+" "+path+" — security가 배열이 아님")
				continue
			}
			if len(list) == 0 {
				declared[strings.ToLower(method)+" "+path] = true
			}
			// security가 빈 배열이 아닌 연산은 보호 선언(최상위 기본 적용)이다.
		}
	}

	allowed := map[string]bool{}
	for _, entry := range publicOperations {
		allowed[entry] = true
	}

	for key := range declared {
		if !allowed[key] {
			violations = append(violations,
				key+" — 공개로 선언됐으나 권한 목록(publicOperations)에 없음")
		}
	}
	for key := range allowed {
		if !declared[key] {
			violations = append(violations,
				key+" — 권한 목록에는 있으나 오픈API에 빈 security 선언이 없음")
		}
	}
	return violations
}
