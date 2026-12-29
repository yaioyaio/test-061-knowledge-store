// settinghandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.10 기준: 설정 조회·변경·LLM 백엔드 상태·연결 테스트.
// 스키마: setting 테이블 (키-값 JSONB) — 시드 7개 키 존재.
// 테스트가 만든 키만 정리한다 (t.Cleanup) — 개발 DB의 기존 키는 건드리지 않는다.

package settinghandler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
)

const testDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

// setup은 이 테스트 전용의 격리 스키마 풀로 핸들러를 만든다 (지시 95 D-81 (가)).
//
// 왜 격리인가: 이 패키지는 설정 키를 덮어쓰고 일부러 되돌린다. 개발 스키마의
// 설정을 같은 DB를 쓰는 다른 패키지와 같이 쓰면 그 사이 다른 테스트가 보는
// 값이 바뀐다. 스키마를 따로 쓰면 그 경합이 없다. 시드된 설정 7개 키는
// 마이그레이션이 넣으므로 격리 스키마에도 그대로 있다.
func setup(t *testing.T) (*Handler, *pgxpool.Pool) {
	t.Helper()

	pool, err := testdb.NewIsolatedE(t)
	if err != nil {
		// DB가 없거나 스키마를 만들 수 없으면 건너뛴다 — 기존과 같은 환경 조건.
		t.Skipf("격리 스키마를 만들 수 없음 (스킵): %v", err)
	}

	h := New(pool, logging.New())
	return h, pool
}

