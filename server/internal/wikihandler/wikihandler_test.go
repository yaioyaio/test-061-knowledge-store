// wikihandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.4 기준: 위키 페이지 목록·본문 조회.
// 위키 생성은 그래프 연동 필요 — 현재는 nil GraphStore로 503 반환 확인.

package wikihandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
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
	case method == "GET" && path == "/wiki/pages":
		h.ListPages(rec, req)
	case method == "GET" && strings.Contains(path, "/wiki/pages/"):
		h.GetPage(rec, req)
	case method == "POST" && path == "/wiki/generate":
		h.Generate(rec, req)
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

// TestListPagesOK는 위키 페이지 목록이 구조화된 응답을 반환하는지 확인한다.
func TestListPagesOK(t *testing.T) {
	h := setup(t)

	rec := do(t, h, "GET", "/wiki/pages", "", "")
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

// TestGetPageNotFound는 없는 위키 페이지 조회가 404인지 확인한다.
func TestGetPageNotFound(t *testing.T) {
	h := setup(t)

	rec := do(t, h, "GET", "/wiki/pages/notfoundslug", "slug", "notfoundslug")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}

// TestGenerateNoGraphStore는 그래프 스토어 미연동 시 503인지 확인한다.
func TestGenerateNoGraphStore(t *testing.T) {
	h := setup(t)

	req := httptest.NewRequest(http.MethodPost, "/wiki/generate", nil)
	rec := httptest.NewRecorder()
	h.Generate(rec, req)

	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("상태 = %d, 기대 503", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/store-unavailable") {
		t.Errorf("problem type = %s, store-unavailable 기대", got)
	}
}
