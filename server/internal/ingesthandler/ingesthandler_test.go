// ingesthandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.5 기준: 저장소 연결/문서 업로드 202, 잡 취소 204/404/409,
// 미리보기→커밋 2단계(R-ING-1: preview_ready에서만 커밋).
// 상태 열거형: job_state = ('queued','running','preview_ready','committed','failed','cancelled').
// 테스트가 만든 행만 정리한다 (t.Cleanup) — 개발 DB의 기존 행은 건드리지 않는다.

package ingesthandler

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/go-chi/chi/v5"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

const testDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

// setup은 이 테스트 전용의 격리 스키마 풀로 핸들러를 만든다 (지시 95 D-81 (가)).
//
// 왜 격리인가: 업로드·커밋이 버킷·문서·인제스트 잡·검수 큐·그래프에 동시에 쓴다.
// 개발 스키마를 다른 패키지와 같이 쓰면 개수를 세는 단언이 다른 테스트의 행에
// 흔들린다. 스키마를 따로 쓰면 그 경합이 없고 개수를 정확히 세볼 수 있다.
// 빈 스키마이므로 워크스페이스 행을 여기서 심는다.
func setup(t *testing.T) (*Handler, *pgxpool.Pool) {
	t.Helper()

	pool, err := testdb.NewIsolatedE(t)
	if err != nil {
		// DB가 없거나 스키마를 만들 수 없으면 건너뛴다 — 기존과 같은 환경 조건.
		t.Skipf("격리 스키마를 만들 수 없음 (스킵): %v", err)
	}
	testdb.SeedWorkspaceT(t, pool)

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

	// 지시 55 V2: 매 실행 고유 ID + 고유 이름 (버킷 이름은 활성 제약이 고유).
	// 이름은 버킷 ID 전체를 쓴다 — bktID[4:12]는 ULID의 하위 4바이트 = 밀리초
	// 타임스탬프라 같은 밀리초에 만든 버킷들은 이름이 전부 같아져
	// bucket_name_active 제약에 충돌한다 (전체 ID는 무작위 80비트를 포함).
	bktID := ulid.Prefix("bkt", ulid.New())
	_, err = pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, $3, 902)",
		bktID, wsID, "인제스트핸들러테스트 "+bktID)
	if err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		// 자기가 만든 행만 지운다. bucket_store가 먼저다 — 버킷을 가리키는
		// 외래 키가 RESTRICT라 스토어 행이 남아 있으면 버킷 DELETE가 실패한다.
		_, _ = pool.Exec(context.Background(), "DELETE FROM ingest_job WHERE bucket_id = $1", bktID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM review_item WHERE bucket_id = $1", bktID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket_store WHERE bucket_id = $1", bktID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})
	return bktID
}