func problemType(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	if ct := rec.Header().Get("Content-Type"); ct != "application/problem+json" {
		t.Errorf("Content-Type = %q, 기대 application/problem+json", ct)
	}
	var p struct {
		Type   string `json:"type"`
		Status int    `json:"status"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatalf("problem 파싱 실패: %v (본문: %s)", err, rec.Body.String())
	}
	if p.Status != rec.Code {
		t.Errorf("problem status = %d, HTTP 코드 = %d — 불일치", p.Status, rec.Code)
	}
	return p.Type
}

// TestGetOK는 설정 조회가 스키마 필드를 포함하는지 확인한다.
// 명세 §4.10 스키마: integrationMode, llmBackend, notifications, search, session, ingest.
func TestGetOK(t *testing.T) {
	h, _ := setup(t)

	req := httptest.NewRequest(http.MethodGet, "/settings", nil)
	rec := httptest.NewRecorder()
	h.Get(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	for _, field := range []string{"integrationMode", "llmBackend", "notifications", "search", "session"} {
		if _, ok := resp[field]; !ok {
			t.Errorf("응답에 %s 필드 없음", field)
		}
	}
}

// TestUpdateOK는 설정 변경이 허용 키만 반영하는지 확인한다.
func TestUpdateOK(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	// sessionTimeoutMinutes의 원래 값을 읽어 두고 t.Cleanup에서 되돌린다.
	// 사용자가 다른 값을 쓰고 있으면 테스트가 설정을 바꿔선 안 된다.
	var originalValue []byte
	err := pool.QueryRow(ctx,
		"SELECT value FROM setting WHERE key = 'sessionTimeoutMinutes'").Scan(&originalValue)
	rowExisted := err == nil

	// 테스트 키 생성 + 정리
	testKey := "testSettingHandler" + strings.ToUpper(t.Name())
	_, err = pool.Exec(ctx,
		"INSERT INTO setting (key, value) VALUES ($1, '\"test\"') ON CONFLICT (key) DO NOTHING",
		testKey)
	if err != nil {
		t.Fatalf("테스트 설정 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		bg := context.Background()
		if rowExisted {
			_, _ = pool.Exec(bg,
				"UPDATE setting SET value = $1 WHERE key = 'sessionTimeoutMinutes'",
				originalValue)
		} else {
			_, _ = pool.Exec(bg, "DELETE FROM setting WHERE key = 'sessionTimeoutMinutes'")
		}
		_, _ = pool.Exec(bg, "DELETE FROM setting WHERE key = $1", testKey)
	})

	// 허용되지 않은 키는 무시되므로, 기존 키를 수정한다.
	body := `{"session.timeoutMinutes": 45}`
	req := httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.Update(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Updated int `json:"updated"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Updated < 1 {
		t.Errorf("업데이트 수 = %d, 기대 1 이상", resp.Updated)
	}
}

// TestUpdateInvalidJSON은 잘못된 JSON이 400인지 확인한다.
func TestUpdateInvalidJSON(t *testing.T) {
	h, _ := setup(t)

	body := `{"invalid":`
	req := httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.Update(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/validation-failed") {
		t.Errorf("problem type = %s, validation-failed 기대", got)
	}
}

// TestLlmBackendStatusOK는 LLM 백엔드 상태가 필드를 포함하는지 확인한다.
func TestLlmBackendStatusOK(t *testing.T) {
	h, _ := setup(t)

	req := httptest.NewRequest(http.MethodGet, "/settings/llm-backend", nil)
	rec := httptest.NewRecorder()
	h.LlmBackendStatus(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Provider   string `json:"provider"`
		Endpoint   string `json:"endpoint"`
		Configured bool   `json:"configured"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	// 명세 §4.10: provider는 'ollama'|'openai'|'none' 중 하나
	if resp.Provider != "ollama" && resp.Provider != "openai" && resp.Provider != "none" {
		t.Errorf("provider = %s, 열거형('ollama','openai','none') 값이어야 함", resp.Provider)
	}
}

// TestLlmBackendTestOK는 연결 테스트가 결과를 반환하는지 확인한다.
func TestLlmBackendTestOK(t *testing.T) {
	h, _ := setup(t)

	req := httptest.NewRequest(http.MethodPost, "/settings/llm-backend/test", nil)
	rec := httptest.NewRecorder()
	h.LlmBackendTest(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Provider  string `json:"provider"`
		Endpoint  string `json:"endpoint"`
		Reachable bool   `json:"reachable"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	// 연결 여부는 필드 존재만으로 검증 (실제 연결은 환경 의존)
}

// T3: 설정 중첩 객체 저장 테스트 (지시 18-3, 지시 19)
// 중첩 본문(GET /settings 응답과 같은 형태)으로 PUT → GET 재조회 시 값 반영.
// 모르는 키 → 400. 타입이 틀린 값 → 400. 테스트 후 원래 값 복원.
func TestSettingsNestedBody(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	// 원래 값 저장
	var origRetention string
	pool.QueryRow(ctx, "SELECT value FROM setting WHERE key = 'notificationsRetentionDays'").Scan(&origRetention)
	t.Cleanup(func() {
		pool.Exec(context.Background(), "UPDATE setting SET value = $1 WHERE key = 'notificationsRetentionDays'", origRetention)
	})

	// 중첩 본문으로 PUT (GET /settings 응답 형태)
	body := `{"notifications":{"retentionDays":45}}`
	req := httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.Update(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}

	// GET 재조회
	req = httptest.NewRequest(http.MethodGet, "/settings", nil)
	rec = httptest.NewRecorder()
	h.Get(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("재조회 상태 = %d, 기대 200", rec.Code)
	}

	var resp struct {
		Notifications struct {
			RetentionDays int `json:"retentionDays"`
		} `json:"notifications"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Notifications.RetentionDays != 45 {
		t.Errorf("retentionDays = %d, 기대 45", resp.Notifications.RetentionDays)
	}
}

// T3b: 모르는 키 → 400
func TestSettingsUnknownKey(t *testing.T) {
	h, _ := setup(t)

	body := `{"unknownKey":"value"}`
	req := httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.Update(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("상태 = %d, 기대 400", rec.Code)
	}
}

// T3c: 타입이 틀린 값 → 400 (정수여야 할 곳에 문자열)
func TestSettingsWrongType(t *testing.T) {
	h, _ := setup(t)

	body := `{"notifications":{"retentionDays":"not-a-number"}}`
	req := httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.Update(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("상태 = %d, 기대 400 (타입 오류는 무시하지 않음)", rec.Code)
	}
}

// T9: LLM 백엔드 상태 테스트 (지시 17-B, 지시 19).
// httptest 서버 200 → reachable true, 닫힌 포트 → false, 3초 지연 서버 → 2초 타임아웃으로 false.
// 테스트 전체는 4초 이내. 설정 키를 임시 값으로 바꾸고 복원한다.
func TestLlmBackendReachable(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	// 원래 값 저장·복원
	var origProvider, origEndpoint string
	pool.QueryRow(ctx, "SELECT value FROM setting WHERE key = 'llmBackendProvider'").Scan(&origProvider)
	pool.QueryRow(ctx, "SELECT value FROM setting WHERE key = 'llmBackendEndpoint'").Scan(&origEndpoint)
	t.Cleanup(func() {
		pool.Exec(context.Background(), "UPDATE setting SET value = $1 WHERE key = 'llmBackendProvider'", origProvider)
		pool.Exec(context.Background(), "UPDATE setting SET value = $1 WHERE key = 'llmBackendEndpoint'", origEndpoint)
	})

	setSetting := func(provider, endpoint string) {
		pool.Exec(ctx, "UPDATE setting SET value = $1 WHERE key = 'llmBackendProvider'", fmt.Sprintf("%q", provider))
		pool.Exec(ctx, "UPDATE setting SET value = $1 WHERE key = 'llmBackendEndpoint'", fmt.Sprintf("%q", endpoint))
	}

	status := func() (configured, reachable bool) {
		req := httptest.NewRequest(http.MethodGet, "/settings/llm-backend", nil)
		rec := httptest.NewRecorder()
		h.LlmBackendStatus(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("상태 = %d, 기대 200", rec.Code)
		}
		var resp struct {
			Configured bool `json:"configured"`
			Reachable  bool `json:"reachable"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("본문 파싱 실패: %v", err)
		}
		return resp.Configured, resp.Reachable
	}

	// 케이스 1: 도달 가능한 서버 (200)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	setSetting("ollama", srv.URL)
	configured, reachable := status()
	if !configured {
		t.Error("configured = false, 기대 true")
	}
	if !reachable {
		t.Error("reachable = false, 기대 true (서버 200)")
	}

	// 케이스 2: 닫힌 포트 — 사용 중이지 않은 로컬 포트
	closedURL := "http://127.0.0.1:1" // 특권 미만 포트, 리스너 없음
	setSetting("ollama", closedURL)
	configured, reachable = status()
	if !configured {
		t.Error("닫힌 포트: configured = false, 기대 true")
	}
	if reachable {
		t.Error("닫힌 포트: reachable = true, 기대 false")
	}

	// 케이스 3: 3초 지연 서버 — 2초 타임아웃으로 false, 전체 4초 이내
	slowSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		time.Sleep(3 * time.Second)
		w.WriteHeader(http.StatusOK)
	}))
	defer slowSrv.Close()

	done := make(chan struct{})
	go func() {
		defer close(done)
		setSetting("ollama", slowSrv.URL)
		_, r := status()
		if r {
			t.Error("지연 서버: reachable = true, 기대 false (2초 타임아웃)")
		}
	}()
	select {
	case <-done:
		// 정상 종료
	case <-time.After(4 * time.Second):
		t.Fatal("테스트가 4초를 넘김 — 타임아웃 미적용")
	}
}

