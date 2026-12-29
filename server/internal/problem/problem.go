// Package problem은 RFC 9457 Problem Details 에러 응답의 공통 직렬화를 담당한다.
// 규격: API 명세 §2.4 — 수동 직렬화(프레임워크 지원 의존 금지).
// 세 언어(Go·Python·Rust)가 같은 형식을 내야 프런트가 한 분기로 처리할 수 있다.
// 코딩 규칙 §1.3: "공통 직렬화 함수를 언어별로 1개씩 두고 복붙 금지".
package problem

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
)

// Problem은 RFC 9457 형식의 에러 본문이다.
// 필드 순서가 API 명세 §2.4 예시와 일치해야 한다 (직렬화 안정성).
// Extensions는 RFC 9457 확장 멤버다 — 지시 32 D-22 확인 토큰·미리보기 등
// 도메인별 부가 정보를 싣는다. 비어 있으면 직렬화되지 않는다.
type Problem struct {
	Type        string         `json:"type"`
	Title       string         `json:"title"`
	Status      int            `json:"status"`
	Detail      string         `json:"detail,omitempty"`
	Instance    string         `json:"instance,omitempty"`
	Requirement string         `json:"requirement,omitempty"`
	TraceID     string         `json:"traceId,omitempty"`
	Extensions  map[string]any `json:"-"`
}

// MarshalJSON은 표준 필드 뒤에 확장 멤버를 붙인다 (필드 순서 안정성 유지).
func (p Problem) MarshalJSON() ([]byte, error) {
	type plain Problem // 재귀 방지 — 별칭 타입은 태그·메서드 없이 직렬화
	base := struct {
		plain
		Extensions map[string]any `json:"-"`
	}{plain: plain(p), Extensions: p.Extensions}

	data, err := json.Marshal(struct {
		plain
	}{plain: base.plain})
	if err != nil {
		return nil, err
	}
	if len(p.Extensions) == 0 {
		return data, nil
	}
	// } 직전에 확장 멤버를 붙인다 — 표준 필드 순서를 유지한다.
	if data[len(data)-1] != '}' {
		return nil, errors.New("problem: 예상치 못한 직렬화 결과")
	}
	trimmed := data[:len(data)-1]
	if len(trimmed) > 1 { // 비어 있지 않은 객체
		trimmed = append(trimmed, ',')
	}
	extStart := len(trimmed)
	for k, v := range p.Extensions {
		kv, err := json.Marshal(map[string]any{k: v})
		if err != nil {
			return nil, err
		}
		// {"k":v} 에서 중괄호를 벗긴다.
		kv = kv[1 : len(kv)-1]
		trimmed = append(trimmed, kv...)
		trimmed = append(trimmed, ',')
	}
	trimmed = trimmed[:len(trimmed)-1] // 마지막 쉼표 제거
	trimmed = append(trimmed, '}')
	_ = extStart
	return trimmed, nil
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
	// CodeNotFound는 대상을 찾을 수 없는 일반 404 (지시 112 D-98 3번).
	// 버킷·노드처럼 이름 붙은 코드가 있는 자원은 그쪽을 쓴다 — 이 코드는
	// 위키 페이지·태그 규칙·작업 공간 등 일반 대상에 쓴다 (명세 2.4절 표).
	CodeNotFound = "not-found"
	// CodeNotImplemented는 아직 구현되지 않은 기능 (지시 24 D-6) — 501.
	// 아무 일도 하지 않으면서 성공을 돌려주는 거짓 성공 응답을 막는다.
	CodeNotImplemented = "not-implemented"
	// CodeHostNotAllowed는 호스트 가드 거부 (지시 63 D-49, R-AUTH-4) — 403.
	// 다른 403(single-user-locked)과 구분한다. 본문에 요청이 보낸 Host·Origin 값을 싣지 않는다.
	CodeHostNotAllowed = "host-not-allowed"
	// CodeIdempotencyKeyConflict는 같은 멱등 키가 다른 대상에 이미 쓰인 때 (지시 98 D-84) — 409.
	// 명세 2.5절: 대상(버킷·종류·방향)이 다르면 새 잡을 만들지 않고 충돌로 답한다.
	// 본문 내용까지는 비교하지 않는다 — 이 한계를 명세에 적었다.
	CodeIdempotencyKeyConflict = "idempotency-key-conflict"
	// 지시 123 D-109 — 상태별 일반 코드 셋. 409·413·422 에서 400 전용인
	// validation-failed 를 쓰던 자리를 상태에 맞는 코드로 바꾼다.
	// 이름 붙은 코드가 정확히 들어맞는 자리(업로드 크기 초과, 버킷이 비어 있지 않음 등)는
	// 그쪽을 계속 쓴다 — 억지로 끼워 맞추지 않는다 (명세 2.4절 표).
	// 상태 코드는 바뀌지 않고 type(코드)만 바뀐다.
	//
	// CodeConflict는 대상을 지우거나 바꾸려는데 현재 상태가 그 행위를 막는 일반 409.
	// 저장소 사용 중(store-busy)·버킷 비어 있지 않음(bucket-not-empty)·
	// 마이그레이션 진행 중(migration-in-progress)처럼 이름 붙은 코드가 있는
	// 자원은 그쪽을 쓴다.
	CodeConflict = "conflict"
	// CodePayloadTooLarge는 요청 본문이 한도를 넘는 일반 413.
	// 업로드 파일 크기 초과(upload-too-large)는 그 파일을 다루는 자리이므로 그쪽을 쓴다.
	CodePayloadTooLarge = "payload-too-large"
	// CodeUnprocessable은 요청 형식은 맞지만 의미상 처리할 수 없는 일반 422.
	CodeUnprocessable = "unprocessable"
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
