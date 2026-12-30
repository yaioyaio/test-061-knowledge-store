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
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/go-chi/chi/v5"
	"github.com/yaioyaio/knowledge-studio/server/internal/backupstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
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

// TestListSizeBytes는 지시 214 — 목록 항목의 sizeBytes 를 검증한다.
// 출처는 backup.byte_size 열이다: (가) 열에 값이 있는 행은 그 값이 나오고
// (나) 열이 NULL 인 행은 null 이고 200 이다. (다) 단건 응답도 같은 값이다.
func TestListSizeBytes(t *testing.T) {
	h, pool := setup(t)

	// (가) byte_size 가 있는 행 — 그 값이 나온다.
	idWithSize := seedBackupWithByteSize(t, pool, 4096)

	// (나) byte_size 가 NULL 인 행 — null 이고 요청은 실패하면 안 된다.
	idNullSize := seedBackupWithByteSize(t, pool, -1) // -1 = NULL 로 넣겠다는 뜻

	rec := do(t, h, "GET", "/backups", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Items []struct {
			ID        string `json:"id"`
			SizeBytes *int64 `json:"sizeBytes"`
		} `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}

	got := map[string]*int64{}
	for _, it := range resp.Items {
		got[it.ID] = it.SizeBytes
	}
	if v, ok := got[idWithSize]; !ok || v == nil || *v != 4096 {
		t.Errorf("byte_size 있는 행 sizeBytes = %v (키 있음: %v), 기대 4096", v, ok)
	}
	if v, ok := got[idNullSize]; !ok || v != nil {
		t.Errorf("byte_size NULL 행 sizeBytes = %v (키 있음: %v), 기대 null", v, ok)
	}
}

// TestCreateSizeBytesIdempotent는 지시 214 (다) — 단건 응답의 sizeBytes 가
// 열 값과 같은지 확인한다. 같은 멱등 키로 두 번 부면 기존 백업을 돌려주므로
// (CreateWithKey 의 ErrIdempotencyKeyTaken 경로) 그 응답의 sizeBytes 가
// backup.byte_size 와 일치해야 한다. 단건 응답은 이 경로 하나만 아니다 —
// 목록과 같은 toResponse 를 쓰므로 열 값이 곧 응답 값이다.
func TestCreateSizeBytesIdempotent(t *testing.T) {
	h, pool := setup(t)

	// byte_size 가 있는 행을 멱등 키와 함께 만든다.
	id := seedBackupWithByteSizeAndKey(t, pool, 8192, "idem-size-214")

	body := `{"kind":"manual","includesGraph":false}`
	req := httptest.NewRequest("POST", "/backups", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", "idem-size-214")
	rec := httptest.NewRecorder()
	h.Create(rec, req)

	if rec.Code != http.StatusAccepted {
		t.Fatalf("멱등 재전송 상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}
	var item struct {
		ID        string `json:"id"`
		SizeBytes *int64 `json:"sizeBytes"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &item); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if item.ID != id {
		t.Errorf("재전송 응답 id = %s, 기대 기존 행 %s", item.ID, id)
	}
	if item.SizeBytes == nil || *item.SizeBytes != 8192 {
		t.Errorf("재전송 응답 sizeBytes = %v, 기대 8192 (열 값)", item.SizeBytes)
	}
}

// seedBackupWithByteSize는 byte_size 를 준 백업 행을 만든다. size 가 음수이면
// NULL 로 넣는다.
func seedBackupWithByteSize(t *testing.T, pool *pgxpool.Pool, size int64) string {
	t.Helper()

	id := "bkp-" + ulid.New()
	var byteSize any
	if size >= 0 {
		byteSize = size
	}
	_, err := pool.Exec(context.Background(),
		"INSERT INTO backup (id, kind, includes_graph, path, state, byte_size) "+
			"VALUES ($1, 'manual'::backup_kind, false, $2, 'succeeded'::run_state, $3)",
		id, "backups/"+id+"/", byteSize)
	if err != nil {
		t.Fatalf("테스트 백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", id)
	})
	return id
}

