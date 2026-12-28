package openapi

import (
	"fmt"
	"sort"
	"strings"
)

// 이 파일은 오픈API 문서 자체의 구조를 검사한다 (지시 73 D-59).
//
// 왜 별도 검사인가: 기존 계약 검사(cmd/studio 의 통합 테스트)는 서버가 실제로
// 낸 응답만 본다 — 통합 테스트가 부르지 않는 응답(예: 토큰을 소진해 실행하는
// 202)은 아무도 읽지 않는다. 그 결과 v0.91 에서 깨진 $ref 세 건이 문서에
// 들어갔고 테스트는 통과했다. 문서 구조는 서버를 띄우지 않고도 검사할 수
// 있으므로 이 패키지의 단위 테스트로 묶는다 (DB 불필요).
//
// 검사 네 가지 (지시 73 (나)):
//  1. 모든 $ref 가 '#/components/schemas/이름' 형식이고 그 이름이 문서에 있다.
//  2. 2xx 응답의 content 형식에 application/problem+json 이 없다.
//  3. 4xx·5xx 응답에 content 가 있으면 형식은 application/problem+json 이다.
//  4. components.schemas 의 모든 스키마가 어딘가에서 참조된다.

// ProblemMediaType는 문제 응답 본문 형식이다 (API 명세 §6.2).
const ProblemMediaType = "application/problem+json"

// schemaRefPrefix는 스키마 참조의 유일한 접두다.
const schemaRefPrefix = "#/components/schemas/"

// 구조 검사 종류 이름 — 위반 메시지에 붙여 어느 검사인지 알린다.
const (
	checkBrokenRef  = "참조"
	check2xxProblem = "2xx 본문 형식"
	check4xxFormat  = "4xx·5xx 본문 형식"
	checkUnusedRef  = "쓰이지 않는 스키마"
)

// Violation은 구조 검사 위반 한 건이다.
type Violation struct {
	// Check는 위반을 찾아낸 검사 이름이다.
	Check string
	// Where은 위반이 있는 위치다. 응답 형식 검사(2·3)와 미사용 스키마 검사(4)는
	// 사람이 읽는 형태('PUT /path 202', 'components.schemas.이름')이고,
	// 참조 검사(1)는 문서 전체를 재귀로 훑어야 하므로 JSON 경로다
	// ('paths./migration/physical.post.responses.202.content...').
	Where string
	// Detail은 무슨 값이 어긋났는지 적는다.
	Detail string
}

// String은 위반 한 줄을 만든다.
func (v Violation) String() string {
	return fmt.Sprintf("[%s] %s: %s", v.Check, v.Where, v.Detail)
}

// CheckStructure는 오픈API 문서 구조를 검사해 위반 목록을 반환한다.
//
// 인자는 파싱된 문서다 — 검사가 문서 사본에도 같은 결과를 내는지 단위 테스트로
// 확인해야 하므로 바이트가 아니라 값으로 받는다. 반환 순서는 결정적이다
// (위반별로 정렬) — 실행마다 다른 순서로 실패하면 재현이 어려워서다.
func CheckStructure(doc map[string]any) []Violation {
	schemas := componentSchemas(doc)

	var out []Violation

	// (1) 모든 $ref 와 (4)를 위한 참조 대상 수집을 한 번의 순회로 모은다.
	// 참조 대상은 문서 전체(스키마 정의 안의 중첩 포함)에서 나온다.
	referenced := map[string]bool{}
	collectRefs(doc, "", func(where, ref string) {
		name, ok := refSchemaName(ref)
		if !ok {
			out = append(out, Violation{
				Check:  checkBrokenRef,
				Where:  where,
				Detail: fmt.Sprintf("$ref %q — 형식이 %q 이어야 한다", ref, schemaRefPrefix+"이름"),
			})
			return
		}
		referenced[name] = true
		if !schemas[name] {
			out = append(out, Violation{
				Check:  checkBrokenRef,
				Where:  where,
				Detail: fmt.Sprintf("$ref %q 의 스키마 %q 가 components.schemas 에 없음", ref, name),
			})
		}
	})

	// 오퍼레이션 응답의 본문 형식 — (2)와 (3).
	for path, methods := range fieldOf(doc, "paths") {
		for method, op := range objectOf(methods) {
			if !isOperation(method) {
				continue
			}
			where := method + " " + path
			opObj := objectOf(op)
			for code, resp := range fieldOf(opObj, "responses") {
				content := fieldOf(objectOf(resp), "content")
				if len(content) == 0 {
					continue // 본문 없는 응답 — 형식 검사 대상이 아니다.
				}
				types := make([]string, 0, len(content))
				for media := range content {
					types = append(types, media)
				}
				sort.Strings(types)

				switch {
				case isSuccessCode(code) && containsProblem(types):
					out = append(out, Violation{
						Check:  check2xxProblem,
						Where:  where + " " + code,
						Detail: fmt.Sprintf("성공 응답인데 문제 응답 형식 %q 를 적었다 (본문 형식: %s)", ProblemMediaType, strings.Join(types, ", ")),
					})
				case isErrorClass(code) && !allProblem(types):
					out = append(out, Violation{
						Check:  check4xxFormat,
						Where:  where + " " + code,
						Detail: fmt.Sprintf("오류 응답 본문 형식이 %q 이어야 한다 (적힌 형식: %s)", ProblemMediaType, strings.Join(types, ", ")),
					})
				}
			}
		}
	}

	// (4) 참조되지 않는 스키마 — 문서에 있는데 한 번도 가리키지 않는 것.
	for _, name := range sortedKeys(schemas) {
		if !referenced[name] {
			out = append(out, Violation{
				Check:  checkUnusedRef,
				Where:  "components.schemas." + name,
				Detail: "어디에서도 참조하지 않는 스키마",
			})
		}
	}

	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Check != out[j].Check {
			return out[i].Check < out[j].Check
		}
		if out[i].Where != out[j].Where {
			return out[i].Where < out[j].Where
		}
		return out[i].Detail < out[j].Detail
	})
	return out
}

