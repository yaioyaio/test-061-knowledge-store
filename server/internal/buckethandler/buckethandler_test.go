// buckethandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.2 기준: 목록·생성·수정·아카이브·복원·완전삭제·통계.
// 상태 열거형: bucket_state = ('active','archived','purged'), ingest_mode = ('auto','semi_auto','manual').
// 테스트가 만든 행만 정리한다 (t.Cleanup) — 개발 DB의 기존 행은 건드리지 않는다.

package buckethandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

const testDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

// setup은 이 테스트 전용의 격리 스키마 풀로 핸들러를 만든다 (지시 94 (다)).
//
// 왜 격리인가: 그동안 개발 DB(public 스키마)를 다른 패키지와 같이 썼다. 패키지는
// 병렬로 돌므로 서로의 행을 보고 상태가 바뀐다 — 실제로 버킷 핸들러가 넣은
// migration 행을 조립 경로의 시작 복구가 'failed'로 바꿔 422가 나got었다.
// 스키마마다 마이그레이션을 새로 적용하므로 워크스페이스 행도 여기서 심는다
// (빈 스키마에는 행이 없다 — 서버가 시작 때 보장하는 것과 같은 방식).
func setup(t *testing.T) (*Handler, *pgxpool.Pool) {
	t.Helper()

	pool, err := testdb.NewIsolatedE(t)
	if err != nil {
		// DB가 없거나 스키마를 만들 수 없으면 건너뛴다 — 기존과 같은 환경 조건.
		t.Skipf("격리 스키마를 만들 수 없음 (스킵): %v", err)
	}
	testdb.SeedWorkspaceT(t, pool)

	return New(pool, logging.New(), nil), pool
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
	case method == "GET" && path == "/buckets":
		h.List(rec, req)
	case method == "POST" && path == "/buckets":
		h.Create(rec, req)
	case method == "PATCH" && strings.Contains(path, "/buckets/"):
		h.Update(rec, req)
	case method == "DELETE" && strings.Contains(path, "/buckets/") && !strings.Contains(path, "/purge"):
		h.Archive(rec, req)
	case method == "POST" && strings.Contains(path, "/restore"):
		h.Restore(rec, req)
	case method == "DELETE" && strings.Contains(path, "/purge"):
		h.Purge(rec, req)
	case method == "GET" && strings.Contains(path, "/stats"):
		h.Stats(rec, req)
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

// TestListOK는 버킷 목록이 구조화된 응답을 반환하는지 확인한다.
func TestListOK(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/buckets", "", "", "")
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

// TestCreateOK는 버킷 생성이 201 + 필드 포함인지 확인한다.
// 열거형: state='active', ingest_mode='manual' (기본값).
func TestCreateOK(t *testing.T) {
	h, pool := setup(t)

	body := `{"name":"버킷핸들러테스트A"}`
	rec := do(t, h, "POST", "/buckets", "", "", body)
	if rec.Code != http.StatusCreated {
		t.Fatalf("상태 = %d, 기대 201 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		State string `json:"state"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.State != "active" {
		t.Errorf("상태 = %s, 기대 active", resp.State)
	}

	// DB 재조회: 열거형 확인
	var state string
	err := pool.QueryRow(context.Background(),
		"SELECT state::text FROM bucket WHERE id = $1", resp.ID).Scan(&state)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if state != "active" {
		t.Errorf("DB 상태 = %s, 기대 active", state)
	}

	// 정리
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", resp.ID)
	})
}

// TestCreateEmptyName은 이름이 없으면 400인지 확인한다.
func TestCreateEmptyName(t *testing.T) {
	h, _ := setup(t)

	body := `{"name":""}`
	rec := do(t, h, "POST", "/buckets", "", "", body)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/validation-failed") {
		t.Errorf("problem type = %s, validation-failed 기대", got)
	}
}

