// migrationhandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.7 기준: 물리 통합 202 + 마이그레이션 잡, 확인 토큰 없으면 422,
// 스냅샷 목록, 진행 상태 조회. 상태 열거형:
//   migration_state = ('pending','running','completed','failed','rolled_back')
//   migration_direction = ('logical_to_physical','physical_to_logical')
// 테스트가 만든 행만 정리한다 (t.Cleanup) — 개발 DB의 기존 행은 건드리지 않는다.

package migrationhandler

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

	h := New(pool, logging.New(), nil)
	return h, pool
}

// seedBuckets는 테스트용 활성 버킷 3개를 만들고 정리를 등록한다.
func seedBuckets(t *testing.T, pool *pgxpool.Pool) []string {
	t.Helper()

	ctx := context.Background()
	var wsID string
	err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID)
	if err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}

	ids := []string{}
	for i := range 3 {
		bktID := "bkt-" + ulid.New()
		name := "마이그테스트" + string(rune('A'+i)) + "-" + bktID[4:12]
		_, err = pool.Exec(ctx,
			"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, $3, $4)",
			bktID, wsID, name, 910+i)
		if err != nil {
			t.Fatalf("테스트 버킷 생성 실패: %v", err)
		}
		ids = append(ids, bktID)
	}
	t.Cleanup(func() {
		for _, bktID := range ids {
			_, _ = pool.Exec(context.Background(), "DELETE FROM migration WHERE source_bucket_ids @> ARRAY[$1] OR target_bucket_id = $1", bktID)
			_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
		}
	})
	return ids
}

// do는 chi URL 파라미터를 주입해 핸들러를 호출한다.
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
	case method == "POST" && path == "/migration/physical":
		h.Physical(rec, req)
	case method == "POST" && path == "/migration/restore-logical":
		h.RestoreLogical(rec, req)
	case method == "GET" && path == "/migration/snapshots":
		h.Snapshots(rec, req)
	case method == "GET" && strings.HasPrefix(path, "/migration/"):
		h.Get(rec, req)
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