// seedBackupWithByteSizeAndKey는 멱등 키와 byte_size 를 준 백업 행을 만든다.
func seedBackupWithByteSizeAndKey(t *testing.T, pool *pgxpool.Pool, size int64, key string) string {
	t.Helper()

	id := "bkp-" + ulid.New()
	_, err := pool.Exec(context.Background(),
		"INSERT INTO backup (id, kind, includes_graph, path, state, byte_size, idempotency_key) "+
			"VALUES ($1, 'manual'::backup_kind, false, $2, 'succeeded'::run_state, $3, $4)",
		id, "backups/"+id+"/", size, key)
	if err != nil {
		t.Fatalf("테스트 백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", id)
	})
	return id
}

// TestCreateOK는 백업 생성(그래프 포함)이 202 + 레코드 생성인지 확인한다.
// 지시 27: 임시 폴더 스코프 사용 — 실제 작업 폴더(backups·stores·notes·uploads)를 건드리지 않는다.
// 열거형: backup_kind에 'manual', run_state에 'queued' 또는 이후 상태.
func TestCreateOK(t *testing.T) {
	h, pool := setup(t)

	// 임시 폴더 스코프 — 실제 작업 폴더를 더럽히지 않는다.
	tmp := t.TempDir()
	notesDir := filepath.Join(tmp, "notes")
	backupRoot := filepath.Join(tmp, "backups")
	for _, d := range []string{notesDir, backupRoot} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	h.SetScope(backupstore.Scope{
		BackupRoot: backupRoot,
		StoresDir:  filepath.Join(tmp, "stores"),
		NotesDir:   notesDir,
		UploadsDir: filepath.Join(tmp, "uploads"),
	})

	// 노트 1개 — 담길 원본 (그래프 포함 경로도 원본이 있어야 성공).
	if err := os.MkdirAll(filepath.Join(notesDir, "bkt-ok"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(notesDir, "bkt-ok", "a.md"), []byte("원본"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 지시 27: 그래프 포함이든 제외든 원본이 있으면 성공 경로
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

// TestDeleteNotFound는 없는 백업 삭제가 204인지 확인한다.
// 지시 90 D-76: 멱등 — 없는 백업도 204를 낸다 (명세 §2.5).
func TestDeleteNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "DELETE", "/backups/bkp-NOTFOUND0000000000000000", "bkp-NOTFOUND0000000000000000", "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204", rec.Code)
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

// TestArchivesOK는 아카이브 조회가 자기 아카이브 버킷을 목록에 포함하는지 확인한다.
// 지시 54 U2: 전체 목록의 모든 항목이 succeeded라는 단언은 응답에 state 칸이 없고
// 아카이브 버킷이 하나만 있어도 실패한다(성질이 아님) — 자기가 만든 아카이브 버킷이
// 목록에 있고 형식이 맞는지로 성질(목록 포함)을 유지한다.
func TestArchivesOK(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}

	// 자기 아카이브 버킷 생성 — 매 실행 고유 ID, 정리는 자기가 만든 행만.
	bucketID := "bkt-" + ulid.New()
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bucketID)
	})
	if _, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order, archived_at) VALUES ($1, $2, $3, 'archived', 901, now())",
		bucketID, wsID, "아카이브조회테스트 "+bucketID); err != nil {
		t.Fatalf("버킷 생성 실패: %v", err)
	}

	rec := do(t, h, "GET", "/backups/archives", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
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
	if resp.Count != len(resp.Items) {
		t.Errorf("count = %d, 기대 항목 수 %d", resp.Count, len(resp.Items))
	}
	// 자기가 만든 아카이브 버킷이 목록에 있고 시각이 RFC3339인지.
	found := false
	for _, item := range resp.Items {
		if item.BucketID != bucketID {
			continue
		}
		found = true
		if _, err := time.Parse(time.RFC3339, item.ArchivedAt); err != nil {
			t.Errorf("archivedAt 파싱 실패: %v (%q)", err, item.ArchivedAt)
		}
	}
	if !found {
		t.Errorf("자기가 만든 아카이브 버킷 %s이 목록에 없음", bucketID)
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

	// 활성 버킷 생성 — 매 실행 고유 ID (지시 54 U1: 고정 ID 금지), 정리 먼저 등록
	bucketID := "bkt-" + ulid.New()
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bucketID)
	})

	_, err = pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order) VALUES ($1, $2, $3, 'active', 901)",
		bucketID, wsID, "T4 테스트 "+bucketID)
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