// TestBucketKind는 버킷 종류(R-BKT-5, 지시 470)를 본다: 생략하면 knowledge,
// 준 값은 그대로 저장되고, 수정으로 바꿀 수 있으며, 허용 값이 아니면 400 이다.
func TestBucketKind(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	create := func(body string) bucketResponse {
		t.Helper()
		rec := do(t, h, "POST", "/buckets", "", "", body)
		if rec.Code != http.StatusCreated {
			t.Fatalf("상태 = %d, 기대 201 (본문: %s)", rec.Code, rec.Body.String())
		}
		var resp bucketResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("본문 파싱 실패: %v", err)
		}
		t.Cleanup(func() {
			_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", resp.ID)
		})
		return resp
	}

	// 생략하면 knowledge
	def := create(`{"name":"종류시험 기본"}`)
	if def.Kind != "knowledge" {
		t.Errorf("생략 시 kind = %q, 기대 knowledge", def.Kind)
	}

	// 준 값은 그대로 — 응답과 DB
	code := create(`{"name":"종류시험 코드","kind":"code"}`)
	if code.Kind != "code" {
		t.Errorf("kind = %q, 기대 code", code.Kind)
	}
	var dbKind string
	if err := pool.QueryRow(ctx, "SELECT kind::text FROM bucket WHERE id = $1", code.ID).Scan(&dbKind); err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if dbKind != "code" {
		t.Errorf("DB kind = %q, 기대 code", dbKind)
	}

	// 허용 값이 아니면 생성 400
	if rec := do(t, h, "POST", "/buckets", "", "", `{"name":"종류시험 잘못","kind":"etc"}`); rec.Code != http.StatusBadRequest {
		t.Errorf("잘못된 kind 생성 상태 = %d, 기대 400", rec.Code)
	}

	// 수정으로 바꾼다 — 응답과 목록
	rec := do(t, h, "PATCH", "/buckets/"+code.ID, "bucketId", code.ID, `{"kind":"personal"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("수정 상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}
	var updated bucketResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &updated); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if updated.Kind != "personal" {
		t.Errorf("수정 뒤 kind = %q, 기대 personal", updated.Kind)
	}

	// 허용 값이 아니면 수정 400 이고 값은 그대로다
	if rec := do(t, h, "PATCH", "/buckets/"+code.ID, "bucketId", code.ID, `{"name":"바뀌면 안 됨","kind":"etc"}`); rec.Code != http.StatusBadRequest {
		t.Errorf("잘못된 kind 수정 상태 = %d, 기대 400", rec.Code)
	}
	var name string
	if err := pool.QueryRow(ctx, "SELECT name, kind::text FROM bucket WHERE id = $1", code.ID).Scan(&name, &dbKind); err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if name != "종류시험 코드" || dbKind != "personal" {
		t.Errorf("400 뒤 (name, kind) = (%q, %q), 기대 (종류시험 코드, personal)", name, dbKind)
	}
}

// TestArchiveOK는 버킷 아카이브가 상태 전이인지 확인한다.
// 열거형: state='archived'.
func TestArchiveOK(t *testing.T) {
	h, pool := setup(t)

	// 테스트 버킷 생성
	var wsID string
	err := pool.QueryRow(context.Background(), "SELECT id FROM workspace LIMIT 1").Scan(&wsID)
	if err != nil {
		t.Skipf("워크스페이스 없음: %v", err)
	}
	bktID := "bkt-" + ulid.New()
	_, err = pool.Exec(context.Background(),
		"INSERT INTO bucket (id, workspace_id, name, sort_order, state) VALUES ($1, $2, '아카이브테스트', 991, 'active')",
		bktID, wsID)
	if err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})

	rec := do(t, h, "DELETE", "/buckets/"+bktID, "bucketId", bktID, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}

	// 재조회: 상태 확인
	var state string
	err = pool.QueryRow(context.Background(),
		"SELECT state::text FROM bucket WHERE id = $1", bktID).Scan(&state)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if state != "archived" {
		t.Errorf("상태 = %s, 기대 archived", state)
	}

	// 지시 93 D-79: 응답의 시각은 명세 2.6절 모양(UTC 초 단위 'Z')이어야 한다.
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if got, _ := body["archivedAt"].(string); !apitime.SpecShape.MatchString(got) {
		t.Errorf("archivedAt = %q, 기대 명세 2.6절 모양(UTC 초 단위 'Z')", got)
	}
}

// TestArchiveNotFound는 없는 버킷 아카이브가 404인지 확인한다.
func TestArchiveNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "DELETE", "/buckets/bkt-NOTFOUND00000000000000000", "bucketId", "bkt-NOTFOUND00000000000000000", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}

// TestStatsOK는 버킷 통계가 구조화된 응답을 반환하는지 확인한다.
func TestStatsOK(t *testing.T) {
	h, pool := setup(t)

	var wsID string
	err := pool.QueryRow(context.Background(), "SELECT id FROM workspace LIMIT 1").Scan(&wsID)
	if err != nil {
		t.Skipf("워크스페이스 없음: %v", err)
	}
	bktID := "bkt-" + ulid.New()
	_, err = pool.Exec(context.Background(),
		"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, '통계테스트', 992)",
		bktID, wsID)
	if err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})

	rec := do(t, h, "GET", "/buckets/"+bktID+"/stats", "bucketId", bktID, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	for _, field := range []string{"bucketId", "name", "state", "ingest", "review", "graph"} {
		if _, ok := resp[field]; !ok {
			t.Errorf("응답에 %s 필드 없음", field)
		}
	}
}

// TestStatsLastFinishedAt은 버킷 통계의 최근 인제스트 완료 시각을 확인한다 (지시 129 D-115).
// 목업 02·03 의 '최종 인제스트' 자리에 옮기는 값이다 — 서버가 이미 가진 자료(잡의 완료 시각)에서 낸다.
// 완료된 잡이 없는 버킷은 그 칸을 싣지 않는다 (선택 칸).
func TestStatsLastFinishedAt(t *testing.T) {
	h, pool := setup(t)

	var wsID string
	err := pool.QueryRow(context.Background(), "SELECT id FROM workspace LIMIT 1").Scan(&wsID)
	if err != nil {
		t.Skipf("워크스페이스 없음: %v", err)
	}
	bktID := "bkt-" + ulid.New()
	_, err = pool.Exec(context.Background(),
		"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, '최근인제스트시험', 993)",
		bktID, wsID)
	if err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})

	// 1) 완료된 잡이 없으면 그 칸을 싣지 않는다.
	rec := do(t, h, "GET", "/buckets/"+bktID+"/stats", "bucketId", bktID, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var empty map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &empty); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if ingest, ok := empty["ingest"].(map[string]any); ok {
		if v, exists := ingest["lastFinishedAt"]; exists {
			t.Errorf("완료된 잡이 없는데 최근 인제스트 시각이 있다 — 값 %v", v)
		}
	} else {
		t.Errorf("응답에 ingest 절이 없다")
	}

	// 2) 완료된 잡이 있으면 그중 가장 늦은 완료 시각을 싣는다.
	// 진행 중·대기 잡의 시각은 쓰지 않는다 — 아직 끝난 적이 없다.
	_, err = pool.Exec(context.Background(), `
		INSERT INTO ingest_job (id, bucket_id, kind, state, queued_at, started_at, finished_at)
		VALUES ($1, $2, 'repository', 'cancelled', now() - interval '3 hours', now() - interval '3 hours', now() - interval '3 hours'),
		       ($3, $2, 'repository', 'running', now() - interval '1 hour', now() - interval '1 hour', NULL),
		       ($4, $2, 'repository', 'failed', now() - interval '2 hours', now() - interval '2 hours', now() - interval '2 hours'),
		       ($5, $2, 'repository', 'cancelled', now() - interval '5 hours', now() - interval '5 hours', now() - interval '20 minutes')`,
		"job-"+ulid.New(), bktID, "job-"+ulid.New(), "job-"+ulid.New(), "job-"+ulid.New())
	if err != nil {
		t.Fatalf("테스트 잡 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM ingest_job WHERE bucket_id = $1", bktID)
	})

	rec = do(t, h, "GET", "/buckets/"+bktID+"/stats", "bucketId", bktID, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Ingest struct {
			LastFinishedAt *string `json:"lastFinishedAt"`
		} `json:"ingest"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Ingest.LastFinishedAt == nil {
		t.Fatalf("완료된 잡이 있는데 최근 인제스트 시각 칸이 없다")
	}
	got, err := time.Parse(time.RFC3339, *resp.Ingest.LastFinishedAt)
	if err != nil {
		t.Fatalf("시각 모양이 명세 2.6절이 아니다 — %q (%v)", *resp.Ingest.LastFinishedAt, err)
	}
	// 가장 늦은 완료 시각은 20분 전 잡이다 (2시간 전 잡보다 늦다).
	// 심은 시각에 2분 여유를 두고 본다 — 훨씬 오래된 값이면 다른 잡을 집었다는 뜻이다.
	want := time.Now().Add(-20 * time.Minute)
	if d := got.Sub(want); d > 2*time.Minute || d < -2*time.Minute {
		t.Errorf("최근 인제스트 시각 = %s — 심은 완료 시각(약 20분 전, %s)과 아니다",
			got.Format(time.RFC3339), want.Format(time.RFC3339))
	}
}

