// taghandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.9 기준: 태그 정의 CRUD + 일괄 부여/해제 + 재계산.
// 태그 정의는 버킷 아카이브와 무관하게 보존 (R-TAG-3).

package taghandler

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
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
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

	return New(pool, logging.New()), pool
}

func do(t *testing.T, h *Handler, method, path, paramKey, paramValue, body string) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()

	rctx := chi.NewRouteContext()
	if paramKey != "" {
		rctx.URLParams.Add(paramKey, paramValue)
	}
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))

	handled := true
	switch {
	case method == "GET" && path == "/tags":
		h.List(rec, req)
	case method == "POST" && path == "/tags":
		h.Create(rec, req)
	case method == "PATCH" && strings.Contains(path, "/tags/"):
		h.Update(rec, req)
	case method == "DELETE" && strings.Contains(path, "/tags/"):
		h.Delete(rec, req)
	case method == "POST" && path == "/tags/bulk":
		h.Bulk(rec, req)
	case method == "POST" && path == "/tags/recalculate":
		h.Recalculate(rec, req)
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

// TestListOK는 태그 목록이 구조화된 응답을 반환하는지 확인한다.
func TestListOK(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/tags", "", "", "")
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

// TestCreateOK는 태그 생성이 201 + 필드 포함인지 확인한다.
func TestCreateOK(t *testing.T) {
	h, pool := setup(t)

	body := `{"name":"태그테스트","color":"#FF5733","description":"테스트용"}`
	rec := do(t, h, "POST", "/tags", "", "", body)
	if rec.Code != http.StatusCreated {
		t.Fatalf("상태 = %d, 기대 201 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Name != "태그테스트" {
		t.Errorf("이름 = %s, 기대 '태그테스트'", resp.Name)
	}

	// 정리
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM tag WHERE id = $1", resp.ID)
	})
}

// TestCreateEmptyName은 이름이 없으면 400인지 확인한다.
func TestCreateEmptyName(t *testing.T) {
	h, _ := setup(t)

	body := `{"name":""}`
	rec := do(t, h, "POST", "/tags", "", "", body)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400", rec.Code)
	}
	problemType(t, rec)
}

// TestDeleteNotFound는 없는 태그 삭제가 404인지 확인한다.
func TestDeleteNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "DELETE", "/tags/tag-NOTFOUND000000000000000", "tagId", "tag-NOTFOUND000000000000000", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}

// TestUpdateOK는 태그 수정이 204인지 확인한다.
func TestUpdateOK(t *testing.T) {
	h, pool := setup(t)

	// 테스트 태그 생성
	id := "tag-" + ulid.New()
	_, err := pool.Exec(context.Background(),
		"INSERT INTO tag (id, name) VALUES ($1, '수정전태그')", id)
	if err != nil {
		t.Fatalf("테스트 태그 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM tag WHERE id = $1", id)
	})

	body := `{"name":"수정후태그"}`
	rec := do(t, h, "PATCH", "/tags/"+id, "tagId", id, body)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204", rec.Code)
	}

	// 재조회: 이름 변경 확인
	var name string
	err = pool.QueryRow(context.Background(), "SELECT name FROM tag WHERE id = $1", id).Scan(&name)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if name != "수정후태그" {
		t.Errorf("수정 후 이름 = %s, 기대 '수정후태그'", name)
	}
}

// TestRecalculateOK는 재계산이 구조화된 응답을 반환하는지 확인한다.
func TestRecalculateOK(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "POST", "/tags/recalculate", "", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		RuleCount    int  `json:"ruleCount"`
		Recalculated bool `json:"recalculated"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Recalculated {
		t.Error("재계산 플래그가 참 — 규칙 파이프라인은 후속이라 거짓이어야 함")
	}
}