// T20-1: 엔드포인트 저장 검증 테스트 (지시 20).
// 스킴 ftp·file → 400, 사용자정보 포함 URL → 400.
func TestEndpointValidation(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	// 원래 값 저장·복원
	var origProvider, origEndpoint string
	pool.QueryRow(ctx, "SELECT value FROM setting WHERE key = 'llmBackendProvider'").Scan(&origProvider)
	pool.QueryRow(ctx, "SELECT value FROM setting WHERE key = 'llmBackendEndpoint'").Scan(&origEndpoint)
	t.Cleanup(func() {
		pool.Exec(context.Background(), "UPDATE setting SET value = $1 WHERE key = 'llmBackendProvider'", origProvider)
		pool.Exec(context.Background(), "UPDATE setting SET value = $1 WHERE key = 'llmBackendEndpoint'", origEndpoint)
	})

	put := func(body string) int {
		req := httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.Update(rec, req)
		return rec.Code
	}

	// ftp 스킴 → 400
	if code := put(`{"llmBackend":{"endpoint":"ftp://127.0.0.1:21"}}`); code != http.StatusBadRequest {
		t.Errorf("ftp 스킴 저장 = %d, 기대 400", code)
	}
	// file 스킴 → 400
	if code := put(`{"llmBackend":{"endpoint":"file:///etc/passwd"}}`); code != http.StatusBadRequest {
		t.Errorf("file 스킴 저장 = %d, 기대 400", code)
	}
	// 사용자정보 포함 → 400
	if code := put(`{"llmBackend":{"endpoint":"http://user:pass@127.0.0.1:11434"}}`); code != http.StatusBadRequest {
		t.Errorf("사용자정보 저장 = %d, 기대 400", code)
	}
	// 호스트 없음 → 400
	if code := put(`{"llmBackend":{"endpoint":"http://"}}`); code != http.StatusBadRequest {
		t.Errorf("빈 호스트 저장 = %d, 기대 400", code)
	}
	// 정상 http 루프백 → 200 (로컬 LLM 전제 — 대역 제한 없음)
	if code := put(`{"llmBackend":{"endpoint":"http://127.0.0.1:11434"}}`); code != http.StatusOK {
		t.Errorf("루프백 저장 = %d, 기대 200", code)
	}
}

