// ingesthandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.5 기준: 저장소 연결/문서 업로드 202, 잡 취소 204/404/409,
// 미리보기→커밋 2단계(R-ING-1: preview_ready에서만 커밋).
// 상태 열거형: job_state = ('queued','running','preview_ready','committed','failed','cancelled').
// 테스트가 만든 행만 정리한다 (t.Cleanup) — 개발 DB의 기존 행은 건드리지 않는다.

package ingesthandler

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

	h := New(pool, logging.New())
	return h, pool
}

// seedBucket은 테스트용 활성 버킷을 만들고 정리를 등록한다.
func seedBucket(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()

	ctx := context.Background()
	var wsID string
	err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID)
	if err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}

	bktID := "bkt-71HFE865V215DE1CTEWH0AVNH9"
	_, err = pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, $3, 902)",
		bktID, wsID, "인제스트핸들러테스트")
	if err != nil && !strings.Contains(err.Error(), "duplicate key") {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM ingest_job WHERE bucket_id = $1", bktID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})
	return bktID
}

// seedJob은 지정 상태의 잡을 만들고 ID를 반환한다.
// previewNeeded는 커밋 가능 상태(preview_ready)에 미리보기 데이터를 넣을 때 쓴다
// (스키마 제약 ingest_job_preview_gate: committed는 preview NOT NULL).
func seedJob(t *testing.T, pool *pgxpool.Pool, bucketID string, state string, previewNeeded bool) string {
	t.Helper()

	id := "job-" + ulid.New()
	var err error
	if previewNeeded {
		_, err = pool.Exec(context.Background(),
			"INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, preview) "+
				"VALUES ($1, $2, 'document', $3::job_state, 'test.md', '[{\"label\":\"개념\"}]'::jsonb)",
			id, bucketID, state)
	} else {
		_, err = pool.Exec(context.Background(),
			"INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref) "+
				"VALUES ($1, $2, 'document', $3::job_state, 'test.md')",
			id, bucketID, state)
	}
	if err != nil {
		t.Fatalf("테스트 잡 생성 실패: %v", err)
	}
	return id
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
	case method == "GET" && strings.Contains(path, "/ingest/status"):
		h.BucketStatus(rec, req)
	case method == "GET" && strings.HasPrefix(path, "/ingest/jobs/"):
		h.GetJob(rec, req)
	case method == "DELETE" && strings.HasPrefix(path, "/ingest/jobs/"):
		h.CancelJob(rec, req)
	case method == "POST" && strings.HasSuffix(path, "/preview"):
		h.PreviewJob(rec, req)
	case method == "POST" && strings.HasSuffix(path, "/commit"):
		h.CommitJob(rec, req)
	case method == "POST" && strings.HasSuffix(path, "/ingest/repos"):
		h.ConnectRepo(rec, req)
	case method == "POST" && strings.HasSuffix(path, "/ingest/documents"):
		h.UploadDocument(rec, req)
	case method == "POST" && path == "/ingest/repositories":
		h.DisconnectRepo(rec, req)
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

// TestConnectRepoOK는 저장소 연결이 202 + 잡 생성(상태 'queued')인지 확인한다.
// 열거형: job_kind에 'repository', job_state에 'queued' (스키마).
func TestConnectRepoOK(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	body := `{"path":"/repos/demo"}`
	rec := do(t, h, "POST", "/buckets/"+bktID+"/ingest/repos", "bucketId", bktID, body)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		JobID  string `json:"jobId"`
		Status string `json:"status"`
		Kind   string `json:"kind"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Status != "queued" {
		t.Errorf("status = %s, 기대 queued", resp.Status)
	}
	if resp.Kind != "repository" {
		t.Errorf("kind = %s, 기대 repository", resp.Kind)
	}

	// DB 재조회: 잡이 실제로 'queued'로 기록됐는지
	var state string
	err := pool.QueryRow(context.Background(),
		"SELECT state::text FROM ingest_job WHERE id = $1", resp.JobID).Scan(&state)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if state != "queued" {
		t.Errorf("DB 상태 = %s, 기대 queued", state)
	}
}

// TestConnectRepoNoPath는 경로 없음이 400 validation-failed인지 확인한다.
func TestConnectRepoNoPath(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	rec := do(t, h, "POST", "/buckets/"+bktID+"/ingest/repos", "bucketId", bktID, `{"name":"x"}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/validation-failed") {
		t.Errorf("problem type = %s, validation-failed 기대", got)
	}
}

// TestConnectRepoBucketNotFound는 없는 버킷이 404 bucket-not-found인지 확인한다.
func TestConnectRepoBucketNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "POST", "/buckets/bkt-72HFE865V215DE1CTEWH0AVNH9/ingest/repos",
		"bucketId", "bkt-72HFE865V215DE1CTEWH0AVNH9", `{"path":"/x"}`)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/bucket-not-found") {
		t.Errorf("problem type = %s, bucket-not-found 기대", got)
	}
}