// 지시 27 B 테스트 — 백업 범위 확대 + 복원 구현.

// 지시 27: 백업 복원이 실제로 동작한다 (지시 24 B1의 501을 걷어냄).
// 복원 대상 스토어가 실행 중이면 409, 매니페스트가 없으면 422 등 오류 동작은 별도 테스트.
// 여기서는 성공 백업(임시 폴더)을 만들어 복원하면 202 + restoredFiles가 오는지 확인한다.
func TestBackupRestoreRestoresFiles(t *testing.T) {
	h, pool := setup(t)

	// 임시 폴더 — 실제 작업 폴더(backups·stores·notes·uploads)를 건드리지 않는다.
	// 지시 27 테스트 규칙: 임시 폴더 사용.
	tmp := t.TempDir()
	notesDir := filepath.Join(tmp, "notes")
	storesDir := filepath.Join(tmp, "stores")
	uploadsDir := filepath.Join(tmp, "uploads")
	backupRoot := filepath.Join(tmp, "backups")
	for _, d := range []string{notesDir, storesDir, uploadsDir, backupRoot} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatalf("임시 폴더 생성 실패: %v", err)
		}
	}

	h.SetScope(backupstore.Scope{
		BackupRoot: backupRoot,
		StoresDir:  storesDir,
		NotesDir:   notesDir,
		UploadsDir: uploadsDir,
	})

	// 노트 1개 — 백업에 담길 원본.
	if err := os.MkdirAll(filepath.Join(notesDir, "bkt-rest"), 0o755); err != nil {
		t.Fatal(err)
	}
	notePath := filepath.Join(notesDir, "bkt-rest", "note-rest.md")
	if err := os.WriteFile(notePath, []byte("복원 전 내용"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 백업 생성 (그래프 제외 — 원본만).
	rec := do(t, h, "POST", "/backups", "", `{"kind":"manual","includesGraph":false}`)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("백업 생성 상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}
	var resp struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}

	// 노트를 바꾸고 (복원이 되돌려야 함)
	if err := os.WriteFile(notePath, []byte("바뀐 내용"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 테스트가 만든 백업 행은 반드시 정리한다 (지시 38 릴리스 관문 — 잔여 증가 방지).
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", resp.ID)
	})

	// 복원
	rec = do(t, h, "POST", "/backups/"+resp.ID+"/restore", resp.ID, "")
	if rec.Code != http.StatusAccepted {
		t.Fatalf("복원 상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}
	var rres struct {
		ID            string `json:"id"`
		RestoredFiles int    `json:"restoredFiles"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &rres); err != nil {
		t.Fatalf("복원 본문 파싱 실패: %v", err)
	}
	if rres.RestoredFiles < 1 {
		t.Errorf("복원 파일 수 = %d, 기대 1 이상", rres.RestoredFiles)
	}

	// 노트가 백업 시점 내용으로 돌아왔는지
	got, err := os.ReadFile(notePath)
	if err != nil {
		t.Fatalf("복원 후 노트 읽기 실패: %v", err)
	}
	if string(got) != "복원 전 내용" {
		t.Errorf("복원 후 노트 내용 = %q, 기대 %q", got, "복원 전 내용")
	}

	// 복원 전 보관 폴더가 남았는지 (현재 파일을 지우지 않음)
	entries, err := os.ReadDir(backupRoot + "/" + resp.ID)
	if err != nil {
		t.Fatalf("백업 폴더 조회 실패: %v", err)
	}
	var hasPre bool
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), "pre-restore-") {
			hasPre = true
		}
	}
	if !hasPre {
		t.Errorf("복원 전 보관 폴더(pre-restore-*)가 없음")
	}
}

// 지시 27: 없는 백업 복원 → 404.
func TestBackupRestoreNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "POST", "/backups/bkp-nonexistent/restore", "bkp-nonexistent", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("복원 상태 = %d, 기대 404", rec.Code)
	}
}

// 지시 27: 백업 생성(그래프 제외) → 원본(노트·업로드)만 담고 succeeded.
// 지시 24 B5에서는 '그래프 제외 = 실패'였으나, 지시 27 D-10으로 원본을 실제로 담으므로 성공이다.
func TestBackupCreateGraphExcludedSucceeds(t *testing.T) {
	h, pool := setup(t)

	// 임시 폴더 — 실제 작업 폴더를 건드리지 않는다.
	tmp := t.TempDir()
	notesDir := filepath.Join(tmp, "notes")
	backupRoot := filepath.Join(tmp, "backups")
	for _, d := range []string{notesDir, backupRoot} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	h.SetScope(backupstore.Scope{
		BackupRoot: backupRoot,
		StoresDir:  filepath.Join(tmp, "stores"),
		NotesDir:   notesDir,
		UploadsDir: filepath.Join(tmp, "uploads"),
	})

	// 노트 1개 — 담길 원본.
	if err := os.MkdirAll(filepath.Join(notesDir, "bkt-x"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(notesDir, "bkt-x", "a.md"), []byte("내용"), 0o644); err != nil {
		t.Fatal(err)
	}

	body := `{"kind":"manual","includesGraph":false}`
	rec := do(t, h, "POST", "/backups", "", body)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("백업 생성 상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}
	var resp struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}

	// 상태 확인 — succeeded
	var state string
	pool.QueryRow(context.Background(),
		"SELECT state::text FROM backup WHERE id = $1", resp.ID).Scan(&state)
	if state != "succeeded" {
		t.Errorf("백업 상태 = %s, 기대 succeeded (지시 27 D-10)", state)
	}

	// 그래프 폴더가 없는지 (includesGraph=false)
	if _, err := os.Stat(filepath.Join(backupRoot, resp.ID, "graph")); err == nil {
		t.Errorf("graph 폴더가 존재 — includesGraph=false인데 포함됨")
	}
	// 노트 폴더가 있는지
	if _, err := os.Stat(filepath.Join(backupRoot, resp.ID, "notes")); err != nil {
		t.Errorf("notes 폴더 없음 — 원본이 담기지 않음")
	}

	// 테스트가 만든 백업 행은 반드시 정리한다 (지시 38 릴리스 관문 — 잔여 증가 방지).
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", resp.ID)
	})
}

// TestBackupCreateEmptyReturns202Failed는 담을 것이 없는 환경에서 백업 생성이
// 500이 아니라 202 + failed 레코드를 내는지 확인한다 (지시 107 D-93).
//
// 명세 §4.10: "POST /backups — 202 Accepted + 백업 레코드. 비동기이므로 진행은
// 폴링한다. 담을 것이 하나도 없으면 failed로 기록된다." 기존에는 여기서 500을
// 내 명세와 어긋났고, 부정 입력 훑기(흐름 N)가 빈 환경에서 500을 찾아 고쳤다.
func TestBackupCreateEmptyReturns202Failed(t *testing.T) {
	h, pool := setup(t)

	// 임시 폴더 — 비어 있는 노트·업로드 폴더, 그래프 미포함. 담을 것이 없다.
	tmp := t.TempDir()
	notesDir := filepath.Join(tmp, "notes")
	backupRoot := filepath.Join(tmp, "backups")
	for _, d := range []string{notesDir, backupRoot} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	h.SetScope(backupstore.Scope{
		BackupRoot: backupRoot,
		StoresDir:  filepath.Join(tmp, "stores"),
		NotesDir:   notesDir,
		UploadsDir: filepath.Join(tmp, "uploads"),
	})

	body := `{"kind":"manual","includesGraph":false}`
	rec := do(t, h, "POST", "/backups", "", body)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("백업 생성 상태 = %d, 기대 202 (명세 §4.10 — 빈 환경도 202, 본문: %s)",
			rec.Code, rec.Body.String())
	}
	var resp struct {
		ID    string `json:"id"`
		State string `json:"state"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}

	// 상태 확인 — failed (담을 것이 없음). 500이 아니라 레코드가.failed로 남는다.
	var state string
	pool.QueryRow(context.Background(),
		"SELECT state::text FROM backup WHERE id = $1", resp.ID).Scan(&state)
	if state != "failed" {
		t.Errorf("백업 상태 = %s, 기대 failed (명세 §4.10 — 담을 것이 없으면 failed)", state)
	}

	// 테스트가 만든 백업 행은 반드시 정리한다.
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", resp.ID)
	})
}
