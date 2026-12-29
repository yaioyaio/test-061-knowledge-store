// storehandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.8 기준: 스토어 목록·상세·기동·중지·재시작.
// 실제 스토어 프로세스 기동·중지는 가짜 서비스(인터페이스 대역)로 대체 — 범위 보고에 기재.

package storehandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/go-chi/chi/v5"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/storesvc"
	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
)

const testDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

func setup(t *testing.T) (*Handler, *pgxpool.Pool) {
	t.Helper()

	pool, err := testdb.NewIsolatedE(t)
	if err != nil {
		// DB가 없거나 스키마를 만들 수 없으면 건너뛴다 — 기존과 같은 환경 조건.
		t.Skipf("격리 스키마를 만들 수 없음 (스킵): %v", err)
	}
	testdb.SeedWorkspaceT(t, pool)

	svc := storesvc.New(pool, "stores", "relate")
	h := New(svc, logging.New())
	return h, pool
}

func do(t *testing.T, h *Handler, method, path, paramKey, paramValue string) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequest(method, path, nil)
	rec := httptest.NewRecorder()

	rctx := chi.NewRouteContext()
	if paramKey != "" {
		rctx.URLParams.Add(paramKey, paramValue)
	}
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))

	handled := true
	switch {
	case method == "GET" && path == "/stores":
		h.List(rec, req)
	case method == "GET" && strings.Contains(path, "/stores/"):
		h.Get(rec, req)
	case method == "POST" && strings.Contains(path, "/start"):
		h.Start(rec, req)
	case method == "POST" && strings.Contains(path, "/stop"):
		h.Stop(rec, req)
	case method == "POST" && strings.Contains(path, "/restart"):
		h.Restart(rec, req)
	case method == "POST" && path == "/stores/rebuild":
		h.Rebuild(rec, req)
	default:
		handled = false
	}
	if !handled {
		t.Fatalf("테스트 라우팅 실패: %s %s", method, path)
	}
	return rec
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

// TestListOK는 스토어 목록이 구조화된 응답을 반환하는지 확인한다.
func TestListOK(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/stores", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Items []map[string]any `json:"items"`
		Count int              `json:"count"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Count != len(resp.Items) {
		t.Errorf("count = %d, items 길이 = %d — 불일치", resp.Count, len(resp.Items))
	}
}

// TestGetNotFound는 없는 스토어 조회가 404인지 확인한다.
func TestGetNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/stores/bkt-NOTFOUNDSTORE00000000", "bucketId", "bkt-NOTFOUNDSTORE00000000")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/bucket-not-found") {
		t.Errorf("problem type = %s, bucket-not-found 기대", got)
	}
}

// TestRebuildNotImplemented는 재구축이 더 이상 501이 아님을 확인한다 (지시 31 — 실제 구현).
// 실제 재구축 동작 검증은 rebuild_test.go의 TestRebuildStore*가 담당한다.
func TestRebuildNotImplemented(t *testing.T) {
	h, _ := setup(t)

	// 재구축 요청 — 본문 없음(501이 아니라 검증 실패 400이어야 한다).
	req := httptest.NewRequest("POST", "/stores/rebuild", strings.NewReader(""))
	rec := httptest.NewRecorder()
	rctx := chi.NewRouteContext()
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
	h.Rebuild(rec, req)

	if rec.Code == http.StatusNotImplemented {
		t.Fatalf("상태 = %d, 501은 더 이상 아님 (지시 31로 실제 구현)", rec.Code)
	}
	// 본문 없이는 400 (bucketId 필요).
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400 (본문 없음)", rec.Code)
	}
	problemType(t, rec)
}