// TestPhysicalOK는 물리 통합 요청이 202 + 스냅샷·잡 생성인지 확인한다.
// 열거형: direction='logical_to_physical', state='pending'.
func TestPhysicalOK(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)

	body := `{"sourceBuckets":["` + buckets[0] + `","` + buckets[1] + `"],` +
		`"targetBucket":"` + buckets[2] + `","confirmToken":"test-token"}`
	rec := do(t, h, "POST", "/migration/physical", "", "", body)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		MigrationID  string   `json:"migrationId"`
		Status       string   `json:"status"`
		SnapshotID   string   `json:"snapshotId"`
		SourceBucket []string `json:"sourceBucket"`
		TargetBucket string   `json:"targetBucket"`
		Steps        []any    `json:"steps"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Status != "pending" {
		t.Errorf("status = %s, 기대 pending", resp.Status)
	}
	if len(resp.Steps) == 0 {
		t.Error("steps가 비어 있음")
	}
	if resp.SnapshotID == "" {
		t.Error("snapshotId가 비어 있음")
	}

	// DB 재조회: 방향·상태 열거형 값 확인
	var direction, state string
	err := pool.QueryRow(context.Background(),
		"SELECT direction::text, state::text FROM migration WHERE id = $1", resp.MigrationID).
		Scan(&direction, &state)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if direction != "logical_to_physical" {
		t.Errorf("방향 = %s, 기대 logical_to_physical", direction)
	}
	if state != "pending" {
		t.Errorf("상태 = %s, 기대 pending", state)
	}

	// 스냅샷 백업도 생성됐는지 확인 (R-MIG-1)
	var backupExists bool
	err = pool.QueryRow(context.Background(),
		"SELECT EXISTS(SELECT 1 FROM backup WHERE id = $1)", resp.SnapshotID).Scan(&backupExists)
	if err != nil {
		t.Fatalf("스냅샷 확인 실패: %v", err)
	}
	if !backupExists {
		t.Error("스냅샷 백업 레코드가 없음")
	}

	// 정리: 스냅샷 백업 (외래 키 순서: migration → backup)
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM migration WHERE id = $1", resp.MigrationID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", resp.SnapshotID)
	})
}

// TestPhysicalTooFewSources는 소스 버킷 1개면 400인지 확인한다.
func TestPhysicalTooFewSources(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)

	body := `{"sourceBuckets":["` + buckets[0] + `"],` +
		`"targetBucket":"` + buckets[1] + `","confirmToken":"test-token"}`
	rec := do(t, h, "POST", "/migration/physical", "", "", body)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/validation-failed") {
		t.Errorf("problem type = %s, validation-failed 기대", got)
	}
}

// TestPhysicalNoToken은 확인 토큰 없으면 422인지 확인한다 (R-INT-2).
func TestPhysicalNoToken(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)

	body := `{"sourceBuckets":["` + buckets[0] + `","` + buckets[1] + `"],` +
		`"targetBucket":"` + buckets[2] + `"}`
	rec := do(t, h, "POST", "/migration/physical", "", "", body)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("상태 = %d, 기대 422", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/physical-integration-forbidden") {
		t.Errorf("problem type = %s, physical-integration-forbidden 기대", got)
	}
}

// TestPhysicalBucketNotFound는 없는 버킷이 404인지 확인한다.
// 토큰이 있으므로 404까지 도달한다 (핸들러는 토큰 확인 후 버킷 존재 검사).
// 소스 버킷 2개 요건도 만족해야 하므로 없는 버킷을 2개로 채운다.
func TestPhysicalBucketNotFound(t *testing.T) {
	h, _ := setup(t)

	body := `{"sourceBuckets":["bkt-9XXBSPV775XG3DNEKDB9CPQTDS","bkt-9XXBSPV775XG3DNEKDB9CPQTDS"],` +
		`"targetBucket":"bkt-9XXBSPV775XG3DNEKDB9CPQTDS","confirmToken":"x"}`
	rec := do(t, h, "POST", "/migration/physical", "", "", body)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404 (본문: %s)", rec.Code, rec.Body.String())
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/bucket-not-found") {
		t.Errorf("problem type = %s, bucket-not-found 기대", got)
	}
}

// TestGetOK는 진행 상태 조회가 필드를 포함하는지 확인한다.
func TestGetOK(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)

	// 먼저 잡 생성
	body := `{"sourceBuckets":["` + buckets[0] + `","` + buckets[1] + `"],` +
		`"targetBucket":"` + buckets[2] + `","confirmToken":"test-token"}`
	rec := do(t, h, "POST", "/migration/physical", "", "", body)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("물리 통합 실패: %d", rec.Code)
	}
	var createResp struct {
		MigrationID string `json:"migrationId"`
		SnapshotID  string `json:"snapshotId"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &createResp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}

	// 진행 상태 조회
	rec = do(t, h, "GET", "/migration/"+createResp.MigrationID, "migrationId", createResp.MigrationID, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	for _, field := range []string{"migrationId", "direction", "status", "sourceBuckets"} {
		if _, ok := resp[field]; !ok {
			t.Errorf("응답에 %s 필드 없음", field)
		}
	}

	// 정리: 스냅샷 백업 (외래 키 순서: migration → backup)
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM migration WHERE id = $1", createResp.MigrationID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", createResp.SnapshotID)
	})
}

// TestGetNotFound는 없는 마이그레이션이 404인지 확인한다.
func TestGetNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/migration/mig-XHRA7B0S9ACA1FWR83FJNNQYS3", "migrationId", "mig-XHRA7B0S9ACA1FWR83FJNNQYS3", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}

// TestSnapshotsOK는 스냅샷 목록이 구조화된 응답을 반환하는지 확인한다.
func TestSnapshotsOK(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/migration/snapshots", "", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Items []struct {
			ID    string `json:"id"`
			State string `json:"state"`
		} `json:"items"`
		Count int `json:"count"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Count != len(resp.Items) {
		t.Errorf("count = %d, items 길이 = %d — 불일치", resp.Count, len(resp.Items))
	}
}
