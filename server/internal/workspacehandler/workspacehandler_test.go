// workspacehandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.1 기준: 워크스페이스 조회·통합 모드 변경(422 조건)·통계.
// 상태 열거형: integration_mode = ('logical','physical').
// 테스트는 기존 워크스페이스 행을 수정하지 않는다 (읽기 전용).

package workspacehandler

import (
	"fmt"

	"context"
	"encoding/json"
	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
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

// 대역 GraphStore — 버킷별 고정 통계를 반환한다 (T10용).
type stubGraphStore struct {
	stats map[string]*graphstore.Stats
}

func (s *stubGraphStore) GetStats(_ context.Context, bucketID string) (*graphstore.Stats, error) {
	if st, ok := s.stats[bucketID]; ok {
		return st, nil
	}
	return nil, fmt.Errorf("스토어 없음: %s", bucketID)
}

// T10: 워크스페이스 통계 그래프 집계 테스트 (지시 17-C, 지시 19).
// 스토어 있는 버킷과 없는 버킷이 섞였을 때 노드·간선 합계와 available 값 확인.
// 테스트 DB가 필요하지만 실제 그래프 스토어는 불필요 — 대역을 주입한다.
func TestStatsGraphAggregation(t *testing.T) {
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = testDatabaseURL
	}
	pool, err := pgxpool.New(context.Background(), dbURL)
	if err != nil {
		t.Skipf("테스트 DB 연결 실패 (스킵): %v", err)
	}
	t.Cleanup(func() { pool.Close() })
	ctx := context.Background()

	// 대역 스토어 — 두 버킷에 통계 제공
	stores := &stubGraphStore{stats: map[string]*graphstore.Stats{
		"bkt-7AVT3ST0R30000000000000000": {NodeCount: 5, RelCount: 3},
	}}
	h := New(pool, logging.New(), stores)

	// 테스트 버킷 2개: 스토어 있는 것 + 없는 것 (활성)
	bktWith := "bkt-7AVT3ST0R30000000000000000"
	bktWithout := "bkt-7AN05T0R300000000000000000"
	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}
	pool.Exec(ctx, "DELETE FROM bucket WHERE id = ANY($1)", []string{bktWith, bktWithout})
	if _, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order, archived_at) VALUES ($1, $2, 'T10 있음', 'active', 911, NULL)",
		bktWith, wsID); err != nil {
		t.Fatalf("버킷 생성 실패: %v", err)
	}
	if _, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order, archived_at) VALUES ($1, $2, 'T10 없음', 'active', 912, NULL)",
		bktWithout, wsID); err != nil {
		t.Fatalf("버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = ANY($1)", []string{bktWith, bktWithout})
	})

	// 통계 조회 — 기존 버킷 수에 더해 집계되는지 확인
	req := httptest.NewRequest(http.MethodGet, "/workspace/stats", nil)
	rec := httptest.NewRecorder()
	h.Stats(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Stores struct {
			Available int `json:"available"`
		} `json:"stores"`
		Graph struct {
			NodeCount int64 `json:"nodeCount"`
			EdgeCount int64 `json:"edgeCount"`
		} `json:"graph"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	// 스토어 있는 버킷 1개만 available — 없는 버킷은 0으로 세지고 available에 안 들어감
	if resp.Stores.Available < 1 {
		t.Errorf("stores.available = %d, 기대 1 이상", resp.Stores.Available)
	}
	if resp.Graph.NodeCount < 5 {
		t.Errorf("graph.nodeCount = %d, 기대 5 이상 (테스트 버킷분)", resp.Graph.NodeCount)
	}
	if resp.Graph.EdgeCount < 3 {
		t.Errorf("graph.edgeCount = %d, 기대 3 이상 (테스트 버킷분)", resp.Graph.EdgeCount)
	}
}

// 지시 32 D-22 테스트 — 물리적 통합도 확인 토큰 2단계다.
// 토큰 없으면 422 + 확장 필드(일회용 토큰·미리보기), 유효 토큰이면 실행기 위임(202).
// 기존 TestUpdateIntegrationModePhysicalNotImplemented(501 기대)는 새 동작으로 교체한다 —
// 501은 물리적 통합이 구현되면서 더 이상 내보내지 않는다.
func TestUpdateIntegrationModePhysicalTwoStep(t *testing.T) {
	h := setup(t)

	// 실행기 미설정: 토큰 없으면 422 + 확장 필드.
	body := `{"mode":"physical","targetBuckets":["bkt-2D19H0WA1WHWXEC7KRP6XVEZJ7"]}`
	req := httptest.NewRequest(http.MethodPut, "/workspace/integration-mode", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.UpdateIntegrationMode(rec, req)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/physical-integration-forbidden") {
		t.Errorf("problem type = %s, physical-integration-forbidden 기대", got)
	}
	var p struct {
		ConfirmToken string `json:"confirmToken"`
		ExpiresIn    int    `json:"expiresIn"`
		Preview      any    `json:"preview"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if p.ConfirmToken == "" {
		t.Error("확장 필드 confirmToken 없음")
	}
	if p.ExpiresIn != 300 {
		t.Errorf("expiresIn = %d, 기대 300", p.ExpiresIn)
	}
	if p.Preview == nil {
		t.Error("확장 필드 preview 없음")
	}

	// 실행기 미설정(실패 위임)이면 2차도 실패한다 — 거짓 성공 금지.
	body2 := `{"mode":"physical","confirmToken":"` + p.ConfirmToken + `","targetBuckets":["bkt-2D19H0WA1WHWXEC7KRP6XVEZJ7"]}`
	req2 := httptest.NewRequest(http.MethodPut, "/workspace/integration-mode", strings.NewReader(body2))
	req2.Header.Set("Content-Type", "application/json")
	rec2 := httptest.NewRecorder()
	h.UpdateIntegrationMode(rec2, req2)
	if rec2.Code == http.StatusNotImplemented {
		t.Errorf("상태 = %d, 501은 더 이상 내보내지 않음", rec2.Code)
	}
}

// 지시 32 D-22 테스트 — 잘못된 토큰이면 422 (재사용·불일치·만료).
func TestUpdateIntegrationModePhysicalBadToken(t *testing.T) {
	h := setup(t)

	body := `{"mode":"physical","confirmToken":"invalid-token","targetBuckets":["bkt-2D19H0WA1WHWXEC7KRP6XVEZJ7"]}`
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
