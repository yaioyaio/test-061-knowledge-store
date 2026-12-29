// Package logging은 구조화 로깅 컨벤션 구현이다.
// 규격: 코딩 규칙 §1.5 — JSON 한 줄 1이벤트.
// 공통 필수: ts·level·svc·msg / 요청 상관: traceId·req·status·elapsedMs / 잡 상관: jobId·bucketId.
// 시크릿은 어떤 필드에도 싣지 않는다.
package logging

import (
	"context"
	"encoding/json"
	"io"
	"os"
	"strings"
	"time"
)

// serviceName은 이 프로세스의 식별자다 (코딩 규칙 §1.5: api|ingest|query).
const serviceName = "api"

// Event는 구조화 로그 이벤트다. 필드 이름은 코딩 규칙 §1.5 표를 그대로 쓴다.
type Event struct {
	Timestamp string `json:"ts"`
	Level     string `json:"level"`
	Service   string `json:"svc"`
	Message   string `json:"msg"`
	TraceID   string `json:"traceId,omitempty"`
	Request   string `json:"req,omitempty"`
	Status    int    `json:"status,omitempty"`
	ElapsedMS int64  `json:"elapsedMs,omitempty"`
	JobID     string `json:"jobId,omitempty"`
	BucketID  string `json:"bucketId,omitempty"`
	Error     string `json:"err,omitempty"`
	// 지시 100 D-86 — 로그인 방어 이벤트의 세는 값 (코딩 규칙 §1.5 로그인 방어 필드).
	// 비밀번호·입력값·Host 는 어떤 필드에도 싣지 않는다 (보안 가이드 §4.1).
	FailCount   int `json:"failCount,omitempty"`
	LockSeconds int `json:"lockSeconds,omitempty"`
}

// Logger는 JSON 라인 출력 로거다.
type Logger struct {
	out          io.Writer
	base         Event
	isRequestLog bool // 요청 로그 여부 — elapsedMs 0이어도 출력하기 위한 플래그
}

// New는 stdout 출력 로거를 만든다 (코딩 규칙 §1.5: 파일 직접 쓰기 금지).
func New() *Logger {
	return &Logger{out: os.Stdout}
}

// WithWriter는 테스트용으로 출력 대상을 바꾼 로거를 만든다.
func WithWriter(w io.Writer) *Logger {
	return &Logger{out: w}
}

// Info는 info 레벨 이벤트를 기록한다.
func (l *Logger) Info(msg string) {
	l.emit(Event{Level: "info", Message: msg})
}

// Warn은 warn 레벨 이벤트를 기록한다.
func (l *Logger) Warn(msg string) {
	l.emit(Event{Level: "warn", Message: msg})
}

// WarnLoginFailure는 로그인 실패·잠금 이벤트를 기록한다 (지시 100 D-86).
//
// 싣는 것은 연속 실패 수와 잠금 초뿐이다 — 비밀번호·입력값·Host 는 어떤
// 필드에도 싣지 않는다(보안 가이드 §4.1). 그래서 이 함수는 값 이름을 받지도
// 않는다: 부르는 쪽이 실수로 넘길 것이 없다.
func (l *Logger) WarnLoginFailure(msg string, failCount, lockSeconds int) {
	l.emit(Event{
		Level:       "warn",
		Message:     msg,
		FailCount:   failCount,
		LockSeconds: lockSeconds,
	})
}

// Error는 error 레벨 이벤트를 기록한다. err 필드에 원인을 담는다 (코딩 규칙 §1.5).
func (l *Logger) Error(msg string, err error) {
	e := Event{Level: "error", Message: msg}
	if err != nil {
		e.Error = err.Error()
	}
	l.emit(e)
}

// WithRequest는 요청 상관 필드를 주입한 하위 로거를 반환한다.
func (l *Logger) WithRequest(traceID, request string, status int, elapsed time.Duration) *Logger {
	return &Logger{
		out: l.out,
		base: Event{
			TraceID:   traceID,
			Request:   request,
			Status:    status,
			ElapsedMS: elapsed.Milliseconds(),
		},
		isRequestLog: true,
	}
}

// WithJob은 잡 상관 필드를 주입한 하위 로거를 반환한다.
func (l *Logger) WithJob(jobID, bucketID string) *Logger {
	return &Logger{
		out: l.out,
		base: Event{
			JobID:    jobID,
			BucketID: bucketID,
		},
	}
}

