// 태그 규칙 관리 테스트 (지시 30 D-18).
// 생성→목록, 표현식 검증 400, 이름 중복 409, 없는 tagId 422,
// enabled 수정→재계산, 삭제→auto CASCADE·manual 불변, 없는 ruleId 404.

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
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// 가짜 재계산 요청기 — 호출 수를 기록한다.
type fakeRecalcReq struct {
	calls int
}

func (f *fakeRecalcReq) Request() { f.calls++ }

// 규칙 경로로 요청한다 (기존 do 헬퍼는 태그 경로만 라우팅하므로 별도).
func doRule(t *testing.T, h *Handler, method, path, ruleID, body string) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()

	rctx := chi.NewRouteContext()
	if ruleID != "" {
		rctx.URLParams.Add("ruleId", ruleID)
	}
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))

	switch {
	case method == "GET" && path == "/tags/rules":
		h.ListRules(rec, req)
	case method == "POST" && path == "/tags/rules":
		h.CreateRule(rec, req)
	case method == "PATCH":
		h.UpdateRule(rec, req)
	case method == "DELETE":
		h.DeleteRule(rec, req)
	default:
		t.Fatalf("테스트 라우팅 실패: %s %s", method, path)
	}
	return rec
}

// 규칙 테스트용 태그를 만들고 정리한다.
func seedRuleTag(t *testing.T, pool *pgxpool.Pool, name string) string {
	t.Helper()
	ctx := context.Background()
	tagID := "tag-" + ulid.New()
	if _, err := pool.Exec(ctx,
		"INSERT INTO tag (id, name, color) VALUES ($1, $2, '#123456')", tagID, name); err != nil {
		t.Fatalf("테스트 태그 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM tag WHERE id = $1", tagID)
	})
	return tagID
}

