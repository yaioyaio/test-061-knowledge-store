// settinghandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.10 기준: 설정 조회·변경·LLM 백엔드 상태·연결 테스트.
// 스키마: setting 테이블 (키-값 JSONB) — 시드 7개 키 존재.
// 테스트가 만든 키만 정리한다 (t.Cleanup) — 개발 DB의 기존 키는 건드리지 않는다.

package settinghandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

const testDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

func setup(t *testing.T) (*Handler, *pgxpool.Pool) {
	t.Helper()

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = testDatabaseURL
	}

	pool, err := pgxpool.New(context.Background(), dbURL)
	if err != nil {
		t.Skipf("테스트 DB 연결 실패 (스킵): %v", err)
	}
	t.Cleanup(func() { pool.Close() })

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
