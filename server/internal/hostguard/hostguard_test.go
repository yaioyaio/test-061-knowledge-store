package hostguard

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// 기록용 로거 — 값은 출력하지 않는다.
type testLogger struct{}

func (testLogger) Warn(msg string) {}

func TestNormalizeHosts(t *testing.T) {
	tests := []struct {
		name   string
		input  []string
		want   map[string]bool
		verify func(map[string]bool) bool
	}{
		{"빈 목록", nil, map[string]bool{}, func(m map[string]bool) bool { return len(m) == 0 }},
		{"소문자", []string{"localhost"}, map[string]bool{"localhost": true}, func(m map[string]bool) bool { return m["localhost"] }},
		{"대문자", []string{"LOCALHOST"}, map[string]bool{"localhost": true}, func(m map[string]bool) bool { return m["localhost"] }},
		{"공백 제거", []string{"  localhost  "}, map[string]bool{"localhost": true}, func(m map[string]bool) bool { return m["localhost"] }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := normalizeHosts(tt.input)
			if !tt.verify(got) {
				t.Errorf("normalizeHosts(%v) = %v, 검증 실패", tt.input, got)
			}
		})
	}
}

func TestStripPort(t *testing.T) {
	tests := []struct {
		host string
		want string
	}{
		{"localhost:8080", "localhost"},
		{"localhost", "localhost"},
		{"127.0.0.1:3000", "127.0.0.1"},
		{"[::1]:8080", "[::1]"},
		{"[::1]", "[::1]"},
		{"::1", "::1"}, // 포트 없으면 그대로
	}
	for _, tt := range tests {
		t.Run(tt.host, func(t *testing.T) {
			got := stripPort(tt.host)
			if got != tt.want {
				t.Errorf("stripPort(%q) = %q, want %q", tt.host, got, tt.want)
			}
		})
	}
}

func TestIsAllowed(t *testing.T) {
	allowed := map[string]bool{"localhost": true, "127.0.0.1": true, "[::1]": true}
	tests := []struct {
		host string
		want bool
	}{
		{"localhost", true},
		{"LOCALHOST", true},
		{"127.0.0.1", true},
		{"[::1]", true},
		{"evil.example", false},
		{"127.0.0.1.evil.example", false},
		{"localhost.evil.example", false},
	}
	for _, tt := range tests {
		t.Run(tt.host, func(t *testing.T) {
			got := isAllowed(tt.host, allowed)
			if got != tt.want {
				t.Errorf("isAllowed(%q) = %v, want %v", tt.host, got, tt.want)
			}
		})
	}
}

func TestExtractHostFromOrigin(t *testing.T) {
	tests := []struct {
		origin string
		want   string
	}{
		{"http://localhost:3000", "localhost"},
		{"https://example.com", "example.com"},
		{"HTTP://LOCALHOST:8080", "localhost"},
		{"ftp://example.com", ""},
		{"", ""},
	}
	for _, tt := range tests {
		t.Run(tt.origin, func(t *testing.T) {
			got := extractHostFromOrigin(tt.origin)
			if got != tt.want {
				t.Errorf("extractHostFromOrigin(%q) = %q, want %q", tt.origin, got, tt.want)
			}
		})
	}
}

func TestParseAllowedHosts(t *testing.T) {
	tests := []struct {
		name    string
		input   string
		want    []string
		wantErr bool
	}{
		{"빈 값", "", nil, false},
		{"단일", "localhost", []string{"localhost"}, false},
		{"여러 개", "localhost,example.com", []string{"localhost", "example.com"}, false},
		{"공백 정리", "  localhost , example.com  ", []string{"localhost", "example.com"}, false},
		{"스킴 포함 오류", "http://localhost", nil, true},
		{"경로 포함 오류", "localhost/path", nil, true},
		{"와일드카드 오류", "*.example.com", nil, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := ParseAllowedHosts(tt.input)
			if (err != nil) != tt.wantErr {
				t.Errorf("ParseAllowedHosts(%q) 오류 = %v, 기대 오류 %v", tt.input, err, tt.wantErr)
			}
			// 오류 문구에 값이 없어야 한다.
			if err != nil && strings.Contains(err.Error(), tt.input) {
				t.Errorf("오류 문구에 입력 값 있음: %v", err)
			}
			if !tt.wantErr && len(got) != len(tt.want) {
				t.Errorf("ParseAllowedHosts(%q) = %v, 기대 %v", tt.input, got, tt.want)
			}
		})
	}
}

