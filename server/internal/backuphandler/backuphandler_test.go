// backuphandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.10 기준: 백업 생성 202, 삭제 204/404, 복원 202/409, 아카이브 조회.
// 상태 열거형: run_state = ('queued','running','succeeded','failed','cancelled').
// 테스트가 만든 행만 정리한다 (t.Cleanup) — 개발 DB의 기존 행은 건드리지 않는다.

package backuphandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/backupstore"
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

	h := New(backupstore.New(pool), pool, logging.New())
	return h, pool
}

// seedBackup은 테스트용 백업 레코드를 만들고 ID를 반환한다.
// 열거형: backup_kind = ('manual','scheduled','pre_migration'),
//
//	run_state = ('queued','running','succeeded','failed','cancelled').
func seedBackup(t *testing.T, pool *pgxpool.Pool, kind, state string) string {
	t.Helper()

	ctx := context.Background()
	id := "bkp-" + ulid.New() // 스키마 제약: bkp- + 크록포드 26자
	path := "backups/" + id + "/"
	_, err := pool.Exec(ctx,
		"INSERT INTO backup (id, kind, includes_graph, path, state) "+
			"VALUES ($1, $2::backup_kind, false, $3, $4::run_state)",
		id, kind, path, state)
	if err != nil {
		t.Fatalf("테스트 백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", id)
	})
	return id
}

