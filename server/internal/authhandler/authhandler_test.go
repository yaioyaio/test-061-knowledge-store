package authhandler

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// TestCurrentSessionContentType은 GET /auth/session의 Content-Type을 검증한다.
func TestCurrentSessionContentType(t *testing.T) {
	// 핸들러 생성 (스토어는 nil — 미인증 응답만 테스트)
	h := &Handler{}

	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/session", nil)
	rec := httptest.NewRecorder()

	h.CurrentSession(rec, req)

	if ct := rec.Header().Get("Content-Type"); ct != "application/json; charset=utf-8" {
		t.Errorf("Content-Type=%q, 기대 application/json; charset=utf-8", ct)
	}
	if rec.Code != http.StatusOK {
		t.Errorf("상태=%d, 기대 200", rec.Code)
	}
}