func TestMiddleware(t *testing.T) {
	log := testLogger{}
	allowed := []string{"localhost", "127.0.0.1", "[::1]"}
	handler := Middleware(allowed, log)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	tests := []struct {
		name       string
		host       string
		origin     string
		wantStatus int
	}{
		{"허용된 Host", "localhost:3000", "", http.StatusOK},
		{"허용된 Host (포트 없음)", "127.0.0.1", "", http.StatusOK},
		{"허용된 Host (IPv6)", "[::1]:8080", "", http.StatusOK},
		{"거부된 Host", "evil.example", "", http.StatusForbidden},
		{"빈 Host", "", "", http.StatusForbidden},
		{"허용된 Origin", "localhost:3000", "http://localhost:3000", http.StatusOK},
		{"거부된 Origin", "localhost:3000", "http://evil.example", http.StatusForbidden},
		{"Origin null", "localhost:3000", "null", http.StatusForbidden},
		{"Origin 스킴 오류", "localhost:3000", "ftp://localhost", http.StatusForbidden},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "/api/v1/test", nil)
			req.Host = tt.host
			if tt.origin != "" {
				req.Header.Set("Origin", tt.origin)
			}
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, req)

			if rr.Code != tt.wantStatus {
				t.Errorf("Middleware(%+v) status = %d, want %d", tt, rr.Code, tt.wantStatus)
			}
			// 거부 시 본문에 보낸 값이 없어야 한다.
			if rr.Code == http.StatusForbidden {
				body := rr.Body.String()
				if tt.host != "" && contains(body, tt.host) {
					t.Errorf("거부 본문에 Host 값 있음: %s", body)
				}
				if tt.origin != "" && contains(body, tt.origin) {
					t.Errorf("거부 본문에 Origin 값 있음: %s", body)
				}
			}
		})
	}
}

func contains(s, substr string) bool {
	return len(s) >= len(substr) && (s == substr || len(s) > len(substr) && findSubstring(s, substr))
}

func findSubstring(s, substr string) bool {
	for i := 0; i <= len(s)-len(substr); i++ {
		if s[i:i+len(substr)] == substr {
			return true
		}
	}
	return false
}

// TestDenyUsesProblemFormat은 지시 63 E1 — 거부 응답이 문제 패키지의 표준 형식이고
// 코드가 host-not-allowed인지, 본문에 보낸 값이 없는지 검증한다.
func TestDenyUsesProblemFormat(t *testing.T) {
	log := testLogger{}
	handler := Middleware([]string{"localhost"}, log)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	req := httptest.NewRequest("GET", "/api/v1/test", nil)
	req.Host = "evil.example"
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Fatalf("상태 코드 = %d, 기대 403", rr.Code)
	}
	if ct := rr.Header().Get("Content-Type"); ct != "application/problem+json" {
		t.Errorf("Content-Type = %q, 기대 application/problem+json", ct)
	}
	body := rr.Body.String()
	if !strings.Contains(body, "host-not-allowed") {
		t.Errorf("본문에 코드가 없음: %s", body)
	}
	if !strings.Contains(body, `"type":"https://knowledge-studio.dev/errors/host-not-allowed"`) {
		t.Errorf("본문에 타입이 없음: %s", body)
	}
	// 본문에 요청이 보낸 Host 값이 없어야 한다.
	if strings.Contains(body, "evil.example") {
		t.Errorf("본문에 보낸 Host 값 있음: %s", body)
	}
}
