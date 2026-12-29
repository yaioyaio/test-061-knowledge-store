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

// TestE2EHostGuardAllowedHostsConfig는 지시 63 E1 — AppConfig.AllowedHosts로
// 허용 목록을 준 조립에서 그 이름의 Host가 통과하고 주지 않으면 거부되는지 검증한다.
// 환경변수에 의존하지 않는다 (조립이 직접 읽지 않는다).
func TestE2EHostGuardAllowedHostsConfig(t *testing.T) {
	// 지시 99 D-85: 격리 스키마 풀이다. 이 테스트는 행을 쓰지 않지만 조립이
	// 같은 풀을 받으므로 개발 스키마를 넘기지 않는다.
	pool, _ := e2eIsolatedPool(t)

	// 폴더 경로는 임시 폴더를 전부 채워 넘긴다 (지시 78 D-64). 비워 두면 조립이
	// 기본값(상대 경로)을 쓰고 그건 테스트의 현재 폴더 기준이 된다 — 이 테스트가
	// 서버 패키지 폴더에 ws-local/notes 를 만들었던 이유가 그것이다.
	paths, _ := e2eTempPaths(t)

	app, err := buildApp(AppConfig{
		Pool:         pool,
		AllowedHosts: []string{"myhost.local"},
		Paths:        paths,
	})
	if err != nil {
		t.Fatalf("조립 실패: %v", err)
	}
	defer app.Cleanup()

	tests := []struct {
		name       string
		host       string
		wantStatus int
	}{
		{"허용 목록에 있는 이름 통과", "myhost.local", http.StatusOK},
		{"기본 목록도 유지", "localhost", http.StatusOK},
		{"목록에 없는 이름 거부", "other.example", http.StatusForbidden},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "/healthz", nil)
			req.Host = tt.host
			rr := httptest.NewRecorder()
			app.Handler.ServeHTTP(rr, req)
			if rr.Code != tt.wantStatus {
				t.Errorf("Host=%q 상태 = %d, 기대 %d", tt.host, rr.Code, tt.wantStatus)
			}
		})
	}
}