func do(t *testing.T, h *Handler, method, path, backupID string, body string) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()

	rctx := chi.NewRouteContext()
	if backupID != "" {
		rctx.URLParams.Add("backupId", backupID)
	}
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))

	handled := true
	switch {
	case method == "GET" && path == "/backups":
		h.List(rec, req)
	case method == "POST" && path == "/backups":
		h.Create(rec, req)
	case method == "DELETE" && strings.HasPrefix(path, "/backups/"):
		h.Delete(rec, req)
	case method == "POST" && strings.HasSuffix(path, "/restore"):
		h.Restore(rec, req)
	case method == "GET" && path == "/backups/archives":
		h.Archives(rec, req)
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

// TestListOK는 백업 목록이 구조화된 응답을 반환하는지 확인한다.
func TestListOK(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/backups", "", "")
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

// TestCreateOK는 백업 생성(그래프 포함)이 202 + 레코드 생성인지 확인한다.
// 지시 24 B5: 그래프 제외(includesGraph: false)는 실패(failed)가 되므로 제외.
// 열거형: backup_kind에 'manual', run_state에 'queued' 또는 이후 상태.
func TestCreateOK(t *testing.T) {
	h, pool := setup(t)

	// 지시 24 B5: 그래프 포함만 실제로 파일 씀 — 성공 경로
	body := `{"kind":"manual","includesGraph":true}`
	rec := do(t, h, "POST", "/backups", "", body)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		ID    string `json:"id"`
		Kind  string `json:"kind"`
		State string `json:"state"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Kind != "manual" {
		t.Errorf("kind = %s, 기대 manual", resp.Kind)
	}

	// DB 재조회: 상태가 열거형 값인지
	var state string
	err := pool.QueryRow(context.Background(),
		"SELECT state::text FROM backup WHERE id = $1", resp.ID).Scan(&state)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	validStates := map[string]bool{"queued": true, "running": true, "succeeded": true, "failed": true, "cancelled": true}
	if !validStates[state] {
		t.Errorf("상태 = %s, 유효한 열거형 값이 아님", state)
	}

	// 정리
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", resp.ID)
	})
}

// TestDeleteOK는 완료된 백업 삭제가 204인지 확인한다.
func TestDeleteOK(t *testing.T) {
	h, pool := setup(t)
	id := seedBackup(t, pool, "manual", "succeeded")

	rec := do(t, h, "DELETE", "/backups/"+id, id, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204 (본문: %s)", rec.Code, rec.Body.String())
	}
}

// TestDeleteNotFound는 없는 백업 삭제가 404인지 확인한다.
func TestDeleteNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "DELETE", "/backups/bkp-NOTFOUND0000000000000000", "bkp-NOTFOUND0000000000000000", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/bucket-not-found") {
		t.Errorf("problem type = %s, bucket-not-found 기대", got)
	}
}

// TestRestoreNotSucceeded는 완료되지 않은 백업 복원이 409인지 확인한다.
func TestRestoreNotSucceeded(t *testing.T) {
	h, pool := setup(t)
	id := seedBackup(t, pool, "manual", "queued")

	rec := do(t, h, "POST", "/backups/"+id+"/restore", id, "")
	if rec.Code != http.StatusConflict {
		t.Fatalf("상태 = %d, 기대 409 (본문: %s)", rec.Code, rec.Body.String())
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/store-busy") {
		t.Errorf("problem type = %s, store-busy 기대", got)
	}
}

// TestArchivesOK는 아카이브 조회가 완료된 백업만 반환하는지 확인한다.
func TestArchivesOK(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/backups/archives", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Items []struct {
			State string `json:"state"`
		} `json:"items"`
		Count int `json:"count"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	for _, item := range resp.Items {
		if item.State != "succeeded" {
			t.Errorf("아카이브에 완료되지 않은 백업 포함: 상태 %s", item.State)
		}
	}
}

// T4: 아카이브 버킷 목록 테스트 (지시 18-4, 지시 19)
// 버킷 생성 → 아카이브 → GET /backups/archives에 {bucketId,name,archivedAt}로 나옴.
// archivedAt이 RFC3339 시각으로 파싱됨(문자열 'now' 아님). 활성 버킷은 목록에 없음.
func TestArchivesArchivedBuckets(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	// 테스트용 워크스페이스 ID 조회
	var wsID string
	err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID)
	if err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}

	// 활성 버킷 생성 — 정리 먼저 등록
	bucketID := "bkt-BKPTEST0000000000000000000"
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bucketID)
	})

	// 기존 행이 있으면 삭제
	pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", bucketID)

	_, err = pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order) VALUES ($1, $2, 'T4 테스트', 'active', 901)",
		bucketID, wsID)
	if err != nil {
		t.Fatalf("버킷 생성 실패: %v", err)
	}

	// 아카이브 — 제약조건: state='archived'이면 archived_at IS NOT NULL
	_, err = pool.Exec(ctx,
		"UPDATE bucket SET state = 'archived', archived_at = now(), updated_at = now() WHERE id = $1", bucketID)
	if err != nil {
		t.Fatalf("버킷 아카이브 실패: %v", err)
	}

	// 디버그: DB 상태 확인
	var dbState string
	var dbArchivedAt *time.Time
	pool.QueryRow(ctx, "SELECT state::text, archived_at FROM bucket WHERE id = $1", bucketID).Scan(&dbState, &dbArchivedAt)
	t.Logf("DB 상태: %s, archived_at: %v", dbState, dbArchivedAt)

	// 아카이브 조회
	rec := do(t, h, "GET", "/backups/archives", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	t.Logf("응답 본문: %s", rec.Body.String())

	var resp struct {
		Items []struct {
			BucketID   string `json:"bucketId"`
			Name       string `json:"name"`
			ArchivedAt string `json:"archivedAt"`
		} `json:"items"`
		Count int `json:"count"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}

	// 아카이브된 버킷이 목록에 있는지 확인
	found := false
	for _, item := range resp.Items {
		if item.BucketID == bucketID {
			found = true
			if item.ArchivedAt == "now" {
				t.Errorf("archivedAt = %q, 기대 RFC3339 시각", item.ArchivedAt)
			}
			// RFC3339 파싱 확인
			if _, err := time.Parse(time.RFC3339, item.ArchivedAt); err != nil {
				t.Errorf("archivedAt 파싱 실패: %v (%q)", err, item.ArchivedAt)
			}
		}
	}
	if !found {
		t.Errorf("아카이브된 버킷 %s이 목록에 없음", bucketID)
	}
}

// 지시 24 B 테스트 — 거짓 성공 제거.

// B1: 백업 복원(POST /backups/{backupId}/restore) → 501이고 problem+json.
// 단, 검증(404·409)은 여전히 먼저 동작.
func TestBackupRestoreNotImplemented(t *testing.T) {
	h, pool := setup(t)

	// 성공한 백업 생성 (복원이 가능한 상태)
	id := seedBackup(t, pool, "manual", "succeeded")

	rec := do(t, h, "POST", "/backups/"+id+"/restore", id, "")
	if rec.Code != http.StatusNotImplemented {
		t.Fatalf("복원 상태 = %d, 기대 501", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/problem+json" {
		t.Errorf("Content-Type = %s, 기대 application/problem+json", ct)
	}

	var prob map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &prob); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	// 지시 24 B6: 본문 코드는 type 필드 (예: .../errors/not-implemented)
	if typ, ok := prob["type"].(string); !ok || !strings.Contains(typ, "not-implemented") {
		t.Errorf("본문 type = %v, 기대 not-implemented 포함", prob["type"])
	}
}

// 없는 백업 복원 → 404 (검증이 여전히 먼저 동작).
func TestBackupRestoreNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "POST", "/backups/bkp-nonexistent/restore", "bkp-nonexistent", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("복원 상태 = %d, 기대 404", rec.Code)
	}
}

// B5: 백업 생성(그래프 제외) → 실패(failed)로 표시.
// 실제로 파일을 쓰지 않는 경로이므로 0바이트 성공이 아니라 실패여야 함.
func TestBackupCreateGraphExcludedFails(t *testing.T) {
	h, pool := setup(t)

	body := `{"kind":"manual","includesGraph":false}`
	rec := do(t, h, "POST", "/backups", "", body)
	// 500 또는 400 등 오류 응답 (성공 아님)
	if rec.Code == http.StatusAccepted {
		t.Fatalf("백업 생성 상태 = %d, 기대 2xx 아님 (실패여야 함)", rec.Code)
	}

	// 실패한 백업이 DB에 기록되는지 확인 (state = failed)
	var state string
	pool.QueryRow(context.Background(),
		"SELECT state::text FROM backup ORDER BY created_at DESC LIMIT 1").Scan(&state)
	if state != "failed" {
		t.Errorf("백업 상태 = %s, 기대 failed", state)
	}
}
