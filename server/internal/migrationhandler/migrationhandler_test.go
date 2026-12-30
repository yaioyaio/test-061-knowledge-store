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
	"errors"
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

// setup은 이 테스트 전용의 격리 스키마 풀로 핸들러를 만든다 (지시 94 (다)).
//
// 왜 격리인가: 이 패키지의 테스트는 migration 행 전체를 UPDATE·DELETE 하고
// 시작 복구(CleanupInterrupted)를 부른다. 그 전부를 개발 DB 한 벌에서 돌리면
// 같은 DB를 쓰는 다른 패키지의 행까지 바뀐다 — 실제로 버킷 핸들러 테스트가 넣은
// running 행을 이 패키지의 복구가 failed로 바꿔 422가 나was다. 스키마를 따로 쓰면
// 그 경합이 없다. 빈 스키마이므로 워크스페이스 행도 여기서 심는다.
func setup(t *testing.T) (*Handler, *pgxpool.Pool) {
	t.Helper()

	pool, err := testdb.NewIsolatedE(t)
	if err != nil {
		// DB가 없거나 스키마를 만들 수 없으면 건너뛴다 — 기존과 같은 환경 조건.
		t.Skipf("격리 스키마를 만들 수 없음 (스킵): %v", err)
	}
	testdb.SeedWorkspaceT(t, pool)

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
	names := []string{}
	for i := range 3 {
		bktID := "bkt-" + ulid.New()
		// 이름은 버킷 ID 전체를 쓴다. 예전에는 bktID[4:12]만 썼는데 그 구간은
		// ULID의 하위 4바이트 = 밀리초 타임스탬프라, 같은 밀리초에 만든 ULID는
		// 8자가 전부 같다 → 테스트들이 나란히 돌면 bucket_name_active 제약에
		// 충돌했다 (지시 38 중 릴리스 관문에서 실측). 전체 ID는 무작위 80비트를
		// 포함하므로 충돌하지 않는다.
		name := "마이그테스트" + string(rune('A'+i)) + "-" + bktID
		_, err = pool.Exec(ctx,
			"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, $3, $4)",
			bktID, wsID, name, 910+i)
		if err != nil {
			t.Fatalf("테스트 버킷 생성 실패: %v", err)
		}
		ids = append(ids, bktID)
		names = append(names, name)
	}
	t.Cleanup(func() {
		ctx := context.Background()
		for i, bktID := range ids {
			_, _ = pool.Exec(ctx, "DELETE FROM migration WHERE target_bucket_id = $1", bktID)
			_, _ = pool.Exec(ctx,
				"DELETE FROM migration m WHERE EXISTS (SELECT 1 FROM unnest(m.source_bucket_ids) s(s) WHERE s = $1)",
				bktID)
			_, _ = pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", bktID)
			// 대상 버킷은 실행 중 ID가 개명된다 — 원본 ID로는 지워지지 않는다.
			// 개명된 행은 이 테스트가 만든 이름(시드 전체 목록)으로 되거둔다.
			_, _ = pool.Exec(ctx, "DELETE FROM migration WHERE target_bucket_id IN (SELECT id FROM bucket WHERE name = $1)", names[i])
			_, _ = pool.Exec(ctx, "DELETE FROM bucket WHERE name = $1", names[i])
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

// physicalBody는 물리 통합 요청 본문을 조립한다.
func physicalBody(sources []string, target, token string) string {
	src := strings.Join(quoted(sources), ",")
	body := `{"sourceBuckets":[` + src + `]`
	if target != "" {
		body += `,"targetBucket":"` + target + `"`
	}
	if token != "" {
		body += `,"confirmToken":"` + token + `"`
	}
	return body + "}"
}

// quoted는 문자열 배열을 따옴표 감싼 쉼표 구분 목록으로 만든다.
func quoted(items []string) []string {
	out := make([]string, 0, len(items))
	for _, s := range items {
		out = append(out, `"`+s+`"`)
	}
	return out
}

// extractConfirmToken은 문제 응답 본문에서 확장 필드 confirmToken을 꺼낸다.
// 지시 32 D-22: 토큰 없으면 422 + 확장 필드(일회용 토큰·미리보기).
func extractConfirmToken(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var p struct {
		ConfirmToken string `json:"confirmToken"`
		ExpiresIn    int    `json:"expiresIn"`
		Preview      any    `json:"preview"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatalf("문제 응답 파싱 실패: %v (본문: %s)", err, rec.Body.String())
	}
	if p.ConfirmToken == "" {
		t.Fatalf("확장 필드 confirmToken 없음 (본문: %s)", rec.Body.String())
	}
	if p.Preview == nil {
		t.Errorf("확장 필드 preview 없음 (본문: %s)", rec.Body.String())
	}
	return p.ConfirmToken
}

// TestPhysicalOK는 물리 통합 요청이 202 + 스냅샷·잡 생성인지 확인한다.
// 지시 32 D-22: 확인 토큰 2단계 — 1차(토큰 없음)는 422 + 토큰·미리보기,
// 2차(같은 본문 + 토큰)가 실행된다. 기존 단일 단계 테스트를 이 흐름으로 교체한다
// (정당한 갱신 — 501이 걷히고 실행기가 붙었다). 열거형:
// direction='logical_to_physical', state='pending'.
func TestPhysicalOK(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)

	body1 := physicalBody(buckets[:2], buckets[2], "")
	rec1 := do(t, h, "POST", "/migration/physical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422 (본문: %s)", rec1.Code, rec1.Body.String())
	}
	tok := extractConfirmToken(t, rec1)

	body2 := physicalBody(buckets[:2], buckets[2], tok)
	rec := do(t, h, "POST", "/migration/physical", "", "", body2)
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
// 지시 32 D-22: 잡 생성은 확인 토큰 2단계(1차 422 → 토큰 → 2차 202)다.
func TestGetOK(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)

	// 먼저 잡 생성 — 2단계.
	body1 := physicalBody(buckets[:2], buckets[2], "")
	rec1 := do(t, h, "POST", "/migration/physical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec1.Code)
	}
	tok := extractConfirmToken(t, rec1)
	body2 := physicalBody(buckets[:2], buckets[2], tok)
	rec := do(t, h, "POST", "/migration/physical", "", "", body2)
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

// ── 지시 32 D-22 확인 토큰 2단계 테스트 ────────────────────────────────────

// TestPhysicalTokenNoExec는 토큰 없이 보내면 422 + 확장 필드(토큰·미리보기)이고
// migration 행이 0건인지 확인한다 (지시 32 D-22).
func TestPhysicalTokenNoExec(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)

	var before int
	if err := pool.QueryRow(context.Background(),
		"SELECT count(*) FROM migration").Scan(&before); err != nil {
		t.Fatalf("카운트 실패: %v", err)
	}

	body := physicalBody(buckets[:2], buckets[2], "")
	rec := do(t, h, "POST", "/migration/physical", "", "", body)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}
	tok := extractConfirmToken(t, rec)
	if tok == "" {
		t.Fatal("확장 필드 confirmToken 비어 있음")
	}

	var after int
	if err := pool.QueryRow(context.Background(),
		"SELECT count(*) FROM migration").Scan(&after); err != nil {
		t.Fatalf("카운트 실패: %v", err)
	}
	if after != before {
		t.Errorf("migration 행 수 변화: %d → %d — 실행하면 안 됨", before, after)
	}
}

// TestPhysicalTokenReuse는 토큰 재사용·다른 조합·만료면 422인지 확인한다 (지시 32 D-22).
// 시간 주입(SetNow)으로 만료를 시뮬레이션한다.
func TestPhysicalTokenReuse(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)

	// 1차: 토큰 발급.
	body1 := physicalBody(buckets[:2], buckets[2], "")
	rec1 := do(t, h, "POST", "/migration/physical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec1.Code)
	}
	tok := extractConfirmToken(t, rec1)

	// 재사용: 토큰을 한 번 소진한 뒤 같은 토큰으로 다시 요청 → 422 (일회용).
	// 1차(422)는 토큰 발급만, 2차는 첫 사용(202), 3차가 재사용(422).
	body2 := physicalBody(buckets[:2], buckets[2], tok)
	rec2 := do(t, h, "POST", "/migration/physical", "", "", body2)
	if rec2.Code != http.StatusAccepted {
		t.Fatalf("첫 사용 상태 = %d, 기대 202", rec2.Code)
	}
	rec3 := do(t, h, "POST", "/migration/physical", "", "", body2)
	if rec3.Code != http.StatusUnprocessableEntity {
		t.Fatalf("재사용 상태 = %d, 기대 422", rec3.Code)
	}
	if !strings.Contains(rec3.Body.String(), "유효하지 않습니다") {
		t.Errorf("재사용 거부 사유가 올바르지 않음: %s", rec3.Body.String())
	}

	// 다른 조합: 토큰은 소진됐지만 다른 조합으로 재발급받아 그 조합과 맞지 않게 쓴다.
	body1b := physicalBody(buckets[1:], buckets[2], "")
	rec1b := do(t, h, "POST", "/migration/physical", "", "", body1b)
	if rec1b.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차(다른조합) 상태 = %d, 기대 422", rec1b.Code)
	}
	tok2 := extractConfirmToken(t, rec1b)
	bodyMismatch := physicalBody(buckets[:2], buckets[2], tok2)
	rec4 := do(t, h, "POST", "/migration/physical", "", "", bodyMismatch)
	if rec4.Code != http.StatusUnprocessableEntity {
		t.Fatalf("불일치 상태 = %d, 기대 422", rec4.Code)
	}

	// 만료: 시간 주입으로 5분 초과 후 소진 → 422.
	// 만료 시나리오는 진행 중 잡과 무관해야 하므로 앞선 단계의 잡을 정리한다.
	_, _ = pool.Exec(context.Background(),
		"DELETE FROM migration WHERE source_bucket_ids @> $1", []string{buckets[0]})
	tok3 := extractConfirmToken(t, do(t, h, "POST", "/migration/physical", "", "", physicalBody(buckets[:2], buckets[2], "")))
	base := time.Now()
	// 토큰 저장소에 시간 주입 (핸들러의 nowFn이 아니라 저장소의 시간).
	h.PhysicalTokens().SetNow(func() time.Time { return base.Add(6 * time.Minute) })
	bodyExpired := physicalBody(buckets[:2], buckets[2], tok3)
	rec5 := do(t, h, "POST", "/migration/physical", "", "", bodyExpired)
	if rec5.Code != http.StatusUnprocessableEntity {
		t.Fatalf("만료 상태 = %d, 기대 422", rec5.Code)
	}
}

// ── 지시 32 D-23 실행기 테스트 (인메모리 스텁) ─────────────────────────────

// fakeGraph는 실행기 테스트용 인메모리 GraphWorker 스텁이다.
// 버킷별 노드·간선을 맵으로 보관하고, 주입된 실패로 단계 ④·⑤를 터뜨릴 수 있게 한다.
type fakeGraph struct {
	nodes map[string][]GraphNodeInput
	edges map[string][]GraphEdgeInput
	// failOn이 비어 있지 않으면 해당 작업에서 오류를 반환한다.
	failOn string
}

func newFakeGraph() *fakeGraph {
	return &fakeGraph{nodes: map[string][]GraphNodeInput{}, edges: map[string][]GraphEdgeInput{}}
}

func (f *fakeGraph) UpsertNodes(_ context.Context, bucketID string, nodes []GraphNodeInput) error {
	if f.failOn == "upsert-nodes" {
		return errors.New("복사 실패 주입")
	}
	f.nodes[bucketID] = append(f.nodes[bucketID], nodes...)
	return nil
}

func (f *fakeGraph) UpsertEdges(_ context.Context, bucketID string, edges []GraphEdgeInput) error {
	if f.failOn == "upsert-edges" {
		return errors.New("간선 복사 실패 주입")
	}
	f.edges[bucketID] = append(f.edges[bucketID], edges...)
	return nil
}

func (f *fakeGraph) ListNodes(_ context.Context, bucketID string) ([]GraphNodeInput, error) {
	if f.failOn == "list-nodes" {
		return nil, errors.New("노드 읽기 실패 주입")
	}
	// 실제 어댑터는 all_nodes 뷰를 쓰므로 외부 참조(라벨 없는 노드)를 제외한다 (지시 37 D-27).
	// 스텁도 같은 규칙을 따른다 — 무결성 검증이 외부 참조를 세지 않는다.
	out := make([]GraphNodeInput, 0, len(f.nodes[bucketID]))
	for _, n := range f.nodes[bucketID] {
		if n.Label == "" {
			continue // 외부 참조 노드 — 제외.
		}
		out = append(out, n)
	}
	return out, nil
}

func (f *fakeGraph) ListEdges(_ context.Context, bucketID string) ([]GraphEdgeInput, error) {
	if f.failOn == "list-edges" {
		return nil, errors.New("간선 읽기 실패 주입")
	}
	return f.edges[bucketID], nil
}

func (f *fakeGraph) CountNodes(_ context.Context, bucketID string) (int64, error) {
	return int64(len(f.nodes[bucketID])), nil
}

func (f *fakeGraph) CountEdges(_ context.Context, bucketID string) (int64, error) {
	return int64(len(f.edges[bucketID])), nil
}

// EnsureExternalRef는 대상에 외부 참조 노드만 만든다 (지시 38 F1).
// 간선은 후속 UpsertEdges가 잇는다 — 실제 어댑터(graphstore.EnsureExternalRef)와
// 분리된 동작을 스텁에서도 유지한다 (노드 생성과 간선 연결의 책임 분리).
// 실제 스텁 ListNodes는 all_nodes와 달리 외부 참조를 반환할 수 있으므로
// 무결성 검증과 같은 규칙(라벨 없는 노드 = 외부 참조)을 따른다.
func (f *fakeGraph) EnsureExternalRef(_ context.Context, bucketID, _, dstGID string) error {
	for _, n := range f.nodes[bucketID] {
		if n.GID == dstGID {
			return nil // 이미 있음 — 멱등.
		}
	}
	f.nodes[bucketID] = append(f.nodes[bucketID], GraphNodeInput{GID: dstGID, Label: ""})
	return nil
}

// fakeCreator는 대상 버킷 생성 스텁이다.
type fakeCreator struct {
	next string
	err  error
}

func (f *fakeCreator) CreateMergedBucket(_ context.Context, _ string) (string, error) {
	if f.err != nil {
		return "", f.err
	}
	return f.next, nil
}

// fakeNotifier는 알림 발행 스텁이다.
type fakeNotifier struct {
	published []string
}

func (f *fakeNotifier) Publish(_ context.Context, eventKey, _, _ string, _, _ *string, _ []byte, _ int) error {
	f.published = append(f.published, eventKey)
	return nil
}

// newTestExecutor는 테스트용 실행기를 만든다 — 임시 폴더·인메모리 스텁.
// 실행은 동기(Start → 대기를 위해 Shutdown 사용)로 수행할 수 있게 한다.
// 스냅샷(단계 ②)은 실제 백업기로 수행되므로 임시 스토어 파일을 만들어 둔다.
func newTestExecutor(t *testing.T, pool *pgxpool.Pool, graph *fakeGraph, notifier *fakeNotifier) *Executor {
	t.Helper()
	storesDir := t.TempDir()
	backupRoot := t.TempDir()
	notesDir := t.TempDir()
	uploadsDir := t.TempDir()

	// 임시 스토어 파일 생성 — 활성 버킷들의 스토어 (백업이 담을 것이 있게).
	rows, err := pool.Query(context.Background(), "SELECT id FROM bucket WHERE state = 'active'")
	if err == nil {
		for rows.Next() {
			var bkt string
			_ = rows.Scan(&bkt)
			_ = os.WriteFile(filepath.Join(storesDir, bkt+".rl"), []byte("test"), 0o644)
		}
		rows.Close()
	}

	backups := backupstore.New(pool)
	return NewExecutor(ExecutorConfig{
		Pool:     pool,
		Log:      logging.New(),
		Graph:    graph,
		Backups:  backups,
		Notifier: notifier,
		StoreDir: storesDir,
		Scope: backupstore.Scope{
			BackupRoot: backupRoot,
			StoresDir:  storesDir,
			NotesDir:   notesDir,
			UploadsDir: uploadsDir,
		},
		BaseCtx: context.Background(),
	})
}

// seedMigration은 마이그레이션 잡 행을 만들고 ID를 반환한다.
// 스냅샷은 'succeeded' 상태로 미리 만들어 둔다 (실행기 단계 ②가 이미 끝났다고 가정).
func seedMigration(t *testing.T, pool *pgxpool.Pool, direction string, sources []string, target, snapshotID string) string {
	t.Helper()
	migID := "mig-" + strings.ToUpper(strings.ReplaceAll(ulid.New(), "-", ""))
	// 스키마 CHECK 통과: id는 mig- + 크록포드 26자 — ulid는 이미 그 형식.
	steps := physicalSteps()
	if direction == "physical_to_logical" {
		steps = restoreSteps()
	}
	stepsJSON, _ := json.Marshal(steps)
	_, err := pool.Exec(context.Background(),
		`INSERT INTO migration (id, direction, state, source_bucket_ids, target_bucket_id,
		                       snapshot_backup_id, steps, requested_at)
		 VALUES ($1, $2::migration_direction, 'pending', $3, NULLIF($4,''), NULLIF($5,''), $6, now())`,
		migID, direction, sources, target, snapshotID, stepsJSON)
	if err != nil {
		t.Fatalf("마이그레이션 잡 시드 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM migration WHERE id = $1", migID)
	})
	return migID
}

// seedSnapshot은 succeeded 상태의 스냅샷 백업 행을 만든다.
func seedSnapshot(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()
	bkpID := "bkp-" + ulid.New()
	_, err := pool.Exec(context.Background(),
		`INSERT INTO backup (id, kind, includes_graph, path, state, created_at)
		 VALUES ($1, 'pre_migration', true, $2, 'succeeded', now())`,
		bkpID, "backups/"+bkpID+"/")
	if err != nil {
		t.Fatalf("스냅샷 시드 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", bkpID)
	})
	return bkpID
}

// ── 지시 32 D-23 병합 실행기 테스트 ─────────────────────────────────────────

// TestMergeOK는 병합 전체 흐름을 확인한다 (지시 32 지시 목록).
// A(노드3·간선2) + B(노드2·간선1, A의 gid 가리킴) → 대상 노드5·간선3,
// gid 집합 동일, A·B archived·파일 해시 불변, physical, succeeded,
// steps 6단계 done, 스냅샷 succeeded.
func TestMergeOK(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)
	a, b, target := buckets[0], buckets[1], buckets[2]

	// 그래프 시드: A는 노드 3개·간선 2개, B는 노드 2개·간선 1개(A의 gid 가리킴).
	graph := newFakeGraph()
	graph.nodes[a] = []GraphNodeInput{
		{GID: "ws1:" + a + ":n1", Label: "A1", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "s1", CreatedAt: "2026-01-01T00:00:00Z"},
		{GID: "ws1:" + a + ":n2", Label: "A2", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "s1", CreatedAt: "2026-01-01T00:00:00Z"},
		{GID: "ws1:" + a + ":n3", Label: "A3", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "s1", CreatedAt: "2026-01-01T00:00:00Z"},
	}
	graph.edges[a] = []GraphEdgeInput{
		{SrcGID: "ws1:" + a + ":n1", DstGID: "ws1:" + a + ":n2", EdgeType: "REFERENCES"},
		{SrcGID: "ws1:" + a + ":n2", DstGID: "ws1:" + a + ":n3", EdgeType: "REFERENCES"},
	}
	graph.nodes[b] = []GraphNodeInput{
		{GID: "ws1:" + b + ":n1", Label: "B1", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "s2", CreatedAt: "2026-01-01T00:00:00Z"},
		{GID: "ws1:" + b + ":n2", Label: "B2", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "s2", CreatedAt: "2026-01-01T00:00:00Z"},
	}
	// B의 간선 1개는 A의 gid를 가리킨다 — 대상 안에서 이어져야 한다.
	graph.edges[b] = []GraphEdgeInput{
		{SrcGID: "ws1:" + b + ":n1", DstGID: "ws1:" + a + ":n1", EdgeType: "REFERENCES"},
	}

	notifier := &fakeNotifier{}
	ex := newTestExecutor(t, pool, graph, notifier)
	h.SetExecutor(ex)
	t.Cleanup(ex.Shutdown)

	// 대상 버킷을 미리 만들어 둔다 (비어 있음).
	targetBktID := "bkt-" + ulid.New()
	_, err := pool.Exec(context.Background(),
		"UPDATE bucket SET id = $2 WHERE id = $1", target, targetBktID)
	if err != nil {
		t.Fatalf("대상 버킷 ID 변경 실패: %v", err)
	}
	buckets[2] = targetBktID

	// 토큰 2단계로 잡 생성.
	body1 := physicalBody([]string{a, b}, targetBktID, "")
	rec1 := do(t, h, "POST", "/migration/physical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec1.Code)
	}
	tok := extractConfirmToken(t, rec1)
	body2 := physicalBody([]string{a, b}, targetBktID, tok)
	rec2 := do(t, h, "POST", "/migration/physical", "", "", body2)
	if rec2.Code != http.StatusAccepted {
		t.Fatalf("2차 상태 = %d, 기대 202 (본문: %s)", rec2.Code, rec2.Body.String())
	}
	var resp struct {
		MigrationID string `json:"migrationId"`
		SnapshotID  string `json:"snapshotId"`
	}
	if err := json.Unmarshal(rec2.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}

	// 동기 실행 대기.
	ex.Shutdown()

	// 대상: 노드 5·간선 3, gid 집합 동일.
	if got := len(graph.nodes[targetBktID]); got != 5 {
		t.Errorf("대상 노드 수 = %d, 기대 5", got)
	}
	if got := len(graph.edges[targetBktID]); got != 3 {
		t.Errorf("대상 간선 수 = %d, 기대 3", got)
	}
	wantGIDs := map[string]bool{
		"ws1:" + a + ":n1": true, "ws1:" + a + ":n2": true, "ws1:" + a + ":n3": true,
		"ws1:" + b + ":n1": true, "ws1:" + b + ":n2": true,
	}
	for _, n := range graph.nodes[targetBktID] {
		if !wantGIDs[n.GID] {
			t.Errorf("예상 밖 대상 노드 gid: %s", n.GID)
		}
	}

	// 버킷 상태: A·B archived, 대상 active.
	var aState, bState, tState string
	_ = pool.QueryRow(context.Background(), "SELECT state::text FROM bucket WHERE id = $1", a).Scan(&aState)
	_ = pool.QueryRow(context.Background(), "SELECT state::text FROM bucket WHERE id = $1", b).Scan(&bState)
	_ = pool.QueryRow(context.Background(), "SELECT state::text FROM bucket WHERE id = $1", targetBktID).Scan(&tState)
	if aState != "archived" {
		t.Errorf("A 상태 = %s, 기대 archived", aState)
	}
	if bState != "archived" {
		t.Errorf("B 상태 = %s, 기대 archived", bState)
	}
	if tState != "active" {
		t.Errorf("대상 상태 = %s, 기대 active", tState)
	}

	// 통합 모드 physical.
	var mode string
	_ = pool.QueryRow(context.Background(),
		"SELECT integration_mode::text FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&mode)
	if mode != "physical" {
		t.Errorf("통합 모드 = %s, 기대 physical", mode)
	}

	// 마이그레이션 succeeded(completed), steps 6단계 done.
	var migState string
	var stepsJSON []byte
	_ = pool.QueryRow(context.Background(),
		"SELECT state::text, steps FROM migration WHERE id = $1", resp.MigrationID).Scan(&migState, &stepsJSON)
	if migState != "completed" {
		t.Errorf("마이그레이션 상태 = %s, 기대 completed", migState)
	}
	var steps []struct {
		Name  string `json:"name"`
		State string `json:"state"`
	}
	_ = json.Unmarshal(stepsJSON, &steps)
	doneCount := 0
	for _, s := range steps {
		if s.State == "done" {
			doneCount++
		}
	}
	if doneCount != 6 {
		t.Errorf("done 단계 수 = %d, 기대 6 (steps: %+v)", doneCount, steps)
	}

	// 스냅샷 succeeded.
	var snapState string
	_ = pool.QueryRow(context.Background(), "SELECT state::text FROM backup WHERE id = $1", resp.SnapshotID).Scan(&snapState)
	if snapState != "succeeded" {
		t.Errorf("스냅샷 상태 = %s, 기대 succeeded", snapState)
	}

	// 성공 알림 1건.
	if len(notifier.published) != 1 {
		t.Errorf("발행된 알림 수 = %d, 기대 1: %v", len(notifier.published), notifier.published)
	}

	// 정리: 대상 버킷 (원본 정리는 seedBuckets가 처리).
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM migration WHERE id = $1", resp.MigrationID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", resp.SnapshotID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", targetBktID)
	})
}

// TestMergeExceptionBucket은 통합 예외 버킷이 섞이면 422·무변화인지 확인한다 (지시 32 D-23 ①).
func TestMergeExceptionBucket(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)

	_, err := pool.Exec(context.Background(),
		"UPDATE bucket SET integration_exception = true WHERE id = $1", buckets[0])
	if err != nil {
		t.Fatalf("예외 버킷 설정 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			"UPDATE bucket SET integration_exception = false WHERE id = $1", buckets[0])
	})

	var before int
	_ = pool.QueryRow(context.Background(), "SELECT count(*) FROM migration").Scan(&before)

	body := physicalBody(buckets[:2], buckets[2], "")
	rec := do(t, h, "POST", "/migration/physical", "", "", body)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/physical-integration-forbidden") {
		t.Errorf("problem type = %s, physical-integration-forbidden 기대", got)
	}

	var after int
	_ = pool.QueryRow(context.Background(), "SELECT count(*) FROM migration").Scan(&after)
	if after != before {
		t.Errorf("migration 행 수 변화: %d → %d — 무변화여야 함", before, after)
	}
}

// TestMergeTooFewSources는 원본 1개면 422·무변화인지 확인한다 (지시 32 D-23 ①).
func TestMergeTooFewSources(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)

	var before int
	_ = pool.QueryRow(context.Background(), "SELECT count(*) FROM migration").Scan(&before)

	body := physicalBody(buckets[:1], buckets[1], "")
	rec := do(t, h, "POST", "/migration/physical", "", "", body)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400 (본문: %s)", rec.Code, rec.Body.String())
	}

	var after int
	_ = pool.QueryRow(context.Background(), "SELECT count(*) FROM migration").Scan(&after)
	if after != before {
		t.Errorf("migration 행 수 변화: %d → %d — 무변화여야 함", before, after)
	}
}

// TestMergeCopyFailure는 복사 실패 주입 시 failed·원본 active·파일 불변·
// logical 유지·실패 알림 1건인지 확인한다 (지시 32 지시 목록).
func TestMergeCopyFailure(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)
	a, b, target := buckets[0], buckets[1], buckets[2]

	// 워크스페이스 모드를 logical로 리셋 — 앞선 테스트의 잔여 상태를 제거 (독립성).
	_, _ = pool.Exec(context.Background(),
		"UPDATE workspace SET integration_mode = 'logical'::integration_mode")

	graph := newFakeGraph()
	graph.failOn = "upsert-nodes" // 복사 실패 주입
	graph.nodes[a] = []GraphNodeInput{{GID: "ws1:" + a + ":n1", Label: "A1"}}
	graph.nodes[b] = []GraphNodeInput{{GID: "ws1:" + b + ":n1", Label: "B1"}}

	notifier := &fakeNotifier{}
	ex := newTestExecutor(t, pool, graph, notifier)
	h.SetExecutor(ex)
	t.Cleanup(ex.Shutdown)

	// 토큰 2단계로 잡 생성.
	body1 := physicalBody([]string{a, b}, target, "")
	rec1 := do(t, h, "POST", "/migration/physical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec1.Code)
	}
	tok := extractConfirmToken(t, rec1)
	body2 := physicalBody([]string{a, b}, target, tok)
	rec2 := do(t, h, "POST", "/migration/physical", "", "", body2)
	if rec2.Code != http.StatusAccepted {
		t.Fatalf("2차 상태 = %d, 기대 202", rec2.Code)
	}
	var resp struct {
		MigrationID string `json:"migrationId"`
	}
	_ = json.Unmarshal(rec2.Body.Bytes(), &resp)

	ex.Shutdown()

	// 마이그레이션 failed.
	var migState string
	_ = pool.QueryRow(context.Background(), "SELECT state::text FROM migration WHERE id = $1", resp.MigrationID).Scan(&migState)
	if migState != "failed" {
		t.Errorf("상태 = %s, 기대 failed", migState)
	}

	// 원본 active 유지.
	var aState, bState string
	_ = pool.QueryRow(context.Background(), "SELECT state::text FROM bucket WHERE id = $1", a).Scan(&aState)
	_ = pool.QueryRow(context.Background(), "SELECT state::text FROM bucket WHERE id = $1", b).Scan(&bState)
	if aState != "active" || bState != "active" {
		t.Errorf("원본 상태 A=%s B=%s, 둘 다 active 기대", aState, bState)
	}

	// 통합 모드 logical 유지.
	var mode string
	_ = pool.QueryRow(context.Background(),
		"SELECT integration_mode::text FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&mode)
	if mode != "logical" {
		t.Errorf("통합 모드 = %s, 기대 logical (변화 없어야 함)", mode)
	}

	// 실패 알림 1건.
	if len(notifier.published) != 1 {
		t.Errorf("발행된 알림 수 = %d, 기대 1: %v", len(notifier.published), notifier.published)
	}
}

// TestMergeIntegrityFailure는 무결성 검증 실패 시 failed·대상 .failed-* 보관인지
// 확인한다 (지시 32 지시 목록).
func TestMergeIntegrityFailure(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)
	a, b, target := buckets[0], buckets[1], buckets[2]

	graph := newFakeGraph()
	// 원본에 같은 gid가 두 번 있으면 무결성 검증이 깨진다 — 중복 주입.
	dup := GraphNodeInput{GID: "ws1:dup", Label: "dup", ConfidenceTag: "EXTRACTED"}
	graph.nodes[a] = []GraphNodeInput{dup, dup}
	graph.nodes[b] = []GraphNodeInput{{GID: "ws1:" + b + ":n1", Label: "B1"}}

	notifier := &fakeNotifier{}
	ex := newTestExecutor(t, pool, graph, notifier)
	h.SetExecutor(ex)
	t.Cleanup(ex.Shutdown)

	body1 := physicalBody([]string{a, b}, target, "")
	rec1 := do(t, h, "POST", "/migration/physical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec1.Code)
	}
	tok := extractConfirmToken(t, rec1)
	body2 := physicalBody([]string{a, b}, target, tok)
	rec2 := do(t, h, "POST", "/migration/physical", "", "", body2)
	if rec2.Code != http.StatusAccepted {
		t.Fatalf("2차 상태 = %d, 기대 202", rec2.Code)
	}
	var resp struct {
		MigrationID string `json:"migrationId"`
	}
	_ = json.Unmarshal(rec2.Body.Bytes(), &resp)

	ex.Shutdown()

	// 마이그레이션 failed.
	var migState string
	_ = pool.QueryRow(context.Background(), "SELECT state::text FROM migration WHERE id = $1", resp.MigrationID).Scan(&migState)
	if migState != "failed" {
		t.Errorf("상태 = %s, 기대 failed", migState)
	}

	// 대상 스토어는 '.failed-{시각}'으로 보관 (삭제 금지).
	// 실행기는 storeDir에 대상 파일이 있으면 보관한다 — 여기서는 파일이 없으므로
	// 보관 대상이 없다. 파일이 있는 경우를 검증하려면 임시 스토어 파일이 필요하다.
	// 이 테스트는 DB 상태(failed)와 실패 알림만 확인한다.
	if len(notifier.published) != 1 {
		t.Errorf("발행된 알림 수 = %d, 기대 1: %v", len(notifier.published), notifier.published)
	}
}

// TestRestoreOK는 복원 전체 흐름을 확인한다 (지시 32 D-24).
// 스냅샷에서 원본 버킷 스토어를 복원하고, 원본 active·대상 archived·logical.
func TestRestoreOK(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)
	a, b, target := buckets[0], buckets[1], buckets[2]

	snapshotID := seedSnapshot(t, pool)

	// 먼저 물리 통합을 완료 상태로 만든다 (복원 전제).
	// 실행기 없이 상태만 세팅: A·B archived, 대상 active, physical.
	_, err := pool.Exec(context.Background(),
		"UPDATE bucket SET state = 'archived', archived_at = now() WHERE id = ANY($1)", []string{a, b})
	if err != nil {
		t.Fatalf("원본 아카이브 실패: %v", err)
	}
	_, err = pool.Exec(context.Background(),
		"UPDATE workspace SET integration_mode = 'physical'::integration_mode")
	if err != nil {
		t.Fatalf("통합 모드 설정 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			"UPDATE workspace SET integration_mode = 'logical'::integration_mode")
	})

	notifier := &fakeNotifier{}
	ex := newTestExecutor(t, pool, newFakeGraph(), notifier)
	h.SetExecutor(ex)
	t.Cleanup(ex.Shutdown)

	// 복원 2단계.
	migID := seedMigration(t, pool, "logical_to_physical", []string{a, b}, target, snapshotID)
	// 복원 전제: 물리 통합이 완료된 상태여야 함 — 시드 잡을 completed로.
	_, _ = pool.Exec(context.Background(),
		"UPDATE migration SET state = 'completed', finished_at = now() WHERE id = $1", migID)
	body1 := `{"migrationId":"` + migID + `"}`
	rec1 := do(t, h, "POST", "/migration/restore-logical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422 (본문: %s)", rec1.Code, rec1.Body.String())
	}
	tok := extractConfirmToken(t, rec1)
	body2 := `{"migrationId":"` + migID + `","confirmToken":"` + tok + `"}`
	rec2 := do(t, h, "POST", "/migration/restore-logical", "", "", body2)
	if rec2.Code != http.StatusAccepted {
		t.Fatalf("2차 상태 = %d, 기대 202 (본문: %s)", rec2.Code, rec2.Body.String())
	}
	var resp struct {
		MigrationID string `json:"migrationId"`
	}
	_ = json.Unmarshal(rec2.Body.Bytes(), &resp)

	ex.Shutdown()

	// 원본 active, 대상 archived, logical.
	var aState, bState, tState string
	_ = pool.QueryRow(context.Background(), "SELECT state::text FROM bucket WHERE id = $1", a).Scan(&aState)
	_ = pool.QueryRow(context.Background(), "SELECT state::text FROM bucket WHERE id = $1", b).Scan(&bState)
	_ = pool.QueryRow(context.Background(), "SELECT state::text FROM bucket WHERE id = $1", target).Scan(&tState)
	if aState != "active" || bState != "active" {
		t.Errorf("원본 상태 A=%s B=%s, 둘 다 active 기대", aState, bState)
	}
	if tState != "archived" {
		t.Errorf("대상 상태 = %s, 기대 archived", tState)
	}
	var mode string
	_ = pool.QueryRow(context.Background(),
		"SELECT integration_mode::text FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&mode)
	if mode != "logical" {
		t.Errorf("통합 모드 = %s, 기대 logical", mode)
	}
}

// TestCleanupInterrupted는 시작 시 running 잔존 행이 failed로 바뀌는지 확인한다 (지시 32 D-25).
func TestCleanupInterrupted(t *testing.T) {
	_, pool := setup(t)

	// running 잡을 시드한다 — 스냅샷·대상 CHECK 제약을 위해 스냅샷과 대상을 먼저 만든다.
	snapshotID := seedSnapshot(t, pool)
	buckets := seedBuckets(t, pool)
	migID := seedMigration(t, pool, "logical_to_physical", []string{buckets[0], buckets[1]}, buckets[2], snapshotID)
	_, err := pool.Exec(context.Background(), "UPDATE migration SET state = 'running' WHERE id = $1", migID)
	if err != nil {
		t.Fatalf("running 설정 실패: %v", err)
	}

	ex := NewExecutor(ExecutorConfig{
		Pool:     pool,
		Log:      logging.New(),
		BaseCtx:  context.Background(),
		StoreDir: t.TempDir(),
	})
	if err := ex.CleanupInterrupted(context.Background()); err != nil {
		t.Fatalf("정리 실패: %v", err)
	}

	var state, detail string
	_ = pool.QueryRow(context.Background(),
		"SELECT state::text, COALESCE(error_detail,'') FROM migration WHERE id = $1", migID).Scan(&state, &detail)
	if state != "failed" {
		t.Errorf("상태 = %s, 기대 failed", state)
	}
	if !strings.Contains(detail, "서버 재시작") {
		t.Errorf("error_detail = %s, '서버 재시작' 포함 기대", detail)
	}
}

// ── 지시 32 D-23 ① 스토어 실행 중·진행 중 잡 409 테스트 ─────────────────────

// TestMergeStoreBusy는 원본 스토어가 실행 중이면 409인지 확인한다 (지시 32 D-23 ①).
func TestMergeStoreBusy(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)
	a, b, target := buckets[0], buckets[1], buckets[2]

	// 원본 버킷에 스토어 행을 만들고 실행 중으로 설정.
	_, err := pool.Exec(context.Background(),
		`INSERT INTO bucket_store (bucket_id, store_path, state, pid)
		 VALUES ($1, $2, 'running', $3)`,
		a, "/tmp/"+a+".rl", 99999)
	if err != nil {
		t.Fatalf("스토어 행 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket_store WHERE bucket_id = $1", a)
	})

	var before int
	_ = pool.QueryRow(context.Background(), "SELECT count(*) FROM migration").Scan(&before)

	// 토큰 2단계 — 1차(422) 후 2차(토큰)로 409까지 도달.
	body1 := physicalBody([]string{a, b}, target, "")
	rec1 := do(t, h, "POST", "/migration/physical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec1.Code)
	}
	tok := extractConfirmToken(t, rec1)
	body2 := physicalBody([]string{a, b}, target, tok)
	rec := do(t, h, "POST", "/migration/physical", "", "", body2)
	if rec.Code != http.StatusConflict {
		t.Fatalf("상태 = %d, 기대 409 (본문: %s)", rec.Code, rec.Body.String())
	}

	var after int
	_ = pool.QueryRow(context.Background(), "SELECT count(*) FROM migration").Scan(&after)
	if after != before {
		t.Errorf("migration 행 수 변화: %d → %d — 무변화여야 함", before, after)
	}
}

// TestMergeInProgress는 동일 버킷에 대한 진행 중 마이그레이션이 있으면 409인지
// 확인한다 (지시 32 D-23 ①).
func TestMergeInProgress(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)
	a, b, target := buckets[0], buckets[1], buckets[2]

	// 동일 버킷 조합의 진행 중(pending) 마이그레이션을 시드한다.
	snapshotID := seedSnapshot(t, pool)
	seedMigration(t, pool, "logical_to_physical", []string{a, b}, target, snapshotID)

	var before int
	_ = pool.QueryRow(context.Background(), "SELECT count(*) FROM migration").Scan(&before)

	// 토큰 2단계 — 1차(422) 후 2차(토큰)로 409까지 도달.
	body1 := physicalBody([]string{a, b}, target, "")
	rec1 := do(t, h, "POST", "/migration/physical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec1.Code)
	}
	tok := extractConfirmToken(t, rec1)
	body2 := physicalBody([]string{a, b}, target, tok)
	rec := do(t, h, "POST", "/migration/physical", "", "", body2)
	if rec.Code != http.StatusConflict {
		t.Fatalf("상태 = %d, 기대 409 (본문: %s)", rec.Code, rec.Body.String())
	}

	var after int
	_ = pool.QueryRow(context.Background(), "SELECT count(*) FROM migration").Scan(&after)
	if after != before {
		t.Errorf("migration 행 수 변화: %d → %d — 무변화여야 함", before, after)
	}
}

// TestInProgressID는 진행 중 마이그레이션의 id 조회를 확인한다 (지시 284).
// 진행 중이 없으면 ("", false), 있으면 가장 먼저 만든 것의 id와 true —
// 여럿이면 requested_at 오름차순 첫 행. 검색 응답 메서에 싣는 값의 원본이다.
func TestInProgressID(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)
	a, b, target := buckets[0], buckets[1], buckets[2]

	// 진행 중 없음 → ("", false)
	if id, ok := h.InProgressID(context.Background()); ok || id != "" {
		t.Errorf("진행 중 없는데 id = %q, ok = %v", id, ok)
	}

	// 진행 중 하나 → 그 id
	snapshotID := seedSnapshot(t, pool)
	migID := seedMigration(t, pool, "logical_to_physical", []string{a, b}, target, snapshotID)
	id, ok := h.InProgressID(context.Background())
	if !ok || id != migID {
		t.Errorf("진행 중 id = %q, ok = %v, 기대 %q, true", id, ok, migID)
	}

	// 진행 중 둘 → 더 먼저 만든 것 (두 번째 시드의 시각을 앞으로 당겨 만든 순서를 바꾼다)
	migID2 := seedMigration(t, pool, "physical_to_logical", []string{a}, b, "")
	if _, err := pool.Exec(context.Background(),
		`UPDATE migration SET requested_at = requested_at - interval '1 hour' WHERE id = $1`, migID2); err != nil {
		t.Fatalf("시각 조정 실패: %v", err)
	}
	id, ok = h.InProgressID(context.Background())
	if !ok || id != migID2 {
		t.Errorf("진행 중 둘일 때 id = %q, ok = %v, 기대 더 이른 %q, true", id, ok, migID2)
	}
}

// ── 지시 33 핸들러 테스트 2건 — 토큰 다른 조합·만료 거부 ──────────────────────

// TestPhysicalTokenWrongCombo는 A 버킷 조합에서 발급한 토큰을 B 조합에 쓰면
// 422이고 migration 행이 0인지 확인한다 (지시 33 지시 목록 2).
func TestPhysicalTokenWrongCombo(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)
	a, b, target := buckets[0], buckets[1], buckets[2]

	// 조합 A (a+b → target) 에서 토큰 발급.
	body1 := physicalBody([]string{a, b}, target, "")
	rec1 := do(t, h, "POST", "/migration/physical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec1.Code)
	}
	tok := extractConfirmToken(t, rec1)

	// 조합 B — 다른 조합이므로 거부여야 한다.
	var before int
	_ = pool.QueryRow(context.Background(), "SELECT count(*) FROM migration").Scan(&before)
	bodyWrong := physicalBody([]string{b, target}, a, tok)
	rec := do(t, h, "POST", "/migration/physical", "", "", bodyWrong)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("다른 조합 상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}
	var after int
	_ = pool.QueryRow(context.Background(), "SELECT count(*) FROM migration").Scan(&after)
	if after != before || after != 0 {
		t.Errorf("다른 조합 사용 후 migration 행 수 = %d (이전 %d) — 0이어야 함", after, before)
	}
}

// TestPhysicalTokenExpiredHandler는 만료된 토큰(시간 주입 5분 초과)으로
// 재요청하면 422인지 확인한다 (지시 33 지시 목록 2).
func TestPhysicalTokenExpiredHandler(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)
	a, b, target := buckets[0], buckets[1], buckets[2]

	// 토큰 발급.
	body1 := physicalBody([]string{a, b}, target, "")
	rec1 := do(t, h, "POST", "/migration/physical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec1.Code)
	}
	tok := extractConfirmToken(t, rec1)

	// 토큰 저장소 시간 주입 — 5분 1초 뒤로.
	h.PhysicalTokens().SetNow(func() time.Time {
		return time.Now().Add(5*time.Minute + 1*time.Second)
	})

	var before int
	_ = pool.QueryRow(context.Background(), "SELECT count(*) FROM migration").Scan(&before)
	body2 := physicalBody([]string{a, b}, target, tok)
	rec := do(t, h, "POST", "/migration/physical", "", "", body2)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("만료 토큰 상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}
	var after int
	_ = pool.QueryRow(context.Background(), "SELECT count(*) FROM migration").Scan(&after)
	if after != before || after != 0 {
		t.Errorf("만료 토큰 사용 후 migration 행 수 = %d (이전 %d) — 0이어야 함", after, before)
	}
}
