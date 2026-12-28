// 스키마 검사기 단위 테스트 (지시 66 H3).
// 통과·필드 누락·타입 불일치·모르는 필드·nullable·배열 항목·$ref 7종.
package main

import (
	"encoding/json"
	"testing"
)

func mustRaw(t *testing.T, s string) json.RawMessage {
	t.Helper()
	return json.RawMessage(s)
}

func parseValue(t *testing.T, s string) any {
	t.Helper()
	var v any
	if err := json.Unmarshal([]byte(s), &v); err != nil {
		t.Fatalf("값 파싱 실패: %v", err)
	}
	return v
}

// TestValidatorPass는 맞는 값이 통과하는지 본다.
func TestValidatorPass(t *testing.T) {
	v := newSchemaValidator(map[string]json.RawMessage{})
	schema := mustRaw(t, `{"type":"object","required":["id","name"],"properties":{"id":{"type":"string"},"name":{"type":"string"}}}`)
	value := parseValue(t, `{"id":"a1","name":"버킷"}`)

	errs := v.validate(schema, value, "root")
	if len(errs) != 0 {
		t.Errorf("통과해야 하는데 실패: %v", errs)
	}
}

// TestValidatorMissingRequired는 필수 필드 누락이 실패하는지 본다.
func TestValidatorMissingRequired(t *testing.T) {
	v := newSchemaValidator(map[string]json.RawMessage{})
	schema := mustRaw(t, `{"type":"object","required":["id","name"],"properties":{"id":{"type":"string"},"name":{"type":"string"}}}`)
	value := parseValue(t, `{"id":"a1"}`)

	errs := v.validate(schema, value, "root")
	if len(errs) == 0 {
		t.Fatal("필수 필드 누락인데 통과함")
	}
	// "name" 누락 사유가 있어야 한다.
	found := false
	for _, e := range errs {
		if contains(e, "name") && contains(e, "필수") {
			found = true
		}
	}
	if !found {
		t.Errorf("name 누락 사유가 없음: %v", errs)
	}
}

// TestValidatorTypeMismatch는 타입 불일치가 실패하는지 본다.
func TestValidatorTypeMismatch(t *testing.T) {
	v := newSchemaValidator(map[string]json.RawMessage{})
	schema := mustRaw(t, `{"type":"object","properties":{"count":{"type":"integer"}}}`)
	value := parseValue(t, `{"count":"아니면안됨"}`)

	errs := v.validate(schema, value, "root")
	if len(errs) == 0 {
		t.Fatal("타입 불일치인데 통과함")
	}
}

// TestValidatorUnknownField는 스키마에 없는 필드가 실패하는지 본다.
func TestValidatorUnknownField(t *testing.T) {
	v := newSchemaValidator(map[string]json.RawMessage{})
	schema := mustRaw(t, `{"type":"object","properties":{"id":{"type":"string"}}}`)
	value := parseValue(t, `{"id":"a1","surprise":"???"}`)

	errs := v.validate(schema, value, "root")
	if len(errs) == 0 {
		t.Fatal("모르는 필드인데 통과함")
	}
	found := false
	for _, e := range errs {
		if contains(e, "surprise") && contains(e, "스키마에 없는") {
			found = true
		}
	}
	if !found {
		t.Errorf("surprise 필드 사유가 없음: %v", errs)
	}
}

// TestValidatorNullable은 null이 허용되는지 본다.
func TestValidatorNullable(t *testing.T) {
	v := newSchemaValidator(map[string]json.RawMessage{})
	// nullable: true면 null 통과.
	schemaNullable := mustRaw(t, `{"type":"object","properties":{"note":{"type":"string","nullable":true}}}`)
	valueNull := parseValue(t, `{"note":null}`)
	if errs := v.validate(schemaNullable, valueNull, "root"); len(errs) != 0 {
		t.Errorf("nullable인데 실패함: %v", errs)
	}

	// nullable 없으면 null 실패.
	schemaStrict := mustRaw(t, `{"type":"object","properties":{"note":{"type":"string"}}}`)
	if errs := v.validate(schemaStrict, valueNull, "root"); len(errs) == 0 {
		t.Error("nullable 아닌데 null이 통과함")
	}
}

// TestValidatorArrayItems는 배열 항목 검사를 본다.
func TestValidatorArrayItems(t *testing.T) {
	v := newSchemaValidator(map[string]json.RawMessage{})
	schema := mustRaw(t, `{"type":"array","items":{"type":"object","required":["gid"],"properties":{"gid":{"type":"string"},"rank":{"type":"integer"}}}}`)
	value := parseValue(t, `[{"gid":"g1","rank":1},{"gid":"g2"}]`)

	if errs := v.validate(schema, value, "root"); len(errs) != 0 {
		t.Errorf("맞는 배열인데 실패함: %v", errs)
	}

	// 항목에 필수 필드 누락.
	bad := parseValue(t, `[{"rank":1}]`)
	errs := v.validate(schema, bad, "root")
	if len(errs) == 0 {
		t.Fatal("항목 필수 필드 누락인데 통과함")
	}
}

// TestValidatorRef는 $ref 해석을 본다.
func TestValidatorRef(t *testing.T) {
	schemas := map[string]json.RawMessage{
		"Node": mustRaw(t, `{"type":"object","required":["gid"],"properties":{"gid":{"type":"string"},"label":{"type":"string"}}}`),
	}
	v := newSchemaValidator(schemas)
	schema := mustRaw(t, `{"$ref":"#/components/schemas/Node"}`)

	good := parseValue(t, `{"gid":"g1","label":"노드"}`)
	if errs := v.validate(schema, good, "root"); len(errs) != 0 {
		t.Errorf("$ref 통과해야 하는데 실패: %v", errs)
	}

	bad := parseValue(t, `{"label":"노드"}`)
	if errs := v.validate(schema, bad, "root"); len(errs) == 0 {
		t.Fatal("$ref 대상 필수 필드 누락인데 통과함")
	}
}

// contains는 부분 문자열 검사다 — 기존 merge_props_test.go의 것을 재사용한다.
