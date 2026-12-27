package logging

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// TestEmitProducesSingleLineJSON은 이벤트가 JSON 한 줄로 직렬화되는지 검증한다.
func TestEmitProducesSingleLineJSON(t *testing.T) {
	var buf bytes.Buffer
	l := WithWriter(&buf)
	l.Info("server started")

	lines := strings.Split(strings.TrimSpace(buf.String()), "\n")
	if len(lines) != 1 {
		t.Fatalf("줄 수=%d, 기대 1 — %q", len(lines), buf.String())
	}

	var e map[string]any
	if err := json.Unmarshal(buf.Bytes(), &e); err != nil {
		t.Fatalf("JSON 파싱 실패: %v — %q", err, buf.String())
	}
	for _, field := range []string{"ts", "level", "svc", "msg"} {
		if _, ok := e[field]; !ok {
			t.Errorf("공통 필수 필드 누락: %s", field)
		}
	}
	if e["svc"] != "api" {
		t.Errorf("svc=%v, 기대 api", e["svc"])
	}
	if e["level"] != "info" {
		t.Errorf("level=%v, 기대 info", e["level"])
	}
}

// TestErrorIncludesErrField는 error 레벨이 err 필드를 갖는지 검증한다.
func TestErrorIncludesErrField(t *testing.T) {
	var buf bytes.Buffer
	l := WithWriter(&buf)
	l.Error("database connection failed", context.DeadlineExceeded)

	var e map[string]any
	_ = json.Unmarshal(buf.Bytes(), &e)
	if e["level"] != "error" {
		t.Errorf("level=%v", e["level"])
	}
	if e["err"] == nil || e["err"] == "" {
		t.Error("err 필드 누락")
	}
}

// TestWithRequestInjectsCorrelationFields는 요청 상관 필드 주입을 검증한다.
func TestWithRequestInjectsCorrelationFields(t *testing.T) {
	var buf bytes.Buffer
	l := WithWriter(&buf).WithRequest("01J8ZK7R9W", "GET /api/v1/buckets", 200, 15*time.Millisecond)
	l.Info("request completed")

	var e map[string]any
	_ = json.Unmarshal(buf.Bytes(), &e)
	if e["traceId"] != "01J8ZK7R9W" {
		t.Errorf("traceId=%v", e["traceId"])
	}
	if e["req"] != "GET /api/v1/buckets" {
		t.Errorf("req=%v", e["req"])
	}
	if e["status"] != float64(200) {
		t.Errorf("status=%v", e["status"])
	}
	if e["elapsedMs"] != float64(15) {
		t.Errorf("elapsedMs=%v", e["elapsedMs"])
	}
}

// TestWithJobInjectsJobFields는 잡 상관 필드 주입을 검증한다.
func TestWithJobInjectsJobFields(t *testing.T) {
	var buf bytes.Buffer
	l := WithWriter(&buf).WithJob("job-01J8ZK5P8T", "bkt-01J8ZK4N2R")
	l.Info("ingest started")

	var e map[string]any
	_ = json.Unmarshal(buf.Bytes(), &e)
	if e["jobId"] != "job-01J8ZK5P8T" {
		t.Errorf("jobId=%v", e["jobId"])
	}
	if e["bucketId"] != "bkt-01J8ZK4N2R" {
		t.Errorf("bucketId=%v", e["bucketId"])
	}
}

// TestMaskSecretsRedactsSensitiveKeys는 시크릿 마스킹을 검증한다.
func TestMaskSecretsRedactsSensitiveKeys(t *testing.T) {
	cases := []struct {
		input    string
		expected string
	}{
		{"password=hunter2", "[REDACTED]"},
		{"Bearer token123", "[REDACTED]"},
		{"api_key=sk-...", "[REDACTED]"},
		{"normal message", "normal message"},
		{"user agent chrome", "user agent chrome"},
	}
	for _, c := range cases {
		if got := MaskSecrets(c.input); got != c.expected {
			t.Errorf("MaskSecrets(%q)=%q, 기대 %q", c.input, got, c.expected)
		}
	}
}

// TestTraceIDContextRoundTrip은 컨텍스트 traceId 왕복을 검증한다.
func TestTraceIDContextRoundTrip(t *testing.T) {
	ctx := context.Background()
	if got := TraceIDFromContext(ctx); got != "" {
		t.Errorf("빈 컨텍스트에서 %q 반환", got)
	}
	ctx = WithTraceID(ctx, "01J8ZK7R9W")
	if got := TraceIDFromContext(ctx); got != "01J8ZK7R9W" {
		t.Errorf("왕복 실패: %q", got)
	}
}