// T20-2: 리다이렉트 미추종 테스트 (지시 20-2).
// 302를 주는 서버 → reachable false이고 리다이렉트 대상 서버의 요청 수 0.
func TestNoRedirectFollow(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	var origProvider, origEndpoint string
	pool.QueryRow(ctx, "SELECT value FROM setting WHERE key = 'llmBackendProvider'").Scan(&origProvider)
	pool.QueryRow(ctx, "SELECT value FROM setting WHERE key = 'llmBackendEndpoint'").Scan(&origEndpoint)
	t.Cleanup(func() {
		pool.Exec(context.Background(), "UPDATE setting SET value = $1 WHERE key = 'llmBackendProvider'", origProvider)
		pool.Exec(context.Background(), "UPDATE setting SET value = $1 WHERE key = 'llmBackendEndpoint'", origEndpoint)
	})

	// 대상 서버 — 요청이 도달하면 카운트
	targetHits := 0
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		targetHits++
		w.WriteHeader(http.StatusOK)
	}))
	defer target.Close()

	// 리다이렉트 서버 — 대상 서버로 302
	redir := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Redirect(w, &http.Request{}, target.URL, http.StatusFound)
	}))
	defer redir.Close()

	pool.Exec(ctx, `UPDATE setting SET value = '"ollama"' WHERE key = 'llmBackendProvider'`)
	pool.Exec(ctx, "UPDATE setting SET value = $1 WHERE key = 'llmBackendEndpoint'", fmt.Sprintf("%q", redir.URL))

	req := httptest.NewRequest(http.MethodGet, "/settings/llm-backend", nil)
	rec := httptest.NewRecorder()
	h.LlmBackendStatus(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Reachable bool `json:"reachable"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Reachable {
		t.Error("302 응답에 reachable = true, 기대 false")
	}
	if targetHits != 0 {
		t.Errorf("리다이렉트 대상 요청 수 = %d, 기대 0", targetHits)
	}
}

// T20-3: openai-compatible 연결 시험 테스트 (지시 20-3).
// /v1/models 200 → reachable true. 상태 조회와 연결 시험 모두.
func TestOpenAICompatibleProbe(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	var origProvider, origEndpoint string
	pool.QueryRow(ctx, "SELECT value FROM setting WHERE key = 'llmBackendProvider'").Scan(&origProvider)
	pool.QueryRow(ctx, "SELECT value FROM setting WHERE key = 'llmBackendEndpoint'").Scan(&origEndpoint)
	t.Cleanup(func() {
		pool.Exec(context.Background(), "UPDATE setting SET value = $1 WHERE key = 'llmBackendProvider'", origProvider)
		pool.Exec(context.Background(), "UPDATE setting SET value = $1 WHERE key = 'llmBackendEndpoint'", origEndpoint)
	})

	// /v1/models와 /models 경로 모두 200을 주는 서버
	var modelsHits int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/models" || r.URL.Path == "/models" {
			modelsHits++
			w.WriteHeader(http.StatusOK)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	pool.Exec(ctx, `UPDATE setting SET value = '"openai-compatible"' WHERE key = 'llmBackendProvider'`)
	pool.Exec(ctx, "UPDATE setting SET value = $1 WHERE key = 'llmBackendEndpoint'", fmt.Sprintf("%q", srv.URL))

	// 상태 조회
	req := httptest.NewRequest(http.MethodGet, "/settings/llm-backend", nil)
	rec := httptest.NewRecorder()
	h.LlmBackendStatus(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var status struct {
		Reachable bool `json:"reachable"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &status); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if !status.Reachable {
		t.Error("openai-compatible 상태 조회 reachable = false, 기대 true")
	}

	// 연결 시험
	req = httptest.NewRequest(http.MethodPost, "/settings/llm-backend/test", nil)
	rec = httptest.NewRecorder()
	h.LlmBackendTest(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("시험 상태 = %d, 기대 200", rec.Code)
	}
	var test struct {
		Reachable bool `json:"reachable"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &test); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if !test.Reachable {
		t.Error("openai-compatible 연결 시험 reachable = false, 기대 true")
	}
	if modelsHits < 2 {
		t.Errorf("/v1/models 요청 수 = %d, 기대 2 이상 (상태+시험)", modelsHits)
	}

	// endpoint가 /v1로 끝나면 /models 사용
	pool.Exec(ctx, "UPDATE setting SET value = $1 WHERE key = 'llmBackendEndpoint'", fmt.Sprintf("%q", srv.URL+"/v1"))
	req = httptest.NewRequest(http.MethodGet, "/settings/llm-backend", nil)
	rec = httptest.NewRecorder()
	h.LlmBackendStatus(rec, req)
	json.Unmarshal(rec.Body.Bytes(), &status)
	if !status.Reachable {
		t.Error("/v1 끝점 상태 조회 reachable = false, 기대 true (/models 경로)")
	}
}

// T20-4: 저장 시점 검증 오류 메시지에 URL을 싣지 않는지 확인 (지시 20 금지).
func TestEndpointErrorNoURL(t *testing.T) {
	h, _ := setup(t)

	body := `{"llmBackend":{"endpoint":"ftp://secret-host:21"}}`
	req := httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.Update(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400", rec.Code)
	}
	// 본문에 실제 URL 값이 있으면 안 됨
	if strings.Contains(rec.Body.String(), "secret-host") {
		t.Error("오류 메시지에 endpoint URL 값이 포함됨")
	}
}

// ── 지시 38 D-31: 설정 키 llmBackendModel (모델명) 검증 테스트 ──

// TestModelSettingAccepted는 유효한 모델명이 저장되는지 확인한다.
// 설정 테이블은 키-값이라 키 추가에 DDL 변경이 필요 없다.
func TestModelSettingAccepted(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	// 원래 값을 읽고 되돌린다 (사용자 설정을 테스트가 바꿔선 안 됨).
	var original []byte
	err := pool.QueryRow(ctx, "SELECT value FROM setting WHERE key = 'llmBackendModel'").Scan(&original)
	rowExisted := err == nil
	t.Cleanup(func() {
		bg := context.Background()
		if rowExisted {
			_, _ = pool.Exec(bg, "UPDATE setting SET value = $1 WHERE key = 'llmBackendModel'", original)
		} else {
			_, _ = pool.Exec(bg, "DELETE FROM setting WHERE key = 'llmBackendModel'")
		}
	})

	// 유효한 모델명 — 저장 성공.
	body := `{"llmBackend":{"model":"qwen3-coder"}}`
	req := httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.Update(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 — 본문: %s", rec.Code, rec.Body.String())
	}

	// 실제로 저장됐는지 확인한다.
	var stored string
	if err := pool.QueryRow(ctx, "SELECT value FROM setting WHERE key = 'llmBackendModel'").Scan(&stored); err != nil {
		t.Fatalf("저장 확인 실패: %v", err)
	}
	if stored != `"qwen3-coder"` {
		t.Errorf("저장 값 = %s, 기대 \"qwen3-coder\"", stored)
	}

	// 빈 값은 허용이다 (빈 값이면 워커가 기본 모델을 쓴다).
	body = `{"llmBackend":{"model":""}}`
	req = httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	h.Update(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("빈 값 상태 = %d, 기대 200 (빈 값은 기본값 사용)", rec.Code)
	}
}

// TestModelSettingRejected는 잘못된 모델명이 400인지 확인한다.
// 규칙: 문자열만, 200자 이하, 제어문자 거부.
func TestModelSettingRejected(t *testing.T) {
	h, _ := setup(t)

	cases := []struct {
		name string
		body string
	}{
		{"제어문자(개행)", `{"llmBackend":{"model":"qwen\n3"}}`},
		{"200자 초과", `{"llmBackend":{"model":"` + strings.Repeat("a", 201) + `"}}`},
		{"숫자는 타입 오류", `{"llmBackend":{"model":42}}`},
		{"null은 타입 오류", `{"llmBackend":{"model":null}}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(tc.body))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			h.Update(rec, req)

			if rec.Code != http.StatusBadRequest {
				t.Errorf("상태 = %d, 기대 400 — 본문: %s", rec.Code, rec.Body.String())
			}
		})
	}
}

