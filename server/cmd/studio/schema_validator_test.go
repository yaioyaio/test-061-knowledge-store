// 계약 테스트용 스키마 검사기 (지시 66 H3) — 테스트 전용, 표준 라이브러리만 사용.
//
// 지원: $ref(components.schemas), type(object·array·string·number·integer·boolean),
// nullable, required, properties, items, enum. oneOf는 금지(지시 H3).
// 규칙: required 누락 실패 / 타입 불일치 실패 / 스키마에 없는 필드 있으면 실패.
package main

import (
	"encoding/json"
	"fmt"
	"strings"
)

// schemaValidator는 OpenAPI 3.1 부분 집합 스키마로 JSON 값을 검사한다.
type schemaValidator struct {
	schemas map[string]json.RawMessage // components.schemas 이름 → 원본
}

// newSchemaValidator는 컴포넌트 스키마 모음으로 검사기를 만든다.
func newSchemaValidator(schemas map[string]json.RawMessage) *schemaValidator {
	return &schemaValidator{schemas: schemas}
}

// validate는 값이 스키마를 만족하는지 검사하고, 어기면 사유 문구를 돌려준다.
// 필드 경로는 점(.)으로 잇는다 (배열 항목은 [i]).
// 사유 형식: "필드 경로 — 사유" (지시 H4).
func (v *schemaValidator) validate(schema json.RawMessage, value any, path string) []string {
	var errs []string
	errs = append(errs, v.check(schema, value, path)...)
	return errs
}

// check는 재귀 검사 핵심이다.
func (v *schemaValidator) check(schema json.RawMessage, value any, path string) []string {
	// 스키마가 비어 있으면 어떤 값이든 통과한다 (스키마 미지정 = 자유).
	if len(schema) == 0 || string(schema) == "null" {
		return nil
	}

	var sch map[string]any
	if err := json.Unmarshal(schema, &sch); err != nil {
		return []string{fmt.Sprintf("%s — 스키마 파싱 실패: %v", path, err)}
	}

	// $ref 해석 — "#/components/schemas/이름".
	if ref, ok := sch["$ref"].(string); ok {
		name := strings.TrimPrefix(ref, "#/components/schemas/")
		raw, exists := v.schemas[name]
		if !exists {
			return []string{fmt.Sprintf("%s — $ref 대상을 찾을 수 없음: %s", path, ref)}
		}
		return v.check(raw, value, path)
	}

	// 타입 검사.
	typ, _ := sch["type"].(string)
	if typ != "" {
		if !v.typeMatches(typ, value) {
			return []string{fmt.Sprintf("%s — 타입 불일치: 기대 %s, 실제 %T", path, typ, value)}
		}
		// 타입이 맞으면 세부 검사로 들어간다.
		switch typ {
		case "object":
			return v.checkObject(sch, value, path)
		case "array":
			return v.checkArray(sch, value, path)
		case "string":
			return v.checkString(sch, value, path)
		}
	}

	// 타입이 없으면 어떤 값이든 통과 (스키마가 타입만 제한하는 경우).
	return nil
}

// typeMatches는 값이 선언 타입과 맞는지 본다.
func (v *schemaValidator) typeMatches(typ string, value any) bool {
	switch typ {
	case "object":
		_, ok := value.(map[string]any)
		return ok
	case "array":
		_, ok := value.([]any)
		return ok
	case "string":
		_, ok := value.(string)
		return ok
	case "number":
		switch value.(type) {
		case float64, int, json.Number:
			return true
		}
		return false
	case "integer":
		switch n := value.(type) {
		case float64:
			return n == float64(int64(n))
		case int:
			return true
		case json.Number:
			_, err := n.Int64()
			return err == nil
		}
		return false
	case "boolean":
		_, ok := value.(bool)
		return ok
	}
	// 모르는 타입은 통과로 본다 (관대하게 — 지시는 모서리 금지지만 미지원 타입은 검사 안 함).
	return true
}

// checkObject는 객체 검사용이다: 필수 필드, 속성 타입, 모르는 필드.
func (v *schemaValidator) checkObject(sch map[string]any, value any, path string) []string {
	obj, ok := value.(map[string]any)
	if !ok {
		return []string{fmt.Sprintf("%s — 객체가 아님: %T", path, value)}
	}

	var errs []string

	// 필수 필드 확인.
	if req, ok := sch["required"].([]any); ok {
		for _, r := range req {
			name, _ := r.(string)
			if name == "" {
				continue
			}
			if _, exists := obj[name]; !exists {
				errs = append(errs, fmt.Sprintf("%s.%s — 필수 필드 누락", path, name))
			}
		}
	}

	// 속성 검사.
	props, _ := sch["properties"].(map[string]any)
	if props == nil {
		// 속성 정의가 없으면 모든 필드 통과 (자유 객체).
		return errs
	}

	// 스키마에 없는 필드 = 실패 (지시 H3).
	for key := range obj {
		if _, ok := props[key]; !ok {
			errs = append(errs, fmt.Sprintf("%s.%s — 스키마에 없는 필드", path, key))
		}
	}

	// 각 속성의 타입 검사.
	for key, propSchema := range props {
		val, exists := obj[key]
		if !exists {
			continue // 없는 필드는 필수 검사에서 다룸
		}
		// nullable 처리: 값이 nil이면 통과 (선언 시).
		if val == nil {
			if ps, ok := propSchema.(map[string]any); ok {
				if nullable, ok := ps["nullable"].(bool); ok && nullable {
					continue
				}
			}
			errs = append(errs, fmt.Sprintf("%s.%s — 필드가 null인데 nullable 아님", path, key))
			continue
		}
		ps, ok := propSchema.(json.RawMessage)
		_ = ps
		_ = ok
		// propSchema는 이미 map으로 파싱됨 — 다시RawMessage로 만들어 검사.
		raw, err := json.Marshal(propSchema)
		if err != nil {
			errs = append(errs, fmt.Sprintf("%s.%s — 속성 스키마 직렬화 실패: %v", path, key, err))
			continue
		}
		errs = append(errs, v.check(raw, val, path+"."+key)...)
	}

	return errs
}

// checkArray는 배열 검사용이다: 항목 스키마로 각 원소 검사.
func (v *schemaValidator) checkArray(sch map[string]any, value any, path string) []string {
	arr, ok := value.([]any)
	if !ok {
		return []string{fmt.Sprintf("%s — 배열이 아님: %T", path, value)}
	}

	items, hasItems := sch["items"]
	if !hasItems {
		return nil // 항목 스키마 없으면 자유 배열
	}

	raw, err := json.Marshal(items)
	if err != nil {
		return []string{fmt.Sprintf("%s — 항목 스키마 직렬화 실패: %v", path, err)}
	}

	var errs []string
	for i, item := range arr {
		errs = append(errs, v.check(raw, item, fmt.Sprintf("%s[%d]", path, i))...)
	}
	return errs
}

// checkString은 문자열 세부 검사다: enum.
func (v *schemaValidator) checkString(sch map[string]any, value any, path string) []string {
	str, ok := value.(string)
	if !ok {
		return []string{fmt.Sprintf("%s — 문자열이 아님: %T", path, value)}
	}

	if enum, ok := sch["enum"].([]any); ok && len(enum) > 0 {
		found := false
		for _, e := range enum {
			if es, ok := e.(string); ok && es == str {
				found = true
				break
			}
		}
		if !found {
			errs := []string{fmt.Sprintf("%s — enum 값 아님: %q", path, str)}
			return errs
		}
	}
	return nil
}