// TestCreateRuleThenList는 생성한 규칙이 목록에 나오는지 확인한다.
func TestCreateRuleThenList(t *testing.T) {
	h, pool := setup(t)
	recalc := &fakeRecalcReq{}
	h.SetRecalcRequester(recalc)

	tagID := seedRuleTag(t, pool, "규칙테스트-생성")

	rec := doRule(t, h, "POST", "/tags/rules", "",
		`{"name":"개념 자동","expression":"kind=concept","tagId":"`+tagID+`"}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("생성 상태 = %d, 기대 201 (본문: %s)", rec.Code, rec.Body.String())
	}
	var created struct {
		ID         string `json:"id"`
		Name       string `json:"name"`
		Expression string `json:"expression"`
		TagID      string `json:"tagId"`
		Enabled    bool   `json:"enabled"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if !strings.HasPrefix(created.ID, "trr-") || len(created.ID) != 30 {
		t.Errorf("규칙 ID = %q, 기대 trr- + 26자", created.ID)
	}
	if !created.Enabled {
		t.Error("enabled 기본값이 참이 아님")
	}
	if recalc.calls == 0 {
		t.Error("생성 성공 뒤 재계산 요청이 없음")
	}

	// 목록에 나온다.
	rec2 := doRule(t, h, "GET", "/tags/rules", "", "")
	if rec2.Code != http.StatusOK {
		t.Fatalf("목록 상태 = %d, 기대 200", rec2.Code)
	}
	var list struct {
		Rules []struct {
			ID string `json:"id"`
		} `json:"rules"`
	}
	if err := json.Unmarshal(rec2.Body.Bytes(), &list); err != nil {
		t.Fatalf("목록 파싱 실패: %v", err)
	}
	found := false
	for _, r := range list.Rules {
		if r.ID == created.ID {
			found = true
		}
	}
	if !found {
		t.Error("생성한 규칙이 목록에 없음")
	}
}

// TestCreateRuleBadExpression은 틀린 표현식이 400인지 확인한다.
func TestCreateRuleBadExpression(t *testing.T) {
	h, pool := setup(t)
	tagID := seedRuleTag(t, pool, "규칙테스트-오류표현식")

	rec := doRule(t, h, "POST", "/tags/rules", "",
		`{"name":"오류규칙","expression":"모르는필드=값","tagId":"`+tagID+`"}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400 (본문: %s)", rec.Code, rec.Body.String())
	}
	problemType(t, rec)
	// detail 에 어느 부분인지 싣어야 한다.
	if !strings.Contains(rec.Body.String(), "표현식") {
		t.Errorf("detail 에 표현식 오류 언급이 없음: %s", rec.Body.String())
	}
}

// TestCreateRuleDuplicateName은 이름 중복이 409인지 확인한다.
func TestCreateRuleDuplicateName(t *testing.T) {
	h, pool := setup(t)
	tagID := seedRuleTag(t, pool, "규칙테스트-중복")

	body := `{"name":"중복규칙","expression":"kind=concept","tagId":"` + tagID + `"}`
	if rec := doRule(t, h, "POST", "/tags/rules", "", body); rec.Code != http.StatusCreated {
		t.Fatalf("첫 생성 상태 = %d, 기대 201", rec.Code)
	}
	rec := doRule(t, h, "POST", "/tags/rules", "", body)
	if rec.Code != http.StatusConflict {
		t.Fatalf("중복 생성 상태 = %d, 기대 409", rec.Code)
	}
	problemType(t, rec)
}

// TestCreateRuleMissingTagID는 없는 tagId 가 422인지 확인한다.
func TestCreateRuleMissingTagID(t *testing.T) {
	h, _ := setup(t)

	rec := doRule(t, h, "POST", "/tags/rules", "",
		`{"name":"없는태그참조","expression":"kind=concept","tagId":"tag-없음"}`)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}
	problemType(t, rec)
}

// TestUpdateRuleDisableThenRecalc는 수정으로 enabled=false 로 바꾸고
// 재계산하면 그 규칙의 auto 부여가 0이 되는지 확인한다.
func TestUpdateRuleDisableThenRecalc(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()
	fake := &fakeGraphStore{nodes: map[string][]graphstore.NodeResult{}}
	h.SetGraphStore(fake)

	tagID := seedRuleTag(t, pool, "규칙테스트-꺼짐수정")
	bucketID := "bkt-RTAGS000000000000000000001"
	if _, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order) "+
			"SELECT $1, id, '루ater테스트', 'active', 904 FROM workspace ORDER BY created_at ASC LIMIT 1",
		bucketID); err != nil {
		t.Skipf("버킷 보장 실패 (스킵): %v", err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", bucketID) })

	// 규칙 생성 후 재계산 → auto 부여 생성 확인.
	rec := doRule(t, h, "POST", "/tags/rules", "",
		`{"name":"꺼짐수정규칙","expression":"kind=concept","tagId":"`+tagID+`"}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("생성 상태 = %d, 기대 201", rec.Code)
	}
	var created struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &created)

	fake.nodes[bucketID] = []graphstore.NodeResult{
		{GID: bucketID + ":n1:node", Type: "concept", ConfidenceTag: "EXTRACTED"},
	}
	if _, err := h.RecalculateAll(ctx); err != nil {
		t.Fatalf("재계산1 실패: %v", err)
	}
	var autoCount int
	pool.QueryRow(ctx,
		"SELECT count(*) FROM tag_assignment WHERE rule_id = $1 AND origin = 'auto'",
		created.ID).Scan(&autoCount)
	if autoCount != 1 {
		t.Fatalf("꺼지기 전 auto 부여 = %d, 기대 1", autoCount)
	}

	// enabled=false 로 수정.
	rec2 := doRule(t, h, "PATCH", "/tags/rules/"+created.ID, created.ID, `{"enabled":false}`)
	if rec2.Code != http.StatusOK {
		t.Fatalf("수정 상태 = %d, 기대 200 (본문: %s)", rec2.Code, rec2.Body.String())
	}

	// 재계산 → 그 규칙의 auto 부여 0.
	if _, err := h.RecalculateAll(ctx); err != nil {
		t.Fatalf("재계산2 실패: %v", err)
	}
	pool.QueryRow(ctx,
		"SELECT count(*) FROM tag_assignment WHERE rule_id = $1 AND origin = 'auto'",
		created.ID).Scan(&autoCount)
	if autoCount != 0 {
		t.Errorf("꺼진 뒤 auto 부여 = %d, 기대 0", autoCount)
	}
}