// TestUploadDocumentOK는 문서 업로드 잡이 202 + 'queued'로 기록되는지 확인한다.
// 열거형: job_kind에 'document' (스키마).
func TestUploadDocumentOK(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	body := `{"path":"docs/guide.md","name":"guide"}`
	rec := do(t, h, "POST", "/buckets/"+bktID+"/ingest/documents", "bucketId", bktID, body)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		JobID string `json:"jobId"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	var state string
	err := pool.QueryRow(context.Background(),
		"SELECT state::text FROM ingest_job WHERE id = $1", resp.JobID).Scan(&state)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if state != "queued" {
		t.Errorf("DB 상태 = %s, 기대 queued", state)
	}
}

// TestGetJobOK는 잡 조회가 필드를 포함하는지 확인한다.
func TestGetJobOK(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	jobID := seedJob(t, pool, bktID, "queued", false)

	rec := do(t, h, "GET", "/ingest/jobs/"+jobID, "jobId", jobID, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	for _, field := range []string{"id", "bucketId", "kind", "state", "createdAt"} {
		if _, ok := resp[field]; !ok {
			t.Errorf("응답에 %s 필드 없음", field)
		}
	}
}

// TestGetJobNotFound는 없는 잡이 404인지 확인한다.
func TestGetJobNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/ingest/jobs/job-DN65R6PPG2X7R5JQC42EJ5E6RH",
		"jobId", "job-DN65R6PPG2X7R5JQC42EJ5E6RH", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}

// TestCancelQueuedJob은 대기 잡 취소가 204 + DB 'cancelled'인지 확인한다.
// 열거형: job_state에 'cancelled' (스키마).
func TestCancelQueuedJob(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	jobID := seedJob(t, pool, bktID, "queued", false)

	rec := do(t, h, "DELETE", "/ingest/jobs/"+jobID, "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204", rec.Code)
	}

	var state string
	err := pool.QueryRow(context.Background(),
		"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if state != "cancelled" {
		t.Errorf("DB 상태 = %s, 기대 cancelled", state)
	}
}

// TestCancelJobNotFound는 없는 잡 취소가 404인지 확인한다.
func TestCancelJobNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "DELETE", "/ingest/jobs/job-DN65R6PPG2X7R5JQC42EJ5E6RH",
		"jobId", "job-DN65R6PPG2X7R5JQC42EJ5E6RH", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}

// TestCancelRunningJobConflict는 실행 중 잡 취소가 409인지 확인한다.
// 취소 가능 상태는 'queued'뿐이다.
func TestCancelRunningJobConflict(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	jobID := seedJob(t, pool, bktID, "running", false)

	rec := do(t, h, "DELETE", "/ingest/jobs/"+jobID, "jobId", jobID, "")
	if rec.Code != http.StatusConflict {
		t.Fatalf("상태 = %d, 기대 409", rec.Code)
	}
	problemType(t, rec)
}

// TestPreviewAndCommit는 미리보기→커밋 2단계(R-ING-1)를 검증한다:
// preview_ready에서 커밋 204 + DB 'committed', 그 외 상태 커밋은 409.
func TestPreviewAndCommit(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	jobID := seedJob(t, pool, bktID, "preview_ready", true)

	// 미리보기 조회
	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/preview", "jobId", jobID, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("미리보기 상태 = %d, 기대 200", rec.Code)
	}
	var preview struct {
		State   string           `json:"state"`
		Preview []map[string]any `json:"preview"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &preview); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if preview.State != "preview_ready" {
		t.Errorf("state = %s, 기대 preview_ready", preview.State)
	}
	if len(preview.Preview) == 0 {
		t.Error("미리보기 데이터가 비어 있음")
	}

	// 커밋 (preview_ready 상태에서만 허용)
	rec = do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}
	var state string
	err := pool.QueryRow(context.Background(),
		"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if state != "committed" {
		t.Errorf("DB 상태 = %s, 기대 committed", state)
	}
}

// TestCommitNotPreviewReady는 queued 상태에서 커밋이 409인지 확인한다.
func TestCommitNotPreviewReady(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	jobID := seedJob(t, pool, bktID, "queued", false)

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusConflict {
		t.Fatalf("상태 = %d, 기대 409", rec.Code)
	}
	problemType(t, rec)
}

// TestCommitJobNotFound는 없는 잡 커밋이 404인지 확인한다.
func TestCommitJobNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "POST", "/ingest/jobs/job-DN65R6PPG2X7R5JQC42EJ5E6RH/commit",
		"jobId", "job-DN65R6PPG2X7R5JQC42EJ5E6RH", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}

// TestBucketStatusOK는 버킷 상태 목록이 생성 잡을 포함하는지 확인한다.
func TestBucketStatusOK(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	jobID := seedJob(t, pool, bktID, "queued", false)

	rec := do(t, h, "GET", "/buckets/"+bktID+"/ingest/status", "bucketId", bktID, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Items []struct {
			ID string `json:"id"`
		} `json:"items"`
		Count int `json:"count"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	found := false
	for _, it := range resp.Items {
		if it.ID == jobID {
			found = true
		}
	}
	if !found {
		t.Errorf("생성한 잡이 목록에 없음: %s", jobID)
	}
}

// TestDisconnectRepoMissingFields는 필수 필드 없음이 400인지 확인한다.
func TestDisconnectRepoMissingFields(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "POST", "/ingest/repositories", "", "", `{"bucketId":"x"}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400", rec.Code)
	}
	problemType(t, rec)
}

// TestDisconnectRepoOK는 연결 해제가 실행 중/대기 잡만 취소하는지 확인한다.
func TestDisconnectRepoOK(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	jobID := seedJob(t, pool, bktID, "queued", false)
	// 소스 참조를 저장소 경로로 맞춤
	_, err := pool.Exec(context.Background(),
		"UPDATE ingest_job SET kind = 'repository', source_ref = '/repos/disc' WHERE id = $1", jobID)
	if err != nil {
		t.Fatalf("잡 수정 실패: %v", err)
	}

	body := `{"bucketId":"` + bktID + `","path":"/repos/disc"}`
	rec := do(t, h, "POST", "/ingest/repositories", "", "", body)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Disconnected  bool `json:"disconnected"`
		CancelledJobs int  `json:"cancelledJobs"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if !resp.Disconnected {
		t.Error("disconnected = false")
	}
	if resp.CancelledJobs < 1 {
		t.Errorf("cancelledJobs = %d, 기대 1 이상", resp.CancelledJobs)
	}
}
