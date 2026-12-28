// 지시 62 C4 — 호스트 가드 통합 테스트 (R-AUTH-4).
// 조립 경로(buildApp)로 띄운 라우터에 Host·Origin을 바꿔 가며 거부를 확인한다.
package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// TestE2EHostGuard는 조립된 라우터에서 호스트 가드 동작을 검증한다.
func TestE2EHostGuard(t *testing.T) {
	env := newE2EEnv(t, nil)

	tests := []struct {
		name        string
		host        string
		origin      string
		method      string
		path        string
		wantStatus  int
		wantBodyHas string // 본문에 있으면 안 되는 값 (빈 문자열이면 검사 안 함)
	}{
		// 정상 Host — 통과 (인증 미들웨어 전이라 401이 정상 — 호스트 가드는 통과).
		{"허용된 Host (healthz)", "127.0.0.1", "", http.MethodGet, "/healthz", http.StatusOK, ""},
		{"허용된 Host (buckets, 인증 없음)", "localhost:3000", "", http.MethodGet, "/api/v1/buckets", http.StatusUnauthorized, ""},
		{"허용된 Host (setup, 본문 없음)", "localhost", "", http.MethodPost, "/api/v1/auth/setup", http.StatusBadRequest, ""},

		// 거부된 Host — 403.
		{"거부된 Host (healthz)", "evil.example", "", http.MethodGet, "/healthz", http.StatusForbidden, "evil.example"},
		{"거부된 Host (buckets)", "evil.example", "", http.MethodGet, "/api/v1/buckets", http.StatusForbidden, "evil.example"},
		{"거부된 Host (setup)", "evil.example", "", http.MethodPost, "/api/v1/auth/setup", http.StatusForbidden, "evil.example"},

		// 거부된 Origin — 403.
		{"거부된 Origin (POST)", "localhost:3000", "http://evil.example", http.MethodPost, "/api/v1/buckets", http.StatusForbidden, "evil.example"},
		{"Origin null", "localhost:3000", "null", http.MethodPost, "/api/v1/buckets", http.StatusForbidden, ""},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, tt.path, nil)
			req.Host = tt.host
			if tt.origin != "" {
				req.Header.Set("Origin", tt.origin)
			}

			rr := httptest.NewRecorder()
			env.handler.ServeHTTP(rr, req)

			if rr.Code != tt.wantStatus {
				t.Errorf("Host=%q Origin=%q status = %d, want %d (본문: %s)",
					tt.host, tt.origin, rr.Code, tt.wantStatus, truncate(string(rr.Body.Bytes()), 200))
			}
			// 거부 응답 본문에 보낸 값이 없어야 한다.
			if tt.wantBodyHas != "" && strings.Contains(rr.Body.String(), tt.wantBodyHas) {
				t.Errorf("거부 본문에 보낸 값 있음: %s", truncate(string(rr.Body.Bytes()), 200))
			}
		})
	}
}
