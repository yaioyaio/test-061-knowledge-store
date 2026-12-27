package openapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// TestSpecJSONIsValid은 임베드된 OpenAPI JSON이 파싱 가능한지 검증한다.
func TestSpecJSONIsValid(t *testing.T) {
	data, err := SpecJSON()
	if err != nil {
		t.Fatalf("스펙 읽기 실패: %v", err)
	}

	var doc map[string]any
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("JSON 파싱 실패: %v", err)
	}

	// 필수 필드 확인
	for _, field := range []string{"openapi", "info", "paths"} {
		if _, ok := doc[field]; !ok {
			t.Errorf("필드 누락: %s", field)
		}
	}

	// 오픈스펙 버전 확인 (API 명세 §6.1: OpenAPI 3.1)
	if v, ok := doc["openapi"].(string); !ok || v != "3.1.0" {
		t.Errorf("openapi=%v, 기대 3.1.0", doc["openapi"])
	}
}

// TestEndpointCount는 오퍼레이션 수가 API 명세와 일치하는지 검증한다.
// 원본: API 명세 §4(72종) + §5 인증(5종) = 77종
func TestEndpointCount(t *testing.T) {
	data, err := SpecJSON()
	if err != nil {
		t.Fatalf("스펙 읽기 실패: %v", err)
	}

	var doc struct {
		Paths map[string]map[string]json.RawMessage `json:"paths"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("파싱 실패: %v", err)
	}

	count := 0
	for _, methods := range doc.Paths {
		for m := range methods {
			switch m {
			case "get", "post", "put", "patch", "delete":
				count++
			}
		}
	}

	if count != 77 {
		t.Errorf("오퍼레이션 수 = %d, 기대 77 (API 명세 §4 72종 + §5 인증 5종)", count)
	}
}

// TestHandlerServesJSON은 핸들러가 올바른 Content-Type으로 서빙하는지 검증한다.
func TestHandlerServesJSON(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/api/v1/openapi.json", nil)
	rec := httptest.NewRecorder()

	Handler(rec, req)

	if ct := rec.Header().Get("Content-Type"); ct != "application/json; charset=utf-8" {
		t.Errorf("Content-Type=%q", ct)
	}
	if rec.Code != http.StatusOK {
		t.Errorf("상태=%d, 기대 200", rec.Code)
	}

	var doc map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
		t.Fatalf("본문 JSON 파싱 실패: %v", err)
	}
}

// TestAuthEndpointsExist는 인증 5종이 스펙에 있는지 검증한다 (API 명세 §5).
func TestAuthEndpointsExist(t *testing.T) {
	data, err := SpecJSON()
	if err != nil {
		t.Fatalf("스펙 읽기 실패: %v", err)
	}

	var doc struct {
		Paths map[string]map[string]json.RawMessage `json:"paths"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("파싱 실패: %v", err)
	}

	authPaths := []string{
		"/auth/setup",
		"/auth/login",
		"/auth/logout",
		"/auth/password",
		"/auth/session",
	}
	for _, p := range authPaths {
		if _, ok := doc.Paths[p]; !ok {
			t.Errorf("인증 경로 누락: %s", p)
		}
	}
}