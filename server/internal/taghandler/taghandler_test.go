// taghandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.9 기준: 태그 정의 CRUD + 일괄 부여/해제 + 재계산.
// 태그 정의는 버킷 아카이브와 무관하게 보존 (R-TAG-3).

package taghandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/go-chi/chi/v5"
	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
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

// TestDeleteNotFound는 없는 태그 삭제가 204인지 확인한다.
// 지시 90 D-76: 멱등 — 없는 태그도 204를 낸다 (명세 §2.5).
func TestDeleteNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "DELETE", "/tags/tag-NOTFOUND000000000000000", "tagId", "tag-NOTFOUND000000000000000", "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204", rec.Code)
	}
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

// TestRecalculateOK는 재계산이 실제로 수행되고 구조화된 응답을 반환하는지 확인한다 (지시 28).
func TestRecalculateOK(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "POST", "/tags/recalculate", "", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		RuleCount    int  `json:"ruleCount"`
		Recalculated bool `json:"recalculated"`
		Results      []struct {
			RuleID string `json:"ruleId"`
		} `json:"results"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if !resp.Recalculated {
		t.Error("재계산 플래그가 거짓 — 지시 28에서 실제로 수행해야 함")
	}
	if len(resp.Results) != resp.RuleCount {
		t.Errorf("results 길이 = %d, ruleCount = %d — 불일치", len(resp.Results), resp.RuleCount)
	}
}

// ── 지시 28 재계산 테스트 (임시 스토어·가짜 그래프 스토어) ──────────────────

// fakeGraphStore는 재계산 테스트용 가짜 그래프 스토어다.
type fakeGraphStore struct {
	nodes map[string][]graphstore.NodeResult // 버킷별 노드
}

func (f *fakeGraphStore) QueryNodesForTagging(ctx context.Context, bucketID string) ([]graphstore.NodeResult, error) {
	return f.nodes[bucketID], nil
}

// 재계산 테스트 헬퍼: 태그·규칙·노드를 만들고 정리한다.
func seedRecalc(t *testing.T, pool *pgxpool.Pool, bucketID, tagName, expr string, enabled bool) (tagID, ruleID string) {
	t.Helper()
	ctx := context.Background()

	// 워크스페이스 조회.
	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}
	// 활성 버킷 보장.
	_, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order) VALUES ($1, $2, '재계산 테스트', 'active', 903) "+
			"ON CONFLICT (id) DO NOTHING", bucketID, wsID)
	if err != nil {
		t.Fatalf("버킷 보장 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", bucketID)
	})

	// 태그 생성.
	tagID = "tag-" + ulid.New()
	_, err = pool.Exec(ctx,
		"INSERT INTO tag (id, name, color) VALUES ($1, $2, '#ff0000')", tagID, "재계산-"+tagName)
	if err != nil {
		t.Fatalf("태그 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM tag WHERE id = $1", tagID)
	})

	// 규칙 생성.
	ruleID = "trr-" + ulid.New()
	_, err = pool.Exec(ctx,
		"INSERT INTO tag_rule (id, name, expression, tag_id, enabled) VALUES ($1, $2, $3, $4, $5)",
		ruleID, "규칙-"+tagName, expr, tagID, enabled)
	if err != nil {
		t.Fatalf("규칙 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM tag_rule WHERE id = $1", ruleID)
	})
	return tagID, ruleID
}

// TestRecalculateMatchesNodes는 노드 4개 + 규칙 2개로 재계산 후 auto 부여가 기대 집합과 같은지 확인한다.
func TestRecalculateMatchesNodes(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()
	bucketID := "bkt-RTAGC000000000000000000001"

	tagID1, ruleID1 := seedRecalc(t, pool, bucketID, "개념", "kind=concept", true)
	_ = tagID1
	_, ruleID2 := seedRecalc(t, pool, bucketID, "업로드", "sourcePrefix=uploads/", true)

	// 노드 4개 — kind·태그·source 조합.
	fake := &fakeGraphStore{nodes: map[string][]graphstore.NodeResult{
		bucketID: {
			{GID: bucketID + ":n1:node", Type: "concept", ConfidenceTag: "EXTRACTED", Source: "docs/a.md"},
			{GID: bucketID + ":n2:node", Type: "concept", ConfidenceTag: "INFERRED", Source: "docs/b.md"},
			{GID: bucketID + ":n3:node", Type: "document", ConfidenceTag: "EXTRACTED", Source: "uploads/c.pdf"},
			{GID: bucketID + ":n4:node", Type: "document", ConfidenceTag: "AMBIGUOUS", Source: "uploads/d.pdf"},
		},
	}}
	h.SetGraphStore(fake)

	results, err := h.RecalculateAll(ctx)
	if err != nil {
		t.Fatalf("재계산 실패: %v", err)
	}
	if len(results) < 2 {
		t.Fatalf("결과 수 = %d, 기대 2 이상", len(results))
	}

	// 규칙1 (kind=concept): n1, n2 매칭 → auto 부여 2건.
	// 규칙2 (sourcePrefix=uploads/): n3, n4 매칭 → auto 부여 2건.
	// 단, 규칙에 confidenceTag 없으면 AMBIGUOUS는 D-14로 제외 — 규칙2는 n3만.
	var r1, r2 *RecalculateResult
	for i := range results {
		if results[i].RuleID == ruleID1 {
			r1 = &results[i]
		}
		if results[i].RuleID == ruleID2 {
			r2 = &results[i]
		}
	}
	if r1 == nil || r1.Added != 2 {
		t.Errorf("규칙1 추가 = %+v, 기대 2", r1)
	}
	if r2 == nil || r2.Added != 1 {
		t.Errorf("규칙2 추가 = %+v, 기대 1 (AMBIGUOUS 제외)", r2)
	}

	// DB 확인 — auto 부여 개수.
	// 지시 95 (나): 격리 스키마에서는 이 테스트가 만든 행만 있으므로 정확한 수로 단언한다.
	// 예전에는 다른 테스트의 잔여물이 섞일 수 있어 '3 이상'으로 느슨하게 썼다.
	var count int
	pool.QueryRow(ctx, "SELECT count(*) FROM tag_assignment WHERE origin = 'auto'").Scan(&count)
	if count != 3 {
		t.Errorf("auto 부여 수 = %d, 기대 3", count)
	}
}

// TestRecalculateRemovesStale는 노드를 바꿔 조건에서 벗어나게 한 뒤 재계산하면 auto 부여가 사라지는지 확인한다.
func TestRecalculateRemovesStale(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()
	bucketID := "bkt-RTAGC000000000000000000002"

	_, ruleID := seedRecalc(t, pool, bucketID, "문서", "kind=document", true)

	fake := &fakeGraphStore{nodes: map[string][]graphstore.NodeResult{
		bucketID: {
			{GID: bucketID + ":n1:node", Type: "document", ConfidenceTag: "EXTRACTED"},
		},
	}}
	h.SetGraphStore(fake)

	if _, err := h.RecalculateAll(ctx); err != nil {
		t.Fatalf("재계산1 실패: %v", err)
	}

	// 노드를 바꿔 조건에서 벗어나게 — 타입을 concept으로.
	fake.nodes[bucketID] = []graphstore.NodeResult{
		{GID: bucketID + ":n1:node", Type: "concept", ConfidenceTag: "EXTRACTED"},
	}

	results, err := h.RecalculateAll(ctx)
	if err != nil {
		t.Fatalf("재계산2 실패: %v", err)
	}
	var r *RecalculateResult
	for i := range results {
		if results[i].RuleID == ruleID {
			r = &results[i]
		}
	}
	if r == nil || r.Removed != 1 {
		t.Errorf("제거 = %+v, 기대 1", r)
	}

	// DB에 auto 부여가 남아 있지 않은지.
	var count int
	pool.QueryRow(ctx,
		"SELECT count(*) FROM tag_assignment WHERE rule_id = $1 AND origin = 'auto'", ruleID).Scan(&count)
	if count != 0 {
		t.Errorf("남은 auto 부여 = %d, 기대 0", count)
	}
}

// TestRecalculateSkipsManual은 같은 (tag,gid)에 manual이 있으면 auto를 넣지 않고 manual이 남는지 확인한다.
func TestRecalculateSkipsManual(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()
	bucketID := "bkt-RTAGC000000000000000000003"

	tagID, ruleID := seedRecalc(t, pool, bucketID, "수동충돌", "kind=concept", true)

	// manual 부여 미리 생성.
	gid := bucketID + ":n1:node"
	_, err := pool.Exec(ctx,
		"INSERT INTO tag_assignment (id, tag_id, target_gid, origin) VALUES ($1, $2, $3, 'manual')",
		"tga-"+ulid.New(), tagID, gid)
	if err != nil {
		t.Fatalf("manual 부여 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM tag_assignment WHERE target_gid = $1", gid)
	})

	fake := &fakeGraphStore{nodes: map[string][]graphstore.NodeResult{
		bucketID: {
			{GID: gid, Type: "concept", ConfidenceTag: "EXTRACTED"},
		},
	}}
	h.SetGraphStore(fake)

	results, err := h.RecalculateAll(ctx)
	if err != nil {
		t.Fatalf("재계산 실패: %v", err)
	}
	var r *RecalculateResult
	for i := range results {
		if results[i].RuleID == ruleID {
			r = &results[i]
		}
	}
	if r == nil || r.SkippedManual != 1 {
		t.Errorf("건너뛴 수 = %+v, 기대 1", r)
	}

	// manual이 남아 있고 auto가 추가되지 않았는지.
	var manual, auto int
	pool.QueryRow(ctx,
		"SELECT count(*) FROM tag_assignment WHERE target_gid = $1 AND origin = 'manual'", gid).Scan(&manual)
	pool.QueryRow(ctx,
		"SELECT count(*) FROM tag_assignment WHERE target_gid = $1 AND origin = 'auto'", gid).Scan(&auto)
	if manual != 1 {
		t.Errorf("manual 부여 = %d, 기대 1", manual)
	}
	if auto != 0 {
		t.Errorf("auto 부여 = %d, 기대 0", auto)
	}
}

// TestRecalculateDisabledRule은 규칙을 끄고 재계산하면 그 규칙의 auto 부여가 0이 되고 manual은 불변인지 확인한다.
func TestRecalculateDisabledRule(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()
	bucketID := "bkt-RTAGC000000000000000000004"

	tagID, ruleID := seedRecalc(t, pool, bucketID, "꺼짐", "kind=concept", true)

	// 수동 부여용 다른 태그 (같은 태그에 같은 gid는 UNIQUE 충돌 — 다른 태그로).
	manualTagID := "tag-" + ulid.New()
	_, err := pool.Exec(ctx,
		"INSERT INTO tag (id, name, color) VALUES ($1, $2, '#00ff00')", manualTagID, "수동테스트-"+bucketID)
	if err != nil {
		t.Fatalf("수동 태그 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM tag WHERE id = $1", manualTagID)
	})

	// auto 부여 생성 (켜진 상태에서 재계산).
	gid := bucketID + ":n1:node"
	_, err = pool.Exec(ctx,
		"INSERT INTO tag_assignment (id, tag_id, target_gid, origin, rule_id) VALUES ($1, $2, $3, 'auto', $4)",
		"tga-"+ulid.New(), tagID, gid, ruleID)
	if err != nil {
		t.Fatalf("auto 부여 생성 실패: %v", err)
	}
	// manual 부여도 생성 (불변이어야 함) — 다른 태그이므로 UNIQUE 충돌 없음.
	_, err = pool.Exec(ctx,
		"INSERT INTO tag_assignment (id, tag_id, target_gid, origin) VALUES ($1, $2, $3, 'manual')",
		"tga-"+ulid.New(), manualTagID, gid)
	if err != nil {
		t.Fatalf("manual 부여 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM tag_assignment WHERE target_gid = $1", gid)
	})

	// 규칙을 끈다.
	if _, err := pool.Exec(ctx, "UPDATE tag_rule SET enabled = false WHERE id = $1", ruleID); err != nil {
		t.Fatal(err)
	}

	fake := &fakeGraphStore{nodes: map[string][]graphstore.NodeResult{
		bucketID: {
			{GID: gid, Type: "concept", ConfidenceTag: "EXTRACTED"},
		},
	}}
	h.SetGraphStore(fake)

	if _, err := h.RecalculateAll(ctx); err != nil {
		t.Fatalf("재계산 실패: %v", err)
	}

	var auto, manual int
	pool.QueryRow(ctx,
		"SELECT count(*) FROM tag_assignment WHERE rule_id = $1 AND origin = 'auto'", ruleID).Scan(&auto)
	pool.QueryRow(ctx,
		"SELECT count(*) FROM tag_assignment WHERE target_gid = $1 AND origin = 'manual'", gid).Scan(&manual)
	if auto != 0 {
		t.Errorf("꺼진 규칙의 auto 부여 = %d, 기대 0", auto)
	}
	if manual != 1 {
		t.Errorf("manual 부여 = %d, 기대 1 (불변)", manual)
	}
}

// TestRecalculateBadExpression은 틀린 표현식 규칙 1개 + 정상 1개에서 정상 규칙은 수행되고 틀린 규칙은 error로 표시되는지 확인한다.
func TestRecalculateBadExpression(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()
	bucketID := "bkt-RTAGC000000000000000000005"

	// 정상 규칙.
	_, goodRule := seedRecalc(t, pool, bucketID, "정상", "kind=concept", true)
	// 틀린 표현식 규칙.
	_, badRule := seedRecalc(t, pool, bucketID, "오류", "모르는필드=값", true)

	fake := &fakeGraphStore{nodes: map[string][]graphstore.NodeResult{
		bucketID: {
			{GID: bucketID + ":n1:node", Type: "concept", ConfidenceTag: "EXTRACTED"},
		},
	}}
	h.SetGraphStore(fake)

	results, err := h.RecalculateAll(ctx)
	if err != nil {
		t.Fatalf("재계산 실패: %v", err)
	}
	var good, bad *RecalculateResult
	for i := range results {
		if results[i].RuleID == goodRule {
			good = &results[i]
		}
		if results[i].RuleID == badRule {
			bad = &results[i]
		}
	}
	if good == nil || good.Error != "" {
		t.Errorf("정상 규칙 결과 = %+v, 기대 오류 없음", good)
	}
	if bad == nil || bad.Error == "" {
		t.Errorf("틀린 규칙 결과 = %+v, 기대 오류 표시", bad)
	}
}

// TestRecalculateAmbiguousExcluded는 AMBIGUOUS 노드가 명시하지 않은 규칙에 안 걸리는지 확인한다.
func TestRecalculateAmbiguousExcluded(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()
	bucketID := "bkt-RTAGC000000000000000000006"

	// confidenceTag 조건 없는 규칙.
	seedRecalc(t, pool, bucketID, "전부", "kind=concept", true)

	fake := &fakeGraphStore{nodes: map[string][]graphstore.NodeResult{
		bucketID: {
			{GID: bucketID + ":n1:node", Type: "concept", ConfidenceTag: "AMBIGUOUS"},
			{GID: bucketID + ":n2:node", Type: "concept", ConfidenceTag: "EXTRACTED"},
		},
	}}
	h.SetGraphStore(fake)

	results, err := h.RecalculateAll(ctx)
	if err != nil {
		t.Fatalf("재계산 실패: %v", err)
	}
	var total int
	for _, r := range results {
		total += r.Added
	}
	// n1(AMBIGUOUS)는 제외, n2만 추가 — D-14.
	if total != 1 {
		t.Errorf("추가 합계 = %d, 기대 1 (AMBIGUOUS 제외)", total)
	}
}

// TestRecalculateIdempotent는 재계산을 두 번 연속 해도 결과가 동일한지 확인한다 (added 0, removed 0).
func TestRecalculateIdempotent(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()
	bucketID := "bkt-RTAGC000000000000000000007"

	seedRecalc(t, pool, bucketID, "멱등", "kind=concept", true)

	fake := &fakeGraphStore{nodes: map[string][]graphstore.NodeResult{
		bucketID: {
			{GID: bucketID + ":n1:node", Type: "concept", ConfidenceTag: "EXTRACTED"},
		},
	}}
	h.SetGraphStore(fake)

	if _, err := h.RecalculateAll(ctx); err != nil {
		t.Fatalf("재계산1 실패: %v", err)
	}
	results2, err := h.RecalculateAll(ctx)
	if err != nil {
		t.Fatalf("재계산2 실패: %v", err)
	}
	for _, r := range results2 {
		if r.Error != "" {
			t.Errorf("두 번째 재계산 오류: %s", r.Error)
		}
		if r.Added != 0 || r.Removed != 0 {
			t.Errorf("두 번째 재계산 추가·제거 = %d·%d, 기대 모두 0", r.Added, r.Removed)
		}
	}
}

// TestTagListOriginCounts는 태그 목록의 수동·자동 부여 건수를 확인한다 (지시 280).
// 태그 하나에 manual 2건·auto 1건 → usageCount 3·manualCount 2·autoCount 1,
// 부여가 없는 태그는 0·0·0.
func TestTagListOriginCounts(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()
	bucketID := "bkt-RTAGC000000000000000000005"

	// 격리 스키마의 워크스페이스·버킷 (다른 재계산 시험과 같은 방식).
	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}
	if _, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order) VALUES ($1, $2, '건수 테스트', 'active', 905) "+
			"ON CONFLICT (id) DO NOTHING", bucketID, wsID); err != nil {
		t.Fatalf("버킷 보장 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", bucketID)
	})

	// 부여가 있는 태그 (manual 2건 + auto 1건).
	tagID := "tag-" + ulid.New()
	if _, err := pool.Exec(ctx,
		"INSERT INTO tag (id, name, color) VALUES ($1, $2, '#123456')", tagID, "건수있는"); err != nil {
		t.Fatalf("태그 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM tag WHERE id = $1", tagID)
	})

	// auto 부여는 규칙이 있어야 한다 (CHECK) — 규칙을 만들고 쓴다.
	ruleID := "trr-" + ulid.New()
	if _, err := pool.Exec(ctx,
		"INSERT INTO tag_rule (id, name, expression, tag_id, enabled) VALUES ($1, $2, 'kind=concept', $3, true)",
		ruleID, "건수규칙", tagID); err != nil {
		t.Fatalf("규칙 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM tag_rule WHERE id = $1", ruleID)
	})

	gids := []string{bucketID + ":g1:node", bucketID + ":g2:node", bucketID + ":g3:node"}
	if _, err := pool.Exec(ctx,
		"INSERT INTO tag_assignment (id, tag_id, target_gid, origin) VALUES ($1, $2, $3, 'manual')",
		"tga-"+ulid.New(), tagID, gids[0]); err != nil {
		t.Fatalf("manual 부여1 생성 실패: %v", err)
	}
	if _, err := pool.Exec(ctx,
		"INSERT INTO tag_assignment (id, tag_id, target_gid, origin) VALUES ($1, $2, $3, 'manual')",
		"tga-"+ulid.New(), tagID, gids[1]); err != nil {
		t.Fatalf("manual 부여2 생성 실패: %v", err)
	}
	if _, err := pool.Exec(ctx,
		"INSERT INTO tag_assignment (id, tag_id, target_gid, origin, rule_id) VALUES ($1, $2, $3, 'auto', $4)",
		"tga-"+ulid.New(), tagID, gids[2], ruleID); err != nil {
		t.Fatalf("auto 부여 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM tag_assignment WHERE tag_id = $1", tagID)
	})

	// 부여가 없는 태그.
	emptyTagID := "tag-" + ulid.New()
	if _, err := pool.Exec(ctx,
		"INSERT INTO tag (id, name, color) VALUES ($1, $2, '#654321')", emptyTagID, "건수없는"); err != nil {
		t.Fatalf("빈 태그 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM tag WHERE id = $1", emptyTagID)
	})

	rec := do(t, h, "GET", "/tags", "", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Items []struct {
			ID          string `json:"id"`
			UsageCount  int    `json:"usageCount"`
			ManualCount int    `json:"manualCount"`
			AutoCount   int    `json:"autoCount"`
		} `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}

	var found, empty *struct {
		ID          string `json:"id"`
		UsageCount  int    `json:"usageCount"`
		ManualCount int    `json:"manualCount"`
		AutoCount   int    `json:"autoCount"`
	}
	for i := range resp.Items {
		if resp.Items[i].ID == tagID {
			found = &resp.Items[i]
		}
		if resp.Items[i].ID == emptyTagID {
			empty = &resp.Items[i]
		}
	}
	if found == nil {
		t.Fatalf("부여가 있는 태그가 목록에 없음 (목록 수: %d)", len(resp.Items))
	}
	if found.UsageCount != 3 || found.ManualCount != 2 || found.AutoCount != 1 {
		t.Errorf("부여 있는 태그 = usage %d / manual %d / auto %d, 기대 3 / 2 / 1",
			found.UsageCount, found.ManualCount, found.AutoCount)
	}
	if empty == nil {
		t.Fatalf("부여가 없는 태그가 목록에 없음 (목록 수: %d)", len(resp.Items))
	}
	if empty.UsageCount != 0 || empty.ManualCount != 0 || empty.AutoCount != 0 {
		t.Errorf("부여 없는 태그 = usage %d / manual %d / auto %d, 기대 모두 0",
			empty.UsageCount, empty.ManualCount, empty.AutoCount)
	}
}