// refSchemaName은 참조 문자열에서 스키마 이름을 꺼낸다.
// 이 접두 하나만 인정한다 — 다른 접두('#/paths/...', 'Job' 등)는 위반이다.
func refSchemaName(ref string) (string, bool) {
	if !strings.HasPrefix(ref, schemaRefPrefix) {
		return "", false
	}
	name := strings.TrimPrefix(ref, schemaRefPrefix)
	if name == "" || strings.Contains(name, "/") {
		return "", false
	}
	return name, true
}

// collectRefs는 문서 전체를 재귀로 훑으며 모든 "$ref" 문자열을 모은다.
// 값이 문자열이 아닌 $ref(작성 오류)는 호출자에게 알리지 않고 건너뛴다 —
// 그 경우에도 이름 검사를 못 하므로 어차피 위반 목록에 뜨지 않는 것이 아니라
// 애초에 문자열이 아니다. 이 문서는 수동 작성 JSON이라 그 형태는 없다.
func collectRefs(node any, where string, fn func(where, ref string)) {
	switch v := node.(type) {
	case map[string]any:
		for k, child := range v {
			if k == "$ref" {
				if s, ok := child.(string); ok {
					fn(orDot(where, k), s)
				}
				continue
			}
			collectRefs(child, orDot(where, k), fn)
		}
	case []any:
		for i, child := range v {
			collectRefs(child, fmt.Sprintf("%s[%d]", orDot(where, ""), i), fn)
		}
	}
}

// objectOf는 값이 객체이면 그대로, 아니면 빈 객체를 돌려준다.
func objectOf(v any) map[string]any {
	m, ok := v.(map[string]any)
	if !ok {
		return map[string]any{}
	}
	return m
}

// fieldOf는 부모 객체에서 자식 객체를 꺼낸다 — 없거나 객체가 아니면 빈 객체다.
func fieldOf(parent map[string]any, key string) map[string]any {
	return objectOf(parent[key])
}

// componentSchemas는 문서의 components.schemas 이름 집합을 돌려준다.
func componentSchemas(doc map[string]any) map[string]bool {
	out := map[string]bool{}
	for name := range fieldOf(fieldOf(doc, "components"), "schemas") {
		out[name] = true
	}
	return out
}

// isOperation은 HTTP 메서드 키인지 본다.
func isOperation(method string) bool {
	switch method {
	case "get", "post", "put", "patch", "delete":
		return true
	}
	return false
}

// isSuccessCode는 응답 코드가 2xx인지 본다 ('202', '2XX' 모두).
func isSuccessCode(code string) bool {
	return len(code) >= 1 && code[0] == '2'
}

// isErrorClass는 응답 코드가 4xx 또는 5xx인지 본다 ('4XX' 포함).
func isErrorClass(code string) bool {
	if len(code) < 1 {
		return false
	}
	return code[0] == '4' || code[0] == '5'
}

// containsProblem은 형식 목록에 문제 응답이 있는지 본다.
func containsProblem(types []string) bool {
	for _, t := range types {
		if t == ProblemMediaType {
			return true
		}
	}
	return false
}

// allProblem은 형식 목록이 모두 문제 응답인지 본다.
func allProblem(types []string) bool {
	for _, t := range types {
		if t != ProblemMediaType {
			return false
		}
	}
	return len(types) > 0
}

// sortedKeys는 문자열 키를 정렬해 돌려준다 — 검사 결과가 결정적이게 한다.
func sortedKeys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// orDot은 경로 조각을 붙인다 (빈 조각은 건너뛴다).
func orDot(where, key string) string {
	if key == "" {
		return where
	}
	if where == "" {
		return key
	}
	return where + "." + key
}
