// Package problem은 RFC 9457 Problem Details 에러 응답의 공통 직렬화를 담당한다.
// 규격: API 명세 §2.4 — 수동 직렬화(프레임워크 지원 의존 금지).
// 세 언어(Go·Python·Rust)가 같은 형식을 내야 프런트가 한 분기로 처리할 수 있다.
// 코딩 규칙 §1.3: "공통 직렬화 함수를 언어별로 1개씩 두고 복붙 금지".
package problem

import (
	"encoding/json"
	"net/http"
	"strings"
)

// Problem은 RFC 9457 형식의 에러 본문이다.
// 필드 순서가 API 명세 §2.4 예시와 일치해야 한다 (직렬화 안정성).
type Problem struct {
	Type        string `json:"type"`
	Title       string `json:"title"`
	Status      int    `json:"status"`
	Detail      string `json:"detail,omitempty"`
	Instance    string `json:"instance,omitempty"`
	Requirement string `json:"requirement,omitempty"`
	TraceID     string `json:"traceId,omitempty"`
}

// ErrorCode는 문서화된 에러 코드 상수다 (API 명세 §2.4 표).
// 새 코드 추가 시 API 명세를 먼저 개정한다 (코딩 규칙 §1.1).
const (
	CodeValidationFailed             = "validation-failed"
	CodeInvalidGID                   = "invalid-gid"
	CodeSessionExpired               = "session-expired"
	CodeSingleUserLocked             = "single-user-locked"
	CodeBucketNotFound               = "bucket-not-found"
	CodeBucketArchived               = "bucket-archived"
	CodeNodeNotFound                 = "node-not-found"
	CodeStoreBusy                    = "store-busy"
	CodeBucketNotEmpty               = "bucket-not-empty"
	CodeMigrationInProgress          = "migration-in-progress"
	CodeUploadTooLarge               = "upload-too-large"
	CodePhysicalIntegrationForbidden = "physical-integration-forbidden"
	CodeRateLimited                  = "rate-limited"
	CodeInternalError                = "internal-error"
	CodeStoreUnavailable             = "store-unavailable"
	CodeLLMBackendUnavailable        = "llm-backend-unavailable"
	// CodeNotImplemented는 아직 구현되지 않은 기능 (지시 24 D-6) — 501.
	// 아무 일도 하지 않으면서 성공을 돌려주는 거짓 성공 응답을 막는다.
	CodeNotImplemented = "not-implemented"
)

// baseURL은 type 필드의 접두사다 (API 명세 §2.4 예시 기준).
const baseURL = "https://knowledge-studio.dev/errors/"

// New는 기본 Problem을 만든다. 호출자가 부가 필드를 채워 반환한다.
// 코드→제목 매핑은 문서화 표를 따르므로 title은 코드의 가독형으로 자동 생성한다.
func New(code string, status int) Problem {
	return Problem{
		Type:   baseURL + code,
		Title:  titleFromCode(code),
		Status: status,
	}
}

// Write는 Problem을 HTTP 응답으로 직렬화해 보낸다.
// Content-Type은 application/problem+json (RFC 9457 표준).
func Write(w http.ResponseWriter, problem Problem) {
	w.Header().Set("Content-Type", "application/problem+json")
	w.WriteHeader(problem.Status)
	_ = json.NewEncoder(w).Encode(problem)
}

// titleFromCode는 에러 코드를 제목으로 변환한다.
// 예: "store-busy" → "Store Busy". 문서 표의 제목 형식을 따른다.
func titleFromCode(code string) string {
	words := splitKebab(code)
	for i, w := range words {
		if len(w) > 0 {
			words[i] = strings.ToUpper(w[:1]) + w[1:]
		}
	}
	return joinWords(words)
}