// seedJob은 지정 상태의 잡을 만들고 ID를 반환한다.
// previewNeeded는 커밋 가능 상태(preview_ready)에 미리보기 데이터를 넣을 때 쓴다
// (스키마 제약 ingest_job_preview_gate: committed는 preview NOT NULL).
// 지시 23 B3 ②: 미리보기 노드에는 유효한 3마디 gid가 있어야 커밋된다.
func seedJob(t *testing.T, pool *pgxpool.Pool, bucketID string, state string, previewNeeded bool) string {
	t.Helper()

	id := "job-" + ulid.New()
	var err error
	if previewNeeded {
		// 유효한 3마디 gid — 워크스페이스:버킷:유형-ULID (정규식 통과)
		preview := `{"nodes":[{"gid":"ws-test:` + bucketID + `:node-01H2ZK8S4X0000000000000000","label":"개념","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.9,"source":"test.md","excerpt":"테스트"}]}`
		_, err = pool.Exec(context.Background(),
			"INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, preview) "+
				"VALUES ($1, $2, 'document', $3::job_state, 'test.md', $4::jsonb)",
			id, bucketID, state, preview)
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

// TestConnectRepoOK는 저장소 연결이 경로 검증을 통과하면 잡을 만들고 202를 반환하는지 확인한다.
// 지시 42 D-34: 501을 풀고 저장소 인제스트(ETL)로 전환 — 잡 생성 + 202.
func TestConnectRepoOK(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	// 임시 디렉토리를 REPO_ROOT로 설정하고 그 아래 경로로 테스트.
	tmpDir := t.TempDir()
	t.Setenv("REPO_ROOT", tmpDir)
	subDir := filepath.Join(tmpDir, "repos")
	if err := os.Mkdir(subDir, 0o755); err != nil {
		t.Fatalf("임시 디렉토리 생성 실패: %v", err)
	}

	body := `{"path":"` + subDir + `"}`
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
	if resp.JobID == "" {
		t.Error("응답에 jobId 없음")
	}
	if resp.Status != "queued" {
		t.Errorf("status = %s, 기대 queued", resp.Status)
	}
	if resp.Kind != "repository" {
		t.Errorf("kind = %s, 기대 repository", resp.Kind)
	}

	// 잡 1행이 생성됐는지 확인.
	var count int
	err := pool.QueryRow(context.Background(),
		"SELECT COUNT(*) FROM ingest_job WHERE bucket_id = $1 AND kind = 'repository'", bktID).Scan(&count)
	if err != nil {
		t.Fatalf("잡 수 조회 실패: %v", err)
	}
	if count != 1 {
		t.Errorf("잡 수 = %d, 기대 1", count)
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
// 지시 37 (B) D-28: 경로 검증이 먼저이므로 유효한 로컬 경로를 사용해야 버킷 확인까지 도달한다.
func TestConnectRepoBucketNotFound(t *testing.T) {
	h, _ := setup(t)

	// 임시 디렉토리를 REPO_ROOT로 설정하고 그 아래 경로로 테스트.
	tmpDir := t.TempDir()
	t.Setenv("REPO_ROOT", tmpDir)

	rec := do(t, h, "POST", "/buckets/bkt-72HFE865V215DE1CTEWH0AVNH9/ingest/repos",
		"bucketId", "bkt-72HFE865V215DE1CTEWH0AVNH9", `{"path":"`+tmpDir+`"}`)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/bucket-not-found") {
		t.Errorf("problem type = %s, bucket-not-found 기대", got)
	}
}

// TestUploadDocumentOK는 문서 업로드 잡이 202 + 'queued'로 기록되는지 확인한다.
// 열거형: job_kind에 'document' (스키마). 멀티파트 업로드 (API 명세 §4.5 v0.10).
func TestUploadDocumentOK(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	// 테스트용 업로드 루트를 임시 디렉터리로 주입
	tmp := t.TempDir()
	h.uploadRoot = tmp

	// 멀티파트 본문 생성: .md 파일 1개
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	part, err := mw.CreateFormFile("files", "guide.md")
	if err != nil {
		t.Fatalf("폼 파일 생성 실패: %v", err)
	}
	_, _ = part.Write([]byte("# 가이드\n\n테스트 문서입니다.\n"))
	if err := mw.Close(); err != nil {
		t.Fatalf("멀티파트 종료 실패: %v", err)
	}

	req := httptest.NewRequest("POST", "/buckets/"+bktID+"/ingest/documents", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()

	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("bucketId", bktID)
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
	h.UploadDocument(rec, req)

	if rec.Code != http.StatusAccepted {
		t.Fatalf("상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		Count   int `json:"count"`
		Skipped []struct {
			Name   string `json:"name"`
			Reason string `json:"reason"`
		} `json:"skipped"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Count != 1 {
		t.Errorf("count = %d, 기대 1", resp.Count)
	}
	if len(resp.Skipped) != 0 {
		t.Errorf("skipped = %v, 기대 빈 배열", resp.Skipped)
	}

	// 업로드 루트 아래에 파일이 생겼는지 확인
	entries, err := os.ReadDir(tmp)
	if err != nil {
		t.Fatalf("업로드 루트 조회 실패: %v", err)
	}
	if len(entries) != 1 {
		t.Errorf("업로드 루트 항목 = %d, 기대 1", len(entries))
	}

	// DB에 잡이 생성되고 source_ref가 상대 경로인지 확인
	var state, sourceRef string
	err = pool.QueryRow(context.Background(),
		"SELECT state::text, source_ref FROM ingest_job WHERE bucket_id = $1 AND kind = 'document' ORDER BY queued_at DESC LIMIT 1",
		bktID).Scan(&state, &sourceRef)
	if err != nil {
		t.Fatalf("잡 재조회 실패: %v", err)
	}
	if state != "queued" {
		t.Errorf("DB 상태 = %s, 기대 queued", state)
	}
	if strings.HasPrefix(sourceRef, "/") || strings.Contains(sourceRef, "..") {
		t.Errorf("source_ref = %s, 기대 상대 경로 (업로드 루트 기준)", sourceRef)
	}
}

// TestUploadSecretRejectedAfterFix는 지시 113 D-99의 고치기 전 실패 확인 ②다.
// 기대: 내장 시크릿 패턴(*secret*)에 걸려 skipped 에 '제외 패턴' 사유로 들어간다.
// 정상 파일과 함께 업로드한다 — 전체가 배제되면 400 (기존 동작)이므로.
// 현재 동작: 확장자 검사(.md)만 통과해 잡이 생성된다 → 이 테스트는 실패한다.
// 고친 뒤(지시 113 5번)에는 통과해야 한다.
func TestUploadSecretRejectedAfterFix(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	tmp := t.TempDir()
	h.uploadRoot = tmp

	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	// 정상 파일 1개 + 시크릿 파일 1개.
	part, err := mw.CreateFormFile("files", "guide.md")
	if err != nil {
		t.Fatalf("폼 파일 생성 실패: %v", err)
	}
	_, _ = part.Write([]byte("# 가이드\n\n테스트 문서입니다.\n"))
	part2, err := mw.CreateFormFile("files", "secret-notes.md")
	if err != nil {
		t.Fatalf("폼 파일 생성 실패: %v", err)
	}
	_, _ = part2.Write([]byte("# 비밀 메모\n\n무해한 글자\n"))
	if err := mw.Close(); err != nil {
		t.Fatalf("멀티파트 종료 실패: %v", err)
	}

	req := httptest.NewRequest("POST", "/buckets/"+bktID+"/ingest/documents", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()

	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("bucketId", bktID)
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
	h.UploadDocument(rec, req)

	if rec.Code != http.StatusAccepted {
		t.Fatalf("상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		Count   int `json:"count"`
		Skipped []struct {
			Name   string `json:"name"`
			Reason string `json:"reason"`
		} `json:"skipped"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Count != 1 {
		t.Errorf("실패 확인 (현재 동작): count = %d, 기대 1 — 정상 파일만 받아야 함", resp.Count)
	}
	if len(resp.Skipped) != 1 || resp.Skipped[0].Name != "secret-notes.md" || resp.Skipped[0].Reason != "제외 패턴" {
		t.Errorf("실패 확인 (현재 동작): skipped = %v, 기대 [{secret-notes.md 제외 패턴}]", resp.Skipped)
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

// TestCancelJobNotFound는 없는 잡 취소가 204인지 확인한다.
// 지시 90 D-76: 멱등 — 없는 잡도 204를 낸다 (명세 §2.5).
func TestCancelJobNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "DELETE", "/ingest/jobs/job-DN65R6PPG2X7R5JQC42EJ5E6RH",
		"jobId", "job-DN65R6PPG2X7R5JQC42EJ5E6RH", "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204", rec.Code)
	}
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
		State   string `json:"state"`
		Preview struct {
			Nodes []map[string]any `json:"nodes"`
		} `json:"preview"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &preview); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if preview.State != "preview_ready" {
		t.Errorf("state = %s, 기대 preview_ready", preview.State)
	}
	if len(preview.Preview.Nodes) == 0 {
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
// 지시 37 (B) D-28: 경로 검증을 통과해야 잡 취소까지 도달한다.
func TestDisconnectRepoOK(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	jobID := seedJob(t, pool, bktID, "queued", false)

	// 임시 디렉토리를 REPO_ROOT로 설정하고 그 아래 경로를 잡 source_ref로 맞춤.
	tmpDir := t.TempDir()
	t.Setenv("REPO_ROOT", tmpDir)
	repoPath := filepath.Join(tmpDir, "disc")
	if err := os.Mkdir(repoPath, 0o755); err != nil {
		t.Fatalf("임시 디렉토리 생성 실패: %v", err)
	}
	_, err := pool.Exec(context.Background(),
		"UPDATE ingest_job SET kind = 'repository', source_ref = $1 WHERE id = $2", repoPath, jobID)
	if err != nil {
		t.Fatalf("잡 수정 실패: %v", err)
	}

	body := `{"bucketId":"` + bktID + `","path":"` + repoPath + `"}`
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

// ── 문서 업로드 멀티파트 테스트 (지시 10, API 명세 §4.5 v0.10) ────────────────

// multipartRequest는 멀티파트 요청을 만들어 핸들러를 호출한다.
func multipartRequest(t *testing.T, h *Handler, bucketID, uploadRoot string, files map[string][]byte) *httptest.ResponseRecorder {
	t.Helper()

	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for name, content := range files {
		part, err := mw.CreateFormFile("files", name)
		if err != nil {
			t.Fatalf("폼 파일 생성 실패: %v", err)
		}
		if _, err := part.Write(content); err != nil {
			t.Fatalf("폼 파일 쓰기 실패: %v", err)
		}
	}
	if err := mw.Close(); err != nil {
		t.Fatalf("멀티파트 종료 실패: %v", err)
	}

	req := httptest.NewRequest("POST", "/buckets/"+bucketID+"/ingest/documents", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()

	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("bucketId", bucketID)
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))

	// 테스트용 업로드 루트 주입
	h.uploadRoot = uploadRoot
	h.UploadDocument(rec, req)
	return rec
}

// TestUploadDocumentPathTraversal은 파일명에 ../ 포함 시 루트 밖에 파일이 생기지 않는지 확인한다.
// 보안: 경로 순회 차단 (보안 가이드 §4.2).
// filepath.Base이 마지막 성분만 추출하므로 '../evil.md'는 'evil.md'로 저장된다 — 이는 안전.
// 테스트는 루트 밖으로 나가지 않는지 확인한다.
func TestUploadDocumentPathTraversal(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	tmp := t.TempDir()
	// 악성 파일명: 루트 밖으로 나가려 시도 — filepath.Base이 정리하므로 안전해야 함
	rec := multipartRequest(t, h, bktID, tmp, map[string][]byte{
		"../evil.md": []byte("# 악성\n"),
	})

	// 202여야 함 (파일명은 정리되어 안전)
	if rec.Code != http.StatusAccepted {
		t.Errorf("상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}

	// 루트 밖에 파일이 생기지 않았는지 확인 — 임시 디렉터리의 부모 방향 확인
	parent := filepath.Dir(tmp)
	entries, err := os.ReadDir(parent)
	if err != nil {
		t.Fatalf("부모 디렉터리 조회 실패: %v", err)
	}
	for _, e := range entries {
		if e.Name() == "evil.md" {
			t.Error("루트 밖에 evil.md가 생성됨 — 경로 순회 차단 실패")
		}
	}

	// DB에는 잡이 생성되어야 함 (파일명은 정리되어 저장됨)
	var count int
	err = pool.QueryRow(context.Background(),
		"SELECT COUNT(*) FROM ingest_job WHERE bucket_id = $1 AND kind = 'document'", bktID).Scan(&count)
	if err != nil {
		t.Fatalf("잡 개수 조회 실패: %v", err)
	}
	if count != 1 {
		t.Errorf("잡 개수 = %d, 기대 1 (파일명 정리되어 저장됨)", count)
	}

	// source_ref가 상대 경로인지 확인
	var sourceRef string
	err = pool.QueryRow(context.Background(),
		"SELECT source_ref FROM ingest_job WHERE bucket_id = $1 AND kind = 'document' LIMIT 1", bktID).Scan(&sourceRef)
	if err != nil {
		t.Fatalf("source_ref 조회 실패: %v", err)
	}
	if strings.HasPrefix(sourceRef, "/") || strings.Contains(sourceRef, "..") {
		t.Errorf("source_ref = %s, 기대 상대 경로 (업로드 루트 기준)", sourceRef)
	}
}

// TestUploadDocumentInvalidExtension은 허용하지 않는 확장자가 400인지 확인한다.
func TestUploadDocumentInvalidExtension(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	tmp := t.TempDir()
	// .exe 확장자 — 허용하지 않음
	rec := multipartRequest(t, h, bktID, tmp, map[string][]byte{
		"malware.exe": []byte("MZ..."),
	})

	if rec.Code != http.StatusBadRequest {
		t.Errorf("상태 = %d, 기대 400 (본문: %s)", rec.Code, rec.Body.String())
	}
	// 문제 형식 확인
	if ct := rec.Header().Get("Content-Type"); ct != "application/problem+json" {
		t.Errorf("Content-Type = %q, 기대 application/problem+json", ct)
	}
}

// TestUploadDocumentFileTooLarge는 파일당 한도 초과가 413인지 확인한다 (지시 11-F).
// 한도를 핸들러 필드로 주입해 작은 한도로 테스트한다 — 기본값(10MB)은 바꾸지 않는다.
func TestUploadDocumentFileTooLarge(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	tmp := t.TempDir()
	h.uploadRoot = tmp
	h.maxFileSize = 100 // 100바이트 초과 파일 → 413 기대

	// 200바이트 파일 — 한도(100) 초과
	rec := multipartRequest(t, h, bktID, tmp, map[string][]byte{
		"big.md": bytes.Repeat([]byte("x"), 200),
	})

	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("상태 = %d, 기대 413 (본문: %s)", rec.Code, rec.Body.String())
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/upload-too-large") {
		t.Errorf("problem type = %s, upload-too-large 기대", got)
	}

	// 실패 시 잡 행이 생기지 않아야 함 (트랜잭션 롤백)
	var count int
	if err := pool.QueryRow(context.Background(),
		"SELECT COUNT(*) FROM ingest_job WHERE bucket_id = $1 AND kind = 'document'", bktID).Scan(&count); err != nil {
		t.Fatalf("잡 개수 조회 실패: %v", err)
	}
	if count != 0 {
		t.Errorf("잡 개수 = %d, 기대 0 (롤백)", count)
	}
}

// TestUploadDocumentRequestTooLarge는 요청 전체 한도 초과가 413인지 확인한다 (지시 11-F).
func TestUploadDocumentRequestTooLarge(t *testing.T) {
	h, _ := setup(t)
	bktID := seedBucket(t, h.pool)

	tmp := t.TempDir()
	h.uploadRoot = tmp
	h.maxRequestSize = 500  // 요청 전체 500바이트 제한
	h.maxFileSize = 1 << 20 // 파일당 한도는 넉넉히

	// 800바이트 파일 — 요청 전체 한도(500) 초과 → MaxBytesError → 413
	rec := multipartRequest(t, h, bktID, tmp, map[string][]byte{
		"big.md": bytes.Repeat([]byte("y"), 800),
	})

	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("상태 = %d, 기대 413 (본문: %s)", rec.Code, rec.Body.String())
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/upload-too-large") {
		t.Errorf("problem type = %s, upload-too-large 기대", got)
	}
}

// TestUploadDocumentJobsArray는 파일 N개면 jobs[]에 N개가 담기는지 확인한다 (지시 11-E).
func TestUploadDocumentJobsArray(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	tmp := t.TempDir()
	rec := multipartRequest(t, h, bktID, tmp, map[string][]byte{
		"a.md":       []byte("# 가\n"),
		"b.txt":      []byte("# 나\n"),
		"c.markdown": []byte("# 다\n"),
	})

	if rec.Code != http.StatusAccepted {
		t.Fatalf("상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		JobID string `json:"jobId"`
		Count int    `json:"count"`
		Jobs  []struct {
			JobID string `json:"jobId"`
			Name  string `json:"name"`
		} `json:"jobs"`
		Skipped []map[string]string `json:"skipped"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}

	if resp.Count != 3 {
		t.Errorf("count = %d, 기대 3", resp.Count)
	}
	if len(resp.Jobs) != 3 {
		t.Fatalf("jobs[] = %d개, 기대 3개", len(resp.Jobs))
	}
	// 기존 필드 유지 — jobId는 첫 잡
	if resp.JobID == "" {
		t.Error("jobId 필드 없음 — 기존 필드 유지 필요")
	}
	if resp.Jobs[0].JobID != resp.JobID {
		t.Errorf("jobId = %s, jobs[0].jobId = %s — 불일치", resp.JobID, resp.Jobs[0].JobID)
	}
	// 잡별 name이 저장된 파일명인지.
	// 확장자를 보존해야 한다 (지시 53 결함 7) — 명세 §4.5는 경로 구분자·'..'·
	// 제어 문자만 정리하는 것이고 점 치환을 요구하지 않는다.
	// 점까지 '_'로 치환하면 원문 맥락 조회(지시 44 D-37)의 확장자 검사를
	// 통과하지 못해 업로드 문서의 원문 맥락이 항상 실패했다.
	names := map[string]bool{}
	for _, j := range resp.Jobs {
		names[j.Name] = true
		if !strings.HasSuffix(j.JobID, "") || j.JobID == "" {
			t.Errorf("jobs[].jobId 비어 있음")
		}
	}
	for _, want := range []string{"a.md", "b.txt", "c.markdown"} {
		if !names[want] {
			t.Errorf("jobs[]에 %s 없음 (받은 것: %v)", want, names)
		}
	}

	// 저장된 파일명과 source_ref에도 확장자가 그대로 있어야 한다.
	// 원문 맥락이 이 경로를 그대로 쓰기 때문이다.
	var refs []string
	rows, err := pool.Query(context.Background(),
		"SELECT source_ref FROM ingest_job WHERE bucket_id = $1 AND kind = 'document'", bktID)
	if err != nil {
		t.Fatalf("source_ref 조회 실패: %v", err)
	}
	defer rows.Close()
	for rows.Next() {
		var ref string
		_ = rows.Scan(&ref)
		refs = append(refs, ref)
	}
	for _, ref := range refs {
		if !strings.HasSuffix(ref, ".md") && !strings.HasSuffix(ref, ".txt") &&
			!strings.HasSuffix(ref, ".markdown") {
			t.Errorf("source_ref에 확장자가 없음: %s", ref)
		}
		if !e2eFileExistsUnder(tmp, ref) {
			t.Errorf("source_ref가 가리키는 파일이 없음: %s", ref)
		}
	}

	// DB에도 잡 3개
	var count int
	if err := pool.QueryRow(context.Background(),
		"SELECT COUNT(*) FROM ingest_job WHERE bucket_id = $1 AND kind = 'document'", bktID).Scan(&count); err != nil {
		t.Fatalf("잡 개수 조회 실패: %v", err)
	}
	if count != 3 {
		t.Errorf("DB 잡 개수 = %d, 기대 3", count)
	}
}

// TestUploadDocumentRollbackOnFailure는 뒤쪽 파일 저장 실패 시 앞쪽 잡 행·폴더가
// 남지 않는지 확인한다 (지시 11-D). 앞 파일은 정상, 뒤 파일은 저장 단계 실패
// (확장자는 통과하지만 내용이 바이너리 → validateUTF8Text 거부 → 저장 실패 → 롤백).
func TestUploadDocumentRollbackOnFailure(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	tmp := t.TempDir()
	h.uploadRoot = tmp

	// 순서 제어를 위해 직접 multipart 구성
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for _, f := range []struct {
		name    string
		content []byte
	}{
		{"first.md", []byte("# 처음\n")},                                        // 정상 — 앞쪽
		{"second.md", []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}}, // PNG 매직 바이트 — 저장 실패
	} {
		part, err := mw.CreateFormFile("files", f.name)
		if err != nil {
			t.Fatalf("폼 파일 생성 실패: %v", err)
		}
		if _, err := part.Write(f.content); err != nil {
			t.Fatalf("폼 파일 쓰기 실패: %v", err)
		}
	}
	if err := mw.Close(); err != nil {
		t.Fatalf("멀티파트 종료 실패: %v", err)
	}

	req := httptest.NewRequest("POST", "/buckets/"+bktID+"/ingest/documents", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("bucketId", bktID)
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
	h.UploadDocument(rec, req)

	// 저장 실패 → 500 (내부 오류) — 트랜잭션 전체 롤백 기대
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("상태 = %d, 기대 500 (본문: %s)", rec.Code, rec.Body.String())
	}

	// 잡 행 0건 — 앞 파일의 INSERT도 롤백되어야 함
	var count int
	if err := pool.QueryRow(context.Background(),
		"SELECT COUNT(*) FROM ingest_job WHERE bucket_id = $1 AND kind = 'document'", bktID).Scan(&count); err != nil {
		t.Fatalf("잡 개수 조회 실패: %v", err)
	}
	if count != 0 {
		t.Errorf("잡 개수 = %d, 기대 0 (트랜잭션 롤백)", count)
	}

	// 폴더 없음 — 이번 요청이 만든 폴더 전체 삭제
	entries, err := os.ReadDir(tmp)
	if err != nil {
		t.Fatalf("업로드 루트 조회 실패: %v", err)
	}
	if len(entries) != 0 {
		names := []string{}
		for _, e := range entries {
			names = append(names, e.Name())
		}
		t.Errorf("업로드 루트에 남은 폴더: %v — 기대 빈 디렉터리 (폴더 전체 삭제)", names)
	}
}

// TestUploadRootDefaultIsAbsolute는 기본 업로드 루트가 절대 경로인지 확인한다 (지시 11-B).
func TestUploadRootDefaultIsAbsolute(t *testing.T) {
	// 환경변수 없이 계산
	t.Setenv("UPLOAD_ROOT", "")
	root := DefaultUploadRoot()
	if !filepath.IsAbs(root) {
		t.Errorf("기본 업로드 루트 = %s, 기대 절대 경로", root)
	}
	if !strings.HasSuffix(root, "uploads") {
		t.Errorf("기본 업로드 루트 = %s, 'uploads'로 끝나야 함", root)
	}
}

// TestUploadRootEnvOverride는 UPLOAD_ROOT 환경변수가 절대 경로로 반영되는지 확인한다 (지시 11-B).
func TestUploadRootEnvOverride(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("UPLOAD_ROOT", tmp)
	root := DefaultUploadRoot()
	if root != tmp {
		t.Errorf("업로드 루트 = %s, 기대 %s (환경변수 그대로)", root, tmp)
	}
}

// TestUploadDocumentJSONRejected는 JSON 본문이 400인지 확인한다.
// API 명세 §4.5 v0.10: JSON {path} 입력 폐기.
func TestUploadDocumentJSONRejected(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	tmp := t.TempDir()
	h.uploadRoot = tmp

	// JSON 본문 — 멀티파트가 아님
	body := `{"path":"/etc/passwd"}`
	req := httptest.NewRequest("POST", "/buckets/"+bktID+"/ingest/documents", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()

	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("bucketId", bktID)
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
	h.UploadDocument(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("상태 = %d, 기대 400 (본문: %s)", rec.Code, rec.Body.String())
	}
}

// TestUploadDocumentBucketNotFound는 없는 버킷이 404인지 확인한다.
func TestUploadDocumentBucketNotFound(t *testing.T) {
	h, _ := setup(t)

	tmp := t.TempDir()
	rec := multipartRequest(t, h, "bkt-72HFE865V215DE1CTEWH0AVNH9", tmp, map[string][]byte{
		"test.md": []byte("# 테스트\n"),
	})

	if rec.Code != http.StatusNotFound {
		t.Errorf("상태 = %d, 기대 404", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/bucket-not-found") {
		t.Errorf("problem type = %s, bucket-not-found 기대", got)
	}
}

// T1: 미리보기 타입 불일치 테스트 (지시 18-1, 지시 19)
// 워커 형식 {"nodes":[{…},{…}]}를 넣고 노드 2개가 응답에 나오는지 확인.
// 깨진 JSON이면 500.
func TestPreviewWorkerFormat(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	// 테스트용 워크스페이스 + 버킷 생성
	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}
	// 지시 55 V2: 매 실행 고유 ID + 고유 이름 (ID 전체 — 앞 8자는 밀리초라 충돌).
	bucketID := ulid.Prefix("bkt", ulid.New())
	if _, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order, archived_at) VALUES ($1, $2, $3, 'active', 903, NULL)",
		bucketID, wsID, "T1 테스트 "+bucketID); err != nil {
		t.Fatalf("버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM ingest_job WHERE bucket_id = $1", bucketID)
		pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bucketID)
	})

	// 워커 형식으로 미리보기 저장 (지시 18-1)
	jobID := "job-T1PRV000000000000000000000"
	workerPreview := `{"nodes":[{"gid":"n1","label":"개념1","type":"CONCEPT","confidenceTag":"EXTRACTED","confidence":0.9},{"gid":"n2","label":"개념2","type":"CONCEPT","confidenceTag":"EXTRACTED","confidence":0.8}]}`
	pool.Exec(ctx, "DELETE FROM ingest_job WHERE id = $1", jobID)
	if _, err := pool.Exec(ctx,
		"INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, preview) "+
			"VALUES ($1, $2, 'document', 'preview_ready'::job_state, 'test.md', $3::jsonb)",
		jobID, bucketID, workerPreview); err != nil {
		t.Fatalf("잡 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM ingest_job WHERE id = $1", jobID)
	})

	// 미리보기 조회
	req := httptest.NewRequest(http.MethodGet, "/ingest/jobs/"+jobID+"/preview", nil)
	req = withURLParam(req, "jobId", jobID)
	rec := httptest.NewRecorder()
	h.PreviewJob(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		Preview struct {
			Nodes []map[string]any `json:"nodes"`
		} `json:"preview"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("응답 파싱 실패: %v", err)
	}
	if len(resp.Preview.Nodes) != 2 {
		t.Errorf("노드 수 = %d, 기대 2", len(resp.Preview.Nodes))
	}
}

// T1b: 깨진 JSON 미리보기는 500
func TestPreviewBrokenJSON(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}
	// 지시 55 V2: 매 실행 고유 ID + 고유 이름 (ID 전체 — 앞 8자는 밀리초라 충돌).
	bucketID := ulid.Prefix("bkt", ulid.New())
	if _, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order, archived_at) VALUES ($1, $2, $3, 'active', 904, NULL)",
		bucketID, wsID, "T1b 테스트 "+bucketID); err != nil {
		t.Fatalf("버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM ingest_job WHERE bucket_id = $1", bucketID)
		pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bucketID)
	})

	jobID := "job-T1RKNSN0000000000000000000"
	// 워커 형식이 아닌 JSON — 서버는 500을 돌려야 함
	_, err := pool.Exec(ctx,
		"INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, preview) "+
			"VALUES ($1, $2, 'document', 'preview_ready'::job_state, 'test.md', $3::jsonb)",
		jobID, bucketID, `["배열은 객체가 아님"]`)
	if err != nil {
		t.Fatalf("잡 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM ingest_job WHERE id = $1", jobID)
	})

	req := httptest.NewRequest(http.MethodGet, "/ingest/jobs/"+jobID+"/preview", nil)
	req = withURLParam(req, "jobId", jobID)
	rec := httptest.NewRecorder()
	h.PreviewJob(rec, req)

	if rec.Code != http.StatusInternalServerError {
		t.Errorf("상태 = %d, 기대 500 (본문: %s)", rec.Code, rec.Body.String())
	}
}

func withURLParam(req *http.Request, key, value string) *http.Request {
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add(key, value)
	return req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
}

// 지시 22: 가짜 Runner로 Start 호출 검증.
type fakeRunner struct {
	mu      sync.Mutex
	started []string
}

func (r *fakeRunner) Start(jobID string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.started = append(r.started, jobID)
}

func (r *fakeRunner) count() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.started)
}

// 테스트: 저장소 연결이 잡을 만들고 Runner.Start를 호출함 (지시 42 D-34 — 501 해제).
func TestRunnerStartCalledOnUpload(t *testing.T) {
	h, pool := setup(t)

	// 가짜 Runner 주입
	runner := &fakeRunner{}
	h.SetRunner(runner)

	// 테스트 버킷 생성
	bktID := seedBucket(t, pool)

	// 임시 디렉토리를 REPO_ROOT로 설정하고 그 아래 경로로 테스트.
	tmpDir := t.TempDir()
	t.Setenv("REPO_ROOT", tmpDir)
	subDir := filepath.Join(tmpDir, "test")
	if err := os.Mkdir(subDir, 0o755); err != nil {
		t.Fatalf("임시 디렉토리 생성 실패: %v", err)
	}

	// 저장소 연결 요청 — 지시 42 D-34: 잡 생성 + 202.
	body := `{"path":"` + subDir + `"}`
	rec := do(t, h, "POST", "/buckets/"+bktID+"/ingest/repos", "bucketId", bktID, body)

	if rec.Code != http.StatusAccepted {
		t.Fatalf("상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}

	// Runner.Start가 1회 호출되어야 함 (기존 ingestrunner 경로).
	if runner.count() != 1 {
		t.Errorf("Runner.Start 호출 수 = %d, 기대 1", runner.count())
	}
}

// TestSanitizeFilenameKeepsExtension은 파일명 정리 규칙을 직접 확인한다 (지시 53 결함 7).
//
// 규칙: 경로 구분자·제어 문자·공백은 '_'로 치환, 확장자의 점은 보존,
//
//	연속된 점('..')은 '_'로 접는다.
//
// 왜 중요한가: 점까지 지우면 확장자가 사라져 원문 맥락 조회(지시 44 D-37)의
// 확장자 검사를 통과하지 못한다 — 업로드 문서의 원문 맥락이 전부 실패한다.
// 동시에 경로 순회는 막아야 하므로 '..' 성분은 반드시 접힌다.
func TestSanitizeFilenameKeepsExtension(t *testing.T) {
	// 일반 이름 — 확장자와 글자가 그대로 남아야 한다.
	kept := []string{"게이트설계.md", "a.markdown", "b.txt", "가나다.md"}
	for _, name := range kept {
		if got := sanitizeFilename(name); got != name {
			t.Errorf("sanitizeFilename(%q) = %q — 일반 이름은 그대로여야 한다", name, got)
		}
	}

	// 공백·경로 구분자는 '_'로 치환되고, 결과에 위험 문자가 남아선 안 된다.
	for _, name := range []string{"my doc.txt", "../../etc/passwd", `a\b.md`, "..", "....", "a..b.md"} {
		got := sanitizeFilename(name)
		if strings.ContainsAny(got, "/\\") {
			t.Errorf("sanitizeFilename(%q) = %q — 경로 구분자가 남음", name, got)
		}
		if strings.Contains(got, "..") {
			t.Errorf("sanitizeFilename(%q) = %q — '..' 성분이 남음 (경로 순회 위험)", name, got)
		}
		if got == "" {
			t.Errorf("sanitizeFilename(%q) = \"\" — 이름이 사라지면 업로드 응답의 파일명을 못 돌려준다", name)
		}
	}

	// 확장자가 있는 이름은 정리 후에도 확장자를 유지해야 한다
	// (원문 맥락 조회의 확장자 검사가 이 값을 쓴다 — 지시 44 D-37).
	for _, name := range []string{"my doc.md", "../note.txt", "a..b.markdown"} {
		got := sanitizeFilename(name)
		ext := path.Ext(got)
		if ext == "" {
			t.Errorf("sanitizeFilename(%q) = %q — 확장자가 사라짐", name, got)
		}
	}
}

// e2eFileExistsUnder는 루트 기준 상대 경로에 파일이 있는지 본다.
func e2eFileExistsUnder(root, rel string) bool {
	_, err := os.Stat(filepath.Join(root, rel))
	return err == nil
}
