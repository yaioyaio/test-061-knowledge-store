// notehandler 통합 테스트 — 로컬 PG 5433 + t.TempDir.
// 기대값은 API 명세 §4.11 기준: 노트 목록·본문 조회·저장·생성·재색인.
// 노트는 파일 시스템에 마크다운 원본으로 저장 (P1). 테스트는 임시 디렉토리를 사용해 ws-local/notes를 건드리지 않는다.

package notehandler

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

func setup(t *testing.T) (*Handler, *pgxpool.Pool, string) {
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

	notesDir := t.TempDir()
	h := New(pool, logging.New(), notesDir)
	return h, pool, notesDir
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
	case method == "GET" && (path == "/notes" || strings.HasPrefix(path, "/notes?")):
		h.List(rec, req)
	case method == "GET" && strings.Contains(path, "/notes/"):
		h.Get(rec, req)
	case method == "PUT" && strings.Contains(path, "/notes/"):
		h.Save(rec, req)
	case method == "POST" && path == "/notes":
		h.Create(rec, req)
	case method == "POST" && strings.Contains(path, "/reindex"):
		h.Reindex(rec, req)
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

// TestListEmpty는 노트가 없을 때 빈 목록을 반환하는지 확인한다.
func TestListEmpty(t *testing.T) {
	h, _, _ := setup(t)

	rec := do(t, h, "GET", "/notes", "", "", "")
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
	if resp.Count != 0 {
		t.Errorf("빈 노트 디렉토리인데 개수 = %d", resp.Count)
	}
}

// TestCreateOK는 노트 생성이 201 + 필드 포함인지 확인한다.
func TestCreateOK(t *testing.T) {
	h, pool, _ := setup(t)

	var wsID string
	err := pool.QueryRow(context.Background(), "SELECT id FROM workspace LIMIT 1").Scan(&wsID)
	if err != nil {
		t.Skipf("워크스페이스 없음: %v", err)
	}
	bktID := "bkt-" + ulid.New()
	_, err = pool.Exec(context.Background(),
		"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, '노트생성테스트', 994)",
		bktID, wsID)
	if err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})

	body := `{"bucketId":"` + bktID + `","title":"테스트 노트","body":"# 제목\n본문"}`
	rec := do(t, h, "POST", "/notes", "", "", body)
	if rec.Code != http.StatusCreated {
		t.Fatalf("상태 = %d, 기대 201 (본문: %s)", rec.Code, rec.Body.String())
	}
	var resp struct {
		ID    string `json:"id"`
		Title string `json:"title"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	// 지시 57 D-43: 제목의 원본은 본문이다 — 본문에 1단계 제목 줄이 있으면
	// 그 글자를 쓴다 (요청 title 은 제목 줄이 없을 때만 앞으로 붙는다).
	if resp.Title != "제목" {
		t.Errorf("제목 = %s, 기대 '제목' (본문의 1단계 제목 줄)", resp.Title)
	}
}

// TestGetNotFound는 없는 노트 조회가 404인지 확인한다.
func TestGetNotFound(t *testing.T) {
	h, _, _ := setup(t)

	rec := do(t, h, "GET", "/notes/note-NOTFOUND0000000000000000", "noteId", "note-NOTFOUND0000000000000000", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}

// TestCreateEmptyTitle은 제목이 없으면 400인지 확인한다.
func TestCreateEmptyTitle(t *testing.T) {
	h, pool, _ := setup(t)

	var wsID string
	err := pool.QueryRow(context.Background(), "SELECT id FROM workspace LIMIT 1").Scan(&wsID)
	if err != nil {
		t.Skipf("워크스페이스 없음: %v", err)
	}
	bktID := "bkt-" + ulid.New()
	_, err = pool.Exec(context.Background(),
		"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, '제목없음테스트', 995)",
		bktID, wsID)
	if err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})

	body := `{"bucketId":"` + bktID + `","title":"","body":"본문"}`
	rec := do(t, h, "POST", "/notes", "", "", body)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400", rec.Code)
	}
	problemType(t, rec)
}

// TestSaveNotFound는 없는 노트 저장를 404인지 확인한다.
func TestSaveNotFound(t *testing.T) {
	h, _, _ := setup(t)

	body := `{"body":"수정본문"}`
	rec := do(t, h, "PUT", "/notes/note-NOTFOUNDSAVE0000000000", "noteId", "note-NOTFOUNDSAVE0000000000", body)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}