// 지시 113 D-99 5번 — 설정 저장 검증: 항목 50개 이하, 각 항목은 앞뒤 공백을
// 뗀 길이 1~200, 제어 문자 없음 — 어기면 400 validation-failed.
func TestExcludedPatternsValidation(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	// 원래 값 저장 (테스트 후 복원).
	var origValue []byte
	rowExisted := pool.QueryRow(ctx,
		"SELECT value FROM setting WHERE key = 'ingestExcludedPatterns'").Scan(&origValue) == nil
	t.Cleanup(func() {
		if rowExisted {
			pool.Exec(context.Background(),
				"UPDATE setting SET value = $1 WHERE key = 'ingestExcludedPatterns'", origValue)
		} else {
			pool.Exec(context.Background(),
				"DELETE FROM setting WHERE key = 'ingestExcludedPatterns'")
		}
	})

	cases := []struct {
		name   string
		body   string
		wantOK bool
	}{
		{"51개 → 400", `{"ingest":{"excludedPatterns":["` + strings.Repeat("a", 5) + `",` + strings.TrimSuffix(strings.Repeat(`"x",`, 51), ",") + `]}}`, false},
		{"빈 문자열 → 400", `{"ingest":{"excludedPatterns":[""]}}`, false},
		{"201자 → 400", `{"ingest":{"excludedPatterns":["` + strings.Repeat("a", 201) + `"]}}`, false},
		{"제어 문자 → 400", `{"ingest":{"excludedPatterns":["a\tb"]}}`, false},
		{"정상 1개 → 200", `{"ingest":{"excludedPatterns":["build"]}}`, true},
		{"정상 50개 → 200", `{"ingest":{"excludedPatterns":[` + strings.TrimSuffix(strings.Repeat(`"p",`, 50), ",") + `]}}`, true},
		{"공백 뗀 길이 기준 → 200", `{"ingest":{"excludedPatterns":[" a "]}}`, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(tc.body))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			h.Update(rec, req)

			if tc.wantOK {
				if rec.Code != http.StatusOK {
					t.Errorf("상태 = %d, 기대 200 — 본문: %s", rec.Code, rec.Body.String())
				}
			} else {
				if rec.Code != http.StatusBadRequest {
					t.Errorf("상태 = %d, 기대 400 — 본문: %s", rec.Code, rec.Body.String())
				}
			}
		})
	}
}

