package problem

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// TestNewBuildsDocumentedShape는 New가 API 명세 §2.4 예시 형식을 만드는지 검증한다.
func TestNewBuildsDocumentedShape(t *testing.T) {
	p := New(CodeStoreBusy, http.StatusConflict)
	if p.Type != baseURL+CodeStoreBusy {
		t.Errorf("type=%q, 기대 %q", p.Type, baseURL+CodeStoreBusy)
	}
	if p.Title != "Store Busy" {
		t.Errorf("title=%q, 기대 %q", p.Title, "Store Busy")
	}
	if p.Status != http.StatusConflict {
		t.Errorf("status=%d, 기대 %d", p.Status, http.StatusConflict)
	}
}

// TestWriteSerializesProblemDetails는 Write가 RFC 9457 응답을 보내는지 검증한다.
func TestWriteSerializesProblemDetails(t *testing.T) {
	p := New(CodeBucketNotFound, http.StatusNotFound)
	p.Detail = "버킷 'bkt-01J8ZK4N2R'을 찾을 수 없습니다."
	p.Instance = "/api/v1/buckets/bkt-01J8ZK4N2R"
	p.Requirement = "R-BKT"
	p.TraceID = "01J8ZK7R9W"

	rec := httptest.NewRecorder()
	Write(rec, p)

	if ct := rec.Header().Get("Content-Type"); ct != "application/problem+json" {
		t.Errorf("Content-Type=%q, 기대 application/problem+json", ct)
	}
	if rec.Code != http.StatusNotFound {
		t.Errorf("상태=%d, 기대 %d", rec.Code, http.StatusNotFound)
	}

	var decoded map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &decoded); err != nil {
		t.Fatalf("본문 역직렬화 실패: %v", err)
	}
	for _, field := range []string{"type", "title", "status", "detail", "instance", "requirement", "traceId"} {
		if _, ok := decoded[field]; !ok {
			t.Errorf("필드 누락: %s", field)
		}
	}
}

// TestWriteOmitsEmptyFields는 빈 필드가 본문에 싣지 않는지 검증한다 (omitempty).
func TestWriteOmitsEmptyFields(t *testing.T) {
	p := New(CodeInternalError, http.StatusInternalServerError)

	rec := httptest.NewRecorder()
	Write(rec, p)

	body := rec.Body.String()
	for _, field := range []string{"detail", "instance", "requirement", "traceId"} {
		if strings.Contains(body, `"`+field+`"`) {
			t.Errorf("빈 필드가 본문에 포함됨: %s — %s", field, body)
		}
	}
}

// TestTitleFromCode는 코드→제목 변환이 문서 표 형식인지 검증한다.
func TestTitleFromCode(t *testing.T) {
	cases := []struct{ code, want string }{
		{"store-busy", "Store Busy"},
		{"validation-failed", "Validation Failed"},
		{"session-expired", "Session Expired"},
		{"physical-integration-forbidden", "Physical Integration Forbidden"},
		{"internal-error", "Internal Error"},
	}
	for _, c := range cases {
		if got := titleFromCode(c.code); got != c.want {
			t.Errorf("titleFromCode(%q)=%q, 기대 %q", c.code, got, c.want)
		}
	}
}