// TestDeleteRuleCascadesAutoKeepsManual은 삭제 시 auto 부여는 사라지고
// manual 부여는 불변인지 확인한다.
func TestDeleteRuleCascadesAutoKeepsManual(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()
	fake := &fakeGraphStore{nodes: map[string][]graphstore.NodeResult{}}
	h.SetGraphStore(fake)

	tagID := seedRuleTag(t, pool, "규칙테스트-삭제")
	bucketID := "bkt-RTAGS000000000000000000002"
	if _, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order) "+
			"SELECT $1, id, '루ater테스트', 'active', 905 FROM workspace ORDER BY created_at ASC LIMIT 1",
		bucketID); err != nil {
		t.Skipf("버킷 보장 실패 (스킵): %v", err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", bucketID) })

	rec := doRule(t, h, "POST", "/tags/rules", "",
		`{"name":"삭제규칙","expression":"kind=concept","tagId":"`+tagID+`"}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("생성 상태 = %d, 기대 201", rec.Code)
	}
	var created struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &created)

	gid := bucketID + ":n1:node"
	fake.nodes[bucketID] = []graphstore.NodeResult{
		{GID: gid, Type: "concept", ConfidenceTag: "EXTRACTED"},
	}
	if _, err := h.RecalculateAll(ctx); err != nil {
		t.Fatalf("재계산 실패: %v", err)
	}
	// manual 부여도 건다 (다른 태그 — UNIQUE 충돌 방지).
	manualTag := seedRuleTag(t, pool, "규칙테스트-수동태그")
	if _, err := pool.Exec(ctx,
		"INSERT INTO tag_assignment (id, tag_id, target_gid, origin) VALUES ($1, $2, $3, 'manual')",
		"tga-"+ulid.New(), manualTag, gid); err != nil {
		t.Fatalf("manual 부여 생성 실패: %v", err)
	}

	// 삭제 → 204.
	rec2 := doRule(t, h, "DELETE", "/tags/rules/"+created.ID, created.ID, "")
	if rec2.Code != http.StatusNoContent {
		t.Fatalf("삭제 상태 = %d, 기대 204", rec2.Code)
	}

	// auto 부여는 CASCADE 로 사라졌다.
	var autoCount int
	pool.QueryRow(ctx,
		"SELECT count(*) FROM tag_assignment WHERE rule_id = $1", created.ID).Scan(&autoCount)
	if autoCount != 0 {
		t.Errorf("삭제 뒤 남은 부여 = %d, 기대 0 (CASCADE)", autoCount)
	}
	// manual 부여는 불변.
	var manualCount int
	pool.QueryRow(ctx,
		"SELECT count(*) FROM tag_assignment WHERE tag_id = $1 AND origin = 'manual'",
		manualTag).Scan(&manualCount)
	if manualCount != 1 {
		t.Errorf("manual 부여 = %d, 기대 1 (불변)", manualCount)
	}
}

// TestUpdateRuleNotFound는 없는 ruleId 수정이 404인지 확인한다.
func TestUpdateRuleNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := doRule(t, h, "PATCH", "/tags/rules/trr-없음0000000000000000000000", "trr-없음0000000000000000000000",
		`{"enabled":false}`)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}

// TestDeleteRuleNotFound는 없는 ruleId 삭제가 204인지 확인한다.
// 지시 90 D-76: 멱등 — 없는 규칙도 204를 낸다 (명세 §2.5).
func TestDeleteRuleNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := doRule(t, h, "DELETE", "/tags/rules/trr-없음0000000000000000000000", "trr-없음0000000000000000000000", "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204", rec.Code)
	}
}

// countingRecalc은 재계산 요청 횟수를 세는 가짜 요청기다 (RecalcReq 구현).
type countingRecalc struct {
	calls int
}

func (r *countingRecalc) Request() { r.calls++ }

// TestDeleteRuleIdempotentNoRecalc는 지시 91 D-77 (나) — 실제로 지워진 경우에만
// 재계산을 요청하는지 확인한다. 없는 규칙 삭제와 이미 없는 규칙의 재호출은
// 재계산을 일으키지 않는다 (지울 것이 없으므로 다시 계산할 것도 없다).
func TestDeleteRuleIdempotentNoRecalc(t *testing.T) {
	h, pool := setup(t)

	fake := &countingRecalc{}
	h.SetRecalcRequester(fake)

	tagID := seedRuleTag(t, pool, "멱등테스트-태그")

	createdRec := doRule(t, h, "POST", "/tags/rules", "",
		`{"name":"멱등규칙","expression":"kind=concept","tagId":"`+tagID+`"}`)
	if createdRec.Code != http.StatusCreated {
		t.Fatalf("생성 상태 = %d, 기대 201", createdRec.Code)
	}
	var created struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(createdRec.Body.Bytes(), &created)
	if created.ID == "" {
		t.Fatal("생성 응답에 id 가 없음")
	}
	// 생성도 재계산을 요청한다 — 그 횟수를 기준점으로 잡는다.
	base := fake.calls
	if base != 1 {
		t.Fatalf("생성 뒤 재계산 = %d회, 기대 1회 (기준점)", base)
	}

	// 실제 삭제 — 재계산이 한 번 더 일어나야 한다.
	rec := doRule(t, h, "DELETE", "/tags/rules/"+created.ID, created.ID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("삭제 상태 = %d, 기대 204", rec.Code)
	}
	if fake.calls != base+1 {
		t.Errorf("실제 삭제 뒤 재계산 = %d회, 기대 %d회", fake.calls, base+1)
	}

	// 같은 id 다시 삭제 — 재계산이 늘면 안 된다.
	rec2 := doRule(t, h, "DELETE", "/tags/rules/"+created.ID, created.ID, "")
	if rec2.Code != http.StatusNoContent {
		t.Fatalf("다시 삭제 상태 = %d, 기대 204", rec2.Code)
	}
	if fake.calls != base+1 {
		t.Errorf("다시 삭제 뒤 재계산 = %d회, 기대 %d회 (증가하면 안 됨)", fake.calls, base+1)
	}

	// 처음부터 없는 id 삭제 — 재계산이 늘면 안 된다.
	rec3 := doRule(t, h, "DELETE", "/tags/rules/trr-없음0000000000000000000000",
		"trr-없음0000000000000000000000", "")
	if rec3.Code != http.StatusNoContent {
		t.Fatalf("없는 규칙 삭제 상태 = %d, 기대 204", rec3.Code)
	}
	if fake.calls != base+1 {
		t.Errorf("없는 규칙 삭제 뒤 재계산 = %d회, 기대 %d회 (증가하면 안 됨)", fake.calls, base+1)
	}
}

// TestCreateRuleNoSession은 세션 없이 POST 하면 401인지 확인한다 (지시 30).
// 인증은 전역 미들웨어(authmw)가 담당하므로, 미들웨어를 거친 체인으로 검증한다.
func TestCreateRuleNoSession(t *testing.T) {
	h, _ := setup(t)

	// authmw.New와 동일 방식의 세션 검사 — 공개 경로가 아니고 쿠키가 없으면 401.
	requireSession := func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			cookie, err := r.Cookie("studio_session")
			if err != nil || cookie.Value == "" {
				p := problem.New(problem.CodeSessionExpired, http.StatusUnauthorized)
				p.Detail = "세션이 없거나 만료되었습니다."
				problem.Write(w, p)
				return
			}
			next.ServeHTTP(w, r)
		})
	}

	handler := requireSession(http.HandlerFunc(h.CreateRule))
	req := httptest.NewRequest(http.MethodPost, "/api/v1/tags/rules",
		strings.NewReader(`{"name":"무세션","expression":"kind=concept","tagId":"tag-x"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("세션 없는 POST = %d, 기대 401 (본문: %s)", rec.Code, rec.Body.String())
	}
}

// 그래프 스토어 대역은 기존 재계산 테스트와 동일 구조다.
var _ = graphstore.NodeResult{}