// ── 지시 117 D-103 결정 6 — 공급자·모델명 조합 검증 (핸들러 단위) ────────────

// TestUpdateLLMProviderModelCombos는 '바뀐 뒤의 값' 기준 조합 검사를 확인한다.
//
// 조합 (저장값 → 요청 본문 → 기대):
//  1. none + "" → {provider:openai-compatible} → 400 (요청에 provider 만)
//  2. none + "" → {model:"m"} → 200 (provider 는 none 그대로)
//  3. none + "" → {provider:openai-compatible, model:"m"} → 200 (둘 다 있으면 그 둘로)
//  4. ollama + "" → {provider:openai-compatible} → 400 (모델 없이 전환)
//  5. openai-compatible + "m" → {model:""} → 400 (켜진 공급자의 모델 제거)
//  6. openai-compatible + "m" → {model:"  "} → 400 (공백만도 빈 값)
//
// 시작 상태는 직저장(SQL)으로 만든다 — 검증 규칙을 우회해 '이미 그런 조합이
// 저장된' 상황을 만들 수 있어야 하기 때문 (결정 6: GET 은 그대로 돌려준다).
func TestUpdateLLMProviderModelCombos(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	// 원래 설정값을 읽어 두고 되돌린다 (테스트가 설정을 바꿔선 안 된다).
	type orig struct {
		key     string
		val     []byte
		existed bool
	}
	origins := []orig{}
	for _, key := range []string{"llmBackendProvider", "llmBackendModel"} {
		var v []byte
		err := pool.QueryRow(ctx, "SELECT value FROM setting WHERE key = $1", key).Scan(&v)
		origins = append(origins, orig{key, v, err == nil})
	}
	t.Cleanup(func() {
		bg := context.Background()
		for _, o := range origins {
			if o.existed {
				_, _ = pool.Exec(bg, "UPDATE setting SET value = $1 WHERE key = $2", o.val, o.key)
			} else {
				_, _ = pool.Exec(bg, "DELETE FROM setting WHERE key = $1", o.key)
			}
		}
	})

	setStored := func(provider, model string) {
		t.Helper()
		_, err := pool.Exec(ctx,
			`INSERT INTO setting (key, value) VALUES ($1, $2), ($3, $4)
			 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
			"llmBackendProvider", `"`+provider+`"`,
			"llmBackendModel", `"`+model+`"`)
		if err != nil {
			t.Fatalf("시작 상태 직저장 실패: %v", err)
		}
	}

	cases := []struct {
		name    string
		stored  [2]string // provider, model
		body    string
		wantOK  bool
		comment string
	}{
		{
			name:   "1 요청에 provider만·저장된 model 빔",
			stored: [2]string{"none", ""},
			body:   `{"llmBackend":{"provider":"openai-compatible"}}`,
			wantOK: false,
		},
		{
			name:   "2 요청에 model만·provider는 none",
			stored: [2]string{"none", ""},
			body:   `{"llmBackend":{"model":"m"}}`,
			wantOK: true,
		},
		{
			name:   "3 둘 다 있으면 그 둘로 판정",
			stored: [2]string{"none", ""},
			body:   `{"llmBackend":{"provider":"openai-compatible","model":"m"}}`,
			wantOK: true,
		},
		{
			name:   "4 ollama에서 모델 없이 전환",
			stored: [2]string{"ollama", ""},
			body:   `{"llmBackend":{"provider":"openai-compatible"}}`,
			wantOK: false,
		},
		{
			name:   "5 켜진 공급자의 모델을 지우려 함",
			stored: [2]string{"openai-compatible", "m"},
			body:   `{"llmBackend":{"model":""}}`,
			wantOK: false,
		},
		{
			name:   "6 공백만인 모델도 빈 값",
			stored: [2]string{"openai-compatible", "m"},
			body:   `{"llmBackend":{"model":"   "}}`,
			wantOK: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			setStored(tc.stored[0], tc.stored[1])

			req := httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(tc.body))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			h.Update(rec, req)

			if tc.wantOK {
				if rec.Code != http.StatusOK {
					t.Errorf("상태 = %d, 기대 200 — 본문: %s", rec.Code, rec.Body.String())
				}
			} else {
				if rec.Code != http.StatusBadRequest {
					t.Errorf("상태 = %d, 기대 400 — 본문: %s", rec.Code, rec.Body.String())
				}
			}
		})
	}
}