// emit은 이벤트를 직렬화해 한 줄로 기록한다.
func (l *Logger) emit(e Event) {
	if e.Timestamp == "" {
		e.Timestamp = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	}
	if e.Service == "" {
		e.Service = serviceName
	}
	// 하위 로거의 base 필드 병합
	if l.base.TraceID != "" && e.TraceID == "" {
		e.TraceID = l.base.TraceID
	}
	if l.base.Request != "" && e.Request == "" {
		e.Request = l.base.Request
	}
	if l.base.Status != 0 && e.Status == 0 {
		e.Status = l.base.Status
	}
	if l.base.ElapsedMS != 0 && e.ElapsedMS == 0 {
		e.ElapsedMS = l.base.ElapsedMS
	}
	if l.base.JobID != "" && e.JobID == "" {
		e.JobID = l.base.JobID
	}
	if l.base.BucketID != "" && e.BucketID == "" {
		e.BucketID = l.base.BucketID
	}

	// 요청 로그이고 elapsedMs가 0인 경우에도 출력하기 위해 마샬링 전 처리
	var data []byte
	var err error
	if l.isRequestLog {
		// ElapsedMS를 명시적으로 0으로 설정 (omitempty 무력화)
		if e.ElapsedMS == 0 {
			e.ElapsedMS = 0 // 0이어도 출력되도록
		}
		data, err = json.Marshal(struct {
			Timestamp string `json:"ts"`
			Level     string `json:"level"`
			Service   string `json:"svc"`
			Message   string `json:"msg"`
			TraceID   string `json:"traceId,omitempty"`
			Request   string `json:"req,omitempty"`
			Status    int    `json:"status,omitempty"`
			ElapsedMS *int64 `json:"elapsedMs"` // 포인터로 0도 출력
			JobID     string `json:"jobId,omitempty"`
			BucketID  string `json:"bucketId,omitempty"`
			Error     string `json:"err,omitempty"`
			// 지시 100 D-86 — 요청 로그에도 같은 세는 값을 싣는다 (비어 있으면 생략).
			FailCount   int `json:"failCount,omitempty"`
			LockSeconds int `json:"lockSeconds,omitempty"`
		}{
			Timestamp:   e.Timestamp,
			Level:       e.Level,
			Service:     e.Service,
			Message:     e.Message,
			TraceID:     e.TraceID,
			Request:     e.Request,
			Status:      e.Status,
			ElapsedMS:   &[]int64{e.ElapsedMS}[0],
			JobID:       e.JobID,
			BucketID:    e.BucketID,
			Error:       e.Error,
			FailCount:   e.FailCount,
			LockSeconds: e.LockSeconds,
		})
	} else {
		data, err = json.Marshal(e)
	}
	if err != nil {
		return
	}
	// 지시 55 V4: 출력이 없는 로거는 기록하지 않는다.
	// WithWriter(nil)은 테스트가 소음을 원치 않을 때 쓴다 — 역참조로 죽으면
	// 안 되고 조용히 넘어가야 한다.
	if l.out == nil {
		return
	}
	_, _ = l.out.Write(append(data, '\n'))
}

// 시크릿 마스킹 — 코딩 규칙 §1.2: "시크릿은 로그·에러 응답·설정 GET 응답에서 마스킹".
var secretPatterns = []string{
	"password", "token", "secret", "apikey", "api_key", "authorization",
}

// MaskSecrets는 문자열에 시크릿 추정 키가 있으면 [REDACTED]를 반환한다.
func MaskSecrets(s string) string {
	lower := strings.ToLower(s)
	for _, pattern := range secretPatterns {
		if strings.Contains(lower, pattern) {
			return "[REDACTED]"
		}
	}
	return s
}

// 컨텍스트 키 — 요청 상관 ID 전파용.
type contextKey string

const traceIDKey contextKey = "traceId"

// WithTraceID는 컨텍스트에 traceId를 넣는다.
func WithTraceID(ctx context.Context, traceID string) context.Context {
	return context.WithValue(ctx, traceIDKey, traceID)
}

// TraceIDFromContext는 컨텍스트에서 traceId를 꺼낸다.
func TraceIDFromContext(ctx context.Context) string {
	if v, ok := ctx.Value(traceIDKey).(string); ok {
		return v
	}
	return ""
}
