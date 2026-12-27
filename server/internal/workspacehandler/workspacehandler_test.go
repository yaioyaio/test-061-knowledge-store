// workspacehandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.1 기준: 워크스페이스 조회·통합 모드 변경(422 조건)·통계.
// 상태 열거형: integration_mode = ('logical','physical').
// 테스트는 기존 워크스페이스 행을 수정하지 않는다 (읽기 전용).

package workspacehandler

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

func setup(t *testing.T) *Handler {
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

	return New(pool, logging.New(), nil)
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

// TestGetOK는 워크스페이스 조회가 필드를 포함하는지 확인한다.
func TestGetOK(t *testing.T) {
	h := setup(t)

	req := httptest.NewRequest(http.MethodGet, "/workspace", nil)
	rec := httptest.NewRecorder()
	h.Get(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		ID              string `json:"id"`
		Name            string `json:"name"`
		IntegrationMode string `json:"integrationMode"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.ID == "" {
		t.Error("id가 비어 있음")
	}
	if resp.Name == "" {
		t.Error("name이 비어 있음")
	}
	if resp.IntegrationMode != "logical" && resp.IntegrationMode != "physical" {
		t.Errorf("통합 모드 = %s, 열거형('logical','physical') 값이어야 함", resp.IntegrationMode)
	}
}

// TestGetIntegrationModeOK는 통합 모드 조회가 필드를 포함하는지 확인한다.
func TestGetIntegrationModeOK(t *testing.T) {
	h := setup(t)

	req := httptest.NewRequest(http.MethodGet, "/workspace/integration-mode", nil)
	rec := httptest.NewRecorder()
	h.GetIntegrationMode(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Mode string `json:"mode"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Mode != "logical" && resp.Mode != "physical" {
		t.Errorf("모드 = %s, 열거형('logical','physical') 값이어야 함", resp.Mode)
	}
}

// TestUpdateIntegrationModeInvalid는 잘못된 모드가 400인지 확인한다.
func TestUpdateIntegrationModeInvalid(t *testing.T) {
	h := setup(t)

	body := `{"mode":"invalid"}`
	req := httptest.NewRequest(http.MethodPut, "/workspace/integration-mode", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.UpdateIntegrationMode(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/validation-failed") {
		t.Errorf("problem type = %s, validation-failed 기대", got)
	}
}

// TestUpdateIntegrationModePhysicalNoToken은 물리 모드에 토큰 없으면 422인지 확인한다.
// R-INT-2: 물리적 통합은 확인 토큰 필수.
func TestUpdateIntegrationModePhysicalNoToken(t *testing.T) {
	h := setup(t)

	body := `{"mode":"physical","targetBuckets":["bkt-2D19H0WA1WHWXEC7KRP6XVEZJ7"]}`
	req := httptest.NewRequest(http.MethodPut, "/workspace/integration-mode", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.UpdateIntegrationMode(rec, req)

	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("상태 = %d, 기대 422", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/physical-integration-forbidden") {
		t.Errorf("problem type = %s, physical-integration-forbidden 기대", got)
	}
}

// TestStatsOK는 워크스페이스 통계가 구조화된 응답을 반환하는지 확인한다.
func TestStatsOK(t *testing.T) {
	h := setup(t)

	req := httptest.NewRequest(http.MethodGet, "/workspace/stats", nil)
	rec := httptest.NewRecorder()
	h.Stats(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Buckets struct {
			Total  int `json:"total"`
			Active int `json:"active"`
		} `json:"buckets"`
		Stores struct {
			Total   int `json:"total"`
			Running int `json:"running"`
		} `json:"stores"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Buckets.Total < 0 {
		t.Errorf("버킷 총 수 = %d, 음수일 수 없음", resp.Buckets.Total)
	}
}

// TestUpdateEmptyName은 이름이 비어 있으면 400인지 확인한다.
func TestUpdateEmptyName(t *testing.T) {
	h := setup(t)

	body := `{"name":""}`
	req := httptest.NewRequest(http.MethodPatch, "/workspace", strings.NewReader(body))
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