// TestStatsNotFound는 없는 버킷 통계가 404인지 확인한다.
func TestStatsNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/buckets/bkt-NOTFOUNDSTATS0000000000/stats", "bucketId", "bkt-NOTFOUNDSTATS0000000000", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}

// TestPurgeTokenRequired는 확인 토큰 없으면 거부되는지 확인한다.
// 지시 51 D-40: 1차 응답이 400에서 422(+미리보기)로 바뀌었다 — 새 계약에 맞춰 갱신.
// 기존 기대값(400)은 토큰 발급 경로가 없어 아무도 완전 삭제할 수 없던 구현의 잔여다.
func TestPurgeTokenRequired(t *testing.T) {
	h, pool := setup(t)

	var wsID string
	err := pool.QueryRow(context.Background(), "SELECT id FROM workspace LIMIT 1").Scan(&wsID)
	if err != nil {
		t.Skipf("워크스페이스 없음: %v", err)
	}
	bktID := "bkt-" + ulid.New()
	_, err = pool.Exec(context.Background(),
		"INSERT INTO bucket (id, workspace_id, name, sort_order, state, archived_at) VALUES ($1, $2, '토큰테스트', 993, 'archived', now())",
		bktID, wsID)
	if err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})

	body := `{"confirmToken":""}`
	rec := do(t, h, "DELETE", "/buckets/"+bktID+"/purge", "bucketId", bktID, body)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}
	problemType(t, rec)
}

