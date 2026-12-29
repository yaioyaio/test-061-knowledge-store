package authmw

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// 스텁 검증기 — 토큰 "valid-token"만 허용.
type stubValidator struct{}

func (s *stubValidator) ValidateSessionToken(r *http.Request, token string) string {
	if token != "valid-token" {
		return ""
	}
	return "session-id"
}

// TestPublicPathsPass는 공개 경로가 통과하는지 검증한다.
func TestPublicPathsPass(t *testing.T) {
	mw := New(&stubValidator{})
	called := false
	handler := mw(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		w.WriteHeader(http.StatusOK)
	}))

	// 지시 111 D-97: /api/v1/auth/password 는 공개 목록에서 빠졌다 —
	// 유효한 세션이 있어야 하는 기능이라 미들웨어가 보호한다 (접근통제 강화).
	publicPaths := []string{
		"/healthz",
		"/api/v1/auth/setup",
		"/api/v1/auth/login",
		"/api/v1/auth/logout",
		"/api/v1/auth/session",
	}

	for _, path := range publicPaths {
		called = false
		req := httptest.NewRequest(http.MethodGet, path, nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)

		if !called {
			t.Errorf("공개 경로 거부: %s", path)
		}
	}
}

// TestProtectedPathRequiresSession는 보호 경로가 세션 없이는 401인지 검증한다.
func TestProtectedPathRequiresSession(t *testing.T) {
	mw := New(&stubValidator{})
	handler := mw(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	protectedPaths := []string{
		"/api/v1/search",
		"/api/v1/stores",
		"/api/v1/nodes/ws1:b:n1",
		"/api/v1/openapi.json",
		// 태그 규칙 관리 (지시 30 D-18) — 다른 변경 엔드포인트와 동일한 보호.
		"/api/v1/tags/rules",
		"/api/v1/tags/rules/trr-00000000000000000000000000",
	}

	for _, path := range protectedPaths {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)

		if rec.Code != http.StatusUnauthorized {
			t.Errorf("세션 없는 보호 경로 = %d, 기대 401: %s", rec.Code, path)
		}
	}
}

// TestValidSessionPasses는 유효 세션이 통과하는지 검증한다.
func TestValidSessionPasses(t *testing.T) {
	mw := New(&stubValidator{})
	called := false
	handler := mw(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		w.WriteHeader(http.StatusOK)
	}))

	req := httptest.NewRequest(http.MethodGet, "/api/v1/search", nil)
	req.AddCookie(&http.Cookie{Name: "studio_session", Value: "valid-token"})
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if !called {
		t.Error("유효 세션인데 거부됨")
	}
	if rec.Code != http.StatusOK {
		t.Errorf("상태 = %d, 기대 200", rec.Code)
	}
}

// TestInvalidSessionRejected는 잘못된 세션이 401인지 검증한다.
func TestInvalidSessionRejected(t *testing.T) {
	mw := New(&stubValidator{})
	handler := mw(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	req := httptest.NewRequest(http.MethodGet, "/api/v1/search", nil)
	req.AddCookie(&http.Cookie{Name: "studio_session", Value: "invalid-token"})
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusUnauthorized {
		t.Errorf("상태 = %d, 기대 401", rec.Code)
	}
}

// TestExpiredSessionRejected는 만료 세션(검증기 빈 반환)이 401인지 검증한다.
func TestExpiredSessionRejected(t *testing.T) {
	mw := New(&stubValidator{})
	handler := mw(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	// 형식은 맞지만 검증기에서 만료로 판정
	req := httptest.NewRequest(http.MethodGet, "/api/v1/search", nil)
	req.AddCookie(&http.Cookie{Name: "studio_session", Value: "expired-format-token"})
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusUnauthorized {
		t.Errorf("상태 = %d, 기대 401", rec.Code)
	}
}