// T21-1: integrationException 수정 테스트 (지시 21).
// true로 바꾸면 GET 재조회 시 true.
func TestUpdateIntegrationException(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}

	bktID := "bkt-T21NTX00000000000000000000"
	pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", bktID)
	if _, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, sort_order, state, integration_exception, archived_at) VALUES ($1, $2, 'T21 테스트', 921, 'active', false, NULL)",
		bktID, wsID); err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})

	// integrationException을 true로 수정
	body := `{"integrationException":true}`
	rec := do(t, h, "PATCH", "/buckets/"+bktID, "bucketId", bktID, body)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}

	// 응답 확인
	var resp bucketResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if !resp.IntegrationException {
		t.Error("integrationException = false, 기대 true")
	}

	// GET 재조회 확인
	rec = do(t, h, "GET", "/buckets", "", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("목록 상태 = %d, 기대 200", rec.Code)
	}
	var listResp struct {
		Items []bucketResponse `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listResp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	for _, item := range listResp.Items {
		if item.ID == bktID {
			if !item.IntegrationException {
				t.Error("재조회 integrationException = false, 기대 true")
			}
			return
		}
	}
	t.Errorf("버킷 %s이 목록에 없음", bktID)
}

// T21-2: integrationException 키 생략 시 기존 값 유지 테스트 (지시 21).
func TestUpdateIntegrationExceptionPreserved(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}

	bktID := "bkt-T21NTX20000000000000000000"
	pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", bktID)
	// 처음부터 true로 시작
	if _, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, sort_order, state, integration_exception, archived_at) VALUES ($1, $2, 'T21 테스트2', 922, 'active', true, NULL)",
		bktID, wsID); err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})

	// 이름만 수정 — integrationException 키 생략
	body := `{"name":"이름만 변경"}`
	rec := do(t, h, "PATCH", "/buckets/"+bktID, "bucketId", bktID, body)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}

	// 응답에서 integrationException이 여전히 true인지 확인
	var resp bucketResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if !resp.IntegrationException {
		t.Error("이름만 수정 후 integrationException = false, 기대 true (기존 값 유지)")
	}
}

// 지시 23 T6: 버킷 생성 → 스토어 행 존재. 스토어 생성 실패 → 버킷 행 없음.

// 가짜 StoreCreator — 호출 기록과 실패 주입.
type fakeStoreCreator struct {
	called   []string
	failNext bool
}

func (f *fakeStoreCreator) CreateStoreTx(_ context.Context, _ pgx.Tx, bucketID, storePath string) error {
	f.called = append(f.called, bucketID)
	if f.failNext {
		f.failNext = false
		return context.DeadlineExceeded
	}
	return nil
}

// T6a: 버킷 생성 시 스토어 행이 함께 생성되는지.
func TestBucketCreateMakesStore(t *testing.T) {
	h, pool := setup(t)

	creator := &fakeStoreCreator{}
	h.StoreCreator = creator
	h.StorePathFn = func(b string) string { return "stores/" + b + ".rl" }

	body := `{"name":"스토어테스트"}`
	rec := do(t, h, "POST", "/buckets", "", "", body)
	if rec.Code != http.StatusCreated {
		t.Fatalf("버킷 생성 상태 = %d, 기대 201", rec.Code)
	}

	var resp bucketResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}

	// StoreCreator가 호출되어야 함
	if len(creator.called) != 1 {
		t.Fatalf("CreateStore 호출 수 = %d, 기대 1", len(creator.called))
	}
	if creator.called[0] != resp.ID {
		t.Errorf("CreateStore 인자 = %s, 기대 버킷 ID %s", creator.called[0], resp.ID)
	}

	// 실제 DB에 스토어 행이 생기는지 확인 — storesvc는 여기 없지만,
	// 트랜잭션 커밋 후이므로 버킷 행은 존재
	var count int
	pool.QueryRow(context.Background(),
		"SELECT count(*) FROM bucket WHERE id = $1", resp.ID).Scan(&count)
	if count != 1 {
		t.Errorf("버킷 행 수 = %d, 기대 1", count)
	}

	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM bucket_store WHERE bucket_id = $1", resp.ID)
		pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", resp.ID)
	})
}

// T6b: 스토어 생성 실패 시 버킷 행이 남지 않는지 (트랜잭션 롤백).
func TestBucketCreateStoreFailureRollsBack(t *testing.T) {
	h, pool := setup(t)

	creator := &fakeStoreCreator{failNext: true} // 다음 호출 실패
	h.StoreCreator = creator
	h.StorePathFn = func(b string) string { return "stores/" + b + ".rl" }

	body := `{"name":"롤백테스트"}`
	rec := do(t, h, "POST", "/buckets", "", "", body)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("버킷 생성 상태 = %d, 기대 500 (스토어 실패로 롤백)", rec.Code)
	}

	// 버킷 행이 없어야 함 — 이름으로 조회
	var count int
	pool.QueryRow(context.Background(),
		"SELECT count(*) FROM bucket WHERE name = $1", "롤백테스트").Scan(&count)
	if count != 0 {
		t.Errorf("버킷 행 수 = %d, 기대 0 (롤백됨)", count)
	}
}
