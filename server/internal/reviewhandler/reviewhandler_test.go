// reviewhandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.6 기준: 승인 200 {gid, confidenceTag, confidence},
// 거부 204, 없는 대상 404, 잘못된 입력 400 (problem+json type 코드 확인).
// 테스트가 만든 행만 정리한다 (t.Cleanup) — 개발 DB의 기존 행은 건드리지 않는다.

package reviewhandler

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
	"github.com/yaioyaio/knowledge-studio/server/internal/reviewstore"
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

	h := New(reviewstore.New(pool), logging.New(), nil, nil)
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

	// 크록포드 26자 고정 시퀀스 (금지 문자 ILOU 없음) — 테스트마다 행을 정리하므로 충돌 없음
	bktID := "bkt-REVTEST0000000000000000000"
	_, err = pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, $3, 901)",
		bktID, wsID, "리뷰핸들러테스트")
	if err != nil && !strings.Contains(err.Error(), "duplicate key") {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM review_item WHERE bucket_id = $1", bktID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})
	return bktID
}

// seedItem은 대기 검수 항목을 만들고 gid를 반환한다.
func seedItem(t *testing.T, pool *pgxpool.Pool, bucketID, gid string) {
	t.Helper()
	id := "rev-" + ulid.New() // 스키마 제약: rev- + 크록포드 26자
	_, err := pool.Exec(context.Background(),
		"INSERT INTO review_item (id, bucket_id, target_gid, target_kind, state, confidence_at_submit) "+
			"VALUES ($1, $2, $3, 'node', 'pending', 0.35)",
		id, bucketID, gid)
	if err != nil && strings.Contains(err.Error(), "duplicate key") {
		return // 이미 존재 (같은 테스트 재실행)
	}
	if err != nil {
		t.Fatalf("테스트 검수 항목 생성 실패: %v", err)
	}
}

// do는 chi URL 파라미터를 주입해 핸들러를 호출한다.
func do(t *testing.T, h *Handler, method, path, gid, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()

	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", gid)
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))

	base := strings.Split(path, "?")[0]
	switch {
	case method == "GET" && base == "/review/queue":
		h.List(rec, req)
	case method == "GET" && base == "/review/queue/stats":
		h.Stats(rec, req)
	case method == "POST" && strings.HasSuffix(base, "/approve"):
		h.Approve(rec, req)
	case method == "POST" && strings.HasSuffix(base, "/reject"):
		h.Reject(rec, req)
	case method == "POST" && strings.HasSuffix(base, "/edit"):
		h.Edit(rec, req)
	default:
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
	return p.Type
}

// TestApproveOK는 승인 성공 응답을 검증한다 (명세 §4.6: 200 + 태그·신뢰도, DB 반영).
func TestApproveOK(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	gid := "ws01:" + bktID + ":review-test-approve"
	seedItem(t, pool, bktID, gid)

	rec := do(t, h, "POST", "/review/items/"+gid+"/approve", gid, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		GID           string  `json:"gid"`
		ConfidenceTag string  `json:"confidenceTag"`
		Confidence    float64 `json:"confidence"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.GID != gid {
		t.Errorf("gid = %s, 기대 %s", resp.GID, gid)
	}
	if resp.ConfidenceTag != "EXTRACTED" {
		t.Errorf("confidenceTag = %s, 기대 EXTRACTED (명세 §4.6)", resp.ConfidenceTag)
	}
	if resp.Confidence != 1.0 {
		t.Errorf("confidence = %v, 기대 1.0 (명세 §4.6 예시)", resp.Confidence)
	}

	// DB 재조회: 상태가 열거형 review_state의 'approved'인지
	var state string
	err := pool.QueryRow(context.Background(),
		"SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&state)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if state != "approved" {
		t.Errorf("DB 상태 = %s, 기대 approved", state)
	}
}

// TestApproveNotFound는 없는 항목 승인이 404 node-not-found인지 확인한다 (스펙 §2.4 표).
func TestApproveNotFound(t *testing.T) {
	h, _ := setup(t)
	gid := "ws01:bkt-REVTEST0000000000000000000:nobody-here"

	rec := do(t, h, "POST", "/review/items/"+gid+"/approve", gid, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/node-not-found") {
		t.Errorf("problem type = %s, node-not-found 기대", got)
	}
}

// TestRejectOK는 거부 성공이 204인지 확인한다 (원본 보존 — 큐에서만 제외).
func TestRejectOK(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	gid := "ws01:" + bktID + ":review-test-reject"
	seedItem(t, pool, bktID, gid)

	rec := do(t, h, "POST", "/review/items/"+gid+"/reject", gid, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204", rec.Code)
	}

	var state string
	err := pool.QueryRow(context.Background(),
		"SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&state)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if state != "rejected" {
		t.Errorf("DB 상태 = %s, 기대 rejected", state)
	}
}

// TestRejectNotFound는 없는 항목 거부가 404인지 확인한다.
func TestRejectNotFound(t *testing.T) {
	h, _ := setup(t)
	gid := "ws01:bkt-REVTEST0000000000000000000:nobody-here"

	rec := do(t, h, "POST", "/review/items/"+gid+"/reject", gid, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}

// TestEditInvalidTag은 유효하지 않은 태그가 400 validation-failed인지 확인한다.
func TestEditInvalidTag(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	gid := "ws01:" + bktID + ":review-test-edit-badtag"
	seedItem(t, pool, bktID, gid)

	body := `{"confidenceTag":"WRONG","confidence":0.5}`
	rec := do(t, h, "POST", "/review/items/"+gid+"/edit", gid, body)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/validation-failed") {
		t.Errorf("problem type = %s, validation-failed 기대", got)
	}
}

// TestEditConfidenceOutOfRange는 신뢰도 범위 밖이 400인지 확인한다.
func TestEditConfidenceOutOfRange(t *testing.T) {
	h, _ := setup(t)
	gid := "ws01:bkt-REVTEST0000000000000000000:range-check"

	body := `{"confidenceTag":"EXTRACTED","confidence":1.5}`
	rec := do(t, h, "POST", "/review/items/"+gid+"/edit", gid, body)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("상태 = %d, 기대 400", rec.Code)
	}
	problemType(t, rec)
}

// TestEditOK는 수정 승격 성공이 200 + 편집 신뢰도 반영인지 확인한다.
// 스키마 열거형: confidence_tag = ('EXTRACTED','INFERRED','AMBIGUOUS').
func TestEditOK(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	gid := "ws01:" + bktID + ":review-test-edit-ok"
	seedItem(t, pool, bktID, gid)

	body := `{"confidenceTag":"INFERRED","confidence":0.6,"note":"테스트"}`
	rec := do(t, h, "POST", "/review/items/"+gid+"/edit", gid, body)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		ConfidenceTag string  `json:"confidenceTag"`
		Confidence    float64 `json:"confidence"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.ConfidenceTag != "INFERRED" {
		t.Errorf("confidenceTag = %s, 기대 INFERRED", resp.ConfidenceTag)
	}
	if resp.Confidence != 0.6 {
		t.Errorf("confidence = %v, 기대 0.6 (편집값 반영)", resp.Confidence)
	}

	// DB 재조회: 승인 상태 + 승격 태그 열거형 값
	var state, tag string
	err := pool.QueryRow(context.Background(),
		"SELECT state::text, promoted_tag::text FROM review_item WHERE target_gid = $1", gid).
		Scan(&state, &tag)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if state != "approved" || tag != "INFERRED" {
		t.Errorf("DB = (%s, %s), 기대 (approved, INFERRED)", state, tag)
	}
}

// TestListOK는 목록 응답 구조(items·count)를 확인한다.
func TestListOK(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	gid := "ws01:" + bktID + ":review-test-list"
	seedItem(t, pool, bktID, gid)

	rec := do(t, h, "GET", "/review/queue?bucketId="+bktID, "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Items []struct {
			TargetGID string `json:"targetGid"`
		} `json:"items"`
		Count int `json:"count"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	found := false
	for _, it := range resp.Items {
		if it.TargetGID == gid {
			found = true
		}
	}
	if !found {
		t.Errorf("생성한 항목이 목록에 없음: %s", gid)
	}
	if resp.Count != len(resp.Items) {
		t.Errorf("count = %d, items 길이 = %d — 불일치", resp.Count, len(resp.Items))
	}
}

// 가짜 NodeLookup — 지시 466: 목록 응답의 label·confidenceTag 확인용.
type fakeLookupStore struct {
	fakeGraphStore
	nodes map[string]graphstore.NodeResult
}

func (f *fakeLookupStore) Query(_ context.Context, _ string, viewName string, params map[string]any) ([]graphstore.NodeResult, error) {
	gid, _ := params["gid"].(string)
	if n, ok := f.nodes[gid]; ok && viewName == "node_detail" {
		return []graphstore.NodeResult{n}, nil
	}
	return nil, nil
}

// TestListCarriesLabelAndTag는 목록 항목에 노드 이름과 지금 신뢰도 표기가 실리는지 본다 (지시 466).
// 그래프에서 못 읽은 항목은 두 값이 null 이다.
func TestListCarriesLabelAndTag(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)
	known := "ws01:" + bktID + ":review-test-label"
	unknown := "ws01:" + bktID + ":review-test-nolabel"
	seedItem(t, pool, bktID, known)
	seedItem(t, pool, bktID, unknown)
	h.graphStores = &fakeLookupStore{nodes: map[string]graphstore.NodeResult{
		known: {GID: known, Label: "그래프 저장소", ConfidenceTag: "AMBIGUOUS"},
	}}

	rec := do(t, h, "GET", "/review/queue?bucketId="+bktID, "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Items []struct {
			TargetGID     string  `json:"targetGid"`
			Label         *string `json:"label"`
			ConfidenceTag *string `json:"confidenceTag"`
		} `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	seen := 0
	for _, it := range resp.Items {
		switch it.TargetGID {
		case known:
			seen++
			if it.Label == nil || *it.Label != "그래프 저장소" {
				t.Errorf("label = %v, 기대 그래프 저장소", it.Label)
			}
			if it.ConfidenceTag == nil || *it.ConfidenceTag != "AMBIGUOUS" {
				t.Errorf("confidenceTag = %v, 기대 AMBIGUOUS", it.ConfidenceTag)
			}
		case unknown:
			seen++
			if it.Label != nil || it.ConfidenceTag != nil {
				t.Errorf("그래프에 없는 항목인데 label·confidenceTag 가 null 이 아님")
			}
		}
	}
	if seen != 2 {
		t.Errorf("확인한 항목 = %d, 기대 2", seen)
	}
}

// TestStatsOK는 통계 응답의 임계 필드를 확인한다 (R-NTF-1).
func TestStatsOK(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/review/queue/stats", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if v, ok := resp["threshold"]; !ok || v.(float64) != 10 {
		t.Errorf("threshold = %v, 기대 10 (R-NTF-1 기본값)", resp["threshold"])
	}
}

// T2: 검수 판정 상태 조건 테스트 (지시 18-2, 지시 19)
// 승인된 항목을 거부 → 409, DB 상태는 approved 유지.
// 거부된 항목을 승인 → 409, rejected 유지.
// 대기 항목 승인은 200.
func TestReviewStateCondition(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	// 케이스 1: 승인된 항목을 거부 → 409, approved 유지
	gid1 := "ws01:" + bktID + ":review-t2-approved"
	seedItem(t, pool, bktID, gid1)
	rec := do(t, h, "POST", "/review/items/"+gid1+"/approve", gid1, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("초기 승인 상태 = %d, 기대 200", rec.Code)
	}
	rec = do(t, h, "POST", "/review/items/"+gid1+"/reject", gid1, "")
	if rec.Code != http.StatusConflict {
		t.Errorf("거부 상태 = %d, 기대 409", rec.Code)
	}
	var state1 string
	pool.QueryRow(context.Background(), "SELECT state::text FROM review_item WHERE target_gid = $1", gid1).Scan(&state1)
	if state1 != "approved" {
		t.Errorf("상태 = %s, 기대 approved", state1)
	}

	// 케이스 2: 거부된 항목을 승인 → 409, rejected 유지
	gid2 := "ws01:" + bktID + ":review-t2-rejected"
	seedItem(t, pool, bktID, gid2)
	rec = do(t, h, "POST", "/review/items/"+gid2+"/reject", gid2, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("초기 거부 상태 = %d, 기대 204", rec.Code)
	}
	rec = do(t, h, "POST", "/review/items/"+gid2+"/approve", gid2, "")
	if rec.Code != http.StatusConflict {
		t.Errorf("승인 상태 = %d, 기대 409", rec.Code)
	}
	var state2 string
	pool.QueryRow(context.Background(), "SELECT state::text FROM review_item WHERE target_gid = $1", gid2).Scan(&state2)
	if state2 != "rejected" {
		t.Errorf("상태 = %s, 기대 rejected", state2)
	}

	// 케이스 3: 대기 항목 승인은 200
	gid3 := "ws01:" + bktID + ":review-t2-pending"
	seedItem(t, pool, bktID, gid3)
	rec = do(t, h, "POST", "/review/items/"+gid3+"/approve", gid3, "")
	if rec.Code != http.StatusOK {
		t.Errorf("대기 승인 상태 = %d, 기대 200", rec.Code)
	}
}

// 지시 24 A 테스트 — 검수 수정의 노드 반영.

// 가짜 GraphStore — Promote 호출 기록.
type fakeGraphStore struct {
	promotes []promoteCall
	failNext bool
}

type promoteCall struct {
	bucketID   string
	gid        string
	tag        string
	confidence float64
}

func (f *fakeGraphStore) Promote(_ context.Context, bucketID, gid, tag string, confidence float64) error {
	f.promotes = append(f.promotes, promoteCall{bucketID: bucketID, gid: gid, tag: tag, confidence: confidence})
	if f.failNext {
		f.failNext = false
		return context.DeadlineExceeded
	}
	return nil
}

// A 테스트: 커밋한 AMBIGUOUS 노드를 edit(confidenceTag INFERRED, confidence 0.7)
// → 200, 응답 confidence 0.7, 그래프 노드의 태그 INFERRED·신뢰도 0.7, review_item approved.
func TestReviewEditPromotesGraph(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	graph := &fakeGraphStore{}
	h.graphStores = graph

	gid := "ws01:" + bktID + ":review-edit-promote"
	seedItem(t, pool, bktID, gid)

	body := `{"confidenceTag":"INFERRED","confidence":0.7,"note":"테스트 편집"}`
	rec := do(t, h, "POST", "/review/items/"+gid+"/edit", gid, body)
	if rec.Code != http.StatusOK {
		t.Fatalf("edit 상태 = %d, 기대 200", rec.Code)
	}

	var resp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if conf, ok := resp["confidence"].(float64); !ok || conf != 0.7 {
		t.Errorf("응답 confidence = %v, 기대 0.7", resp["confidence"])
	}
	if tag, ok := resp["confidenceTag"].(string); !ok || tag != "INFERRED" {
		t.Errorf("응답 confidenceTag = %v, 기대 INFERRED", resp["confidenceTag"])
	}

	// 그래프 반영 확인
	if len(graph.promotes) != 1 {
		t.Fatalf("Promote 호출 수 = %d, 기대 1", len(graph.promotes))
	}
	if graph.promotes[0].tag != "INFERRED" || graph.promotes[0].confidence != 0.7 {
		t.Errorf("Promote 인자 = tag:%s confidence:%f, 기대 tag:INFERRED confidence:0.7",
			graph.promotes[0].tag, graph.promotes[0].confidence)
	}

	// review_item 상태 확인
	var state string
	pool.QueryRow(context.Background(), "SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&state)
	if state != "approved" {
		t.Errorf("review_item 상태 = %s, 기대 approved", state)
	}
}

// 이미 판정된 항목에 edit → 409이고 DB 불변.
func TestReviewEditAlreadyDecided(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	graph := &fakeGraphStore{}
	h.graphStores = graph

	gid := "ws01:" + bktID + ":review-edit-decided"
	seedItem(t, pool, bktID, gid)

	// 먼저 승인
	rec := do(t, h, "POST", "/review/items/"+gid+"/approve", gid, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("초기 승인 상태 = %d, 기대 200", rec.Code)
	}

	// 이미 판정된 항목에 edit → 409
	body := `{"confidenceTag":"EXTRACTED","confidence":1.0}`
	rec = do(t, h, "POST", "/review/items/"+gid+"/edit", gid, body)
	if rec.Code != http.StatusConflict {
		t.Fatalf("edit 상태 = %d, 기대 409", rec.Code)
	}

	// DB 상태 확인 — approved 유지 (변경 안 됨)
	var state string
	pool.QueryRow(context.Background(), "SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&state)
	if state != "approved" {
		t.Errorf("review_item 상태 = %s, 기대 approved (불변)", state)
	}
}

// 범위 밖 confidence → 400.
func TestReviewEditInvalidConfidence(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	gid := "ws01:" + bktID + ":review-edit-invalid"
	seedItem(t, pool, bktID, gid)

	// confidence 1.5 (범위 밖)
	body := `{"confidenceTag":"EXTRACTED","confidence":1.5}`
	rec := do(t, h, "POST", "/review/items/"+gid+"/edit", gid, body)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("edit 상태 = %d, 기대 400", rec.Code)
	}
}

// 없는 gid에 edit → 404.
func TestReviewEditNotFound(t *testing.T) {
	h, _ := setup(t)

	gid := "ws01:bkt-nonexistent:review-edit-notfound"
	body := `{"confidenceTag":"EXTRACTED","confidence":1.0}`
	rec := do(t, h, "POST", "/review/items/"+gid+"/edit", gid, body)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("edit 상태 = %d, 기대 404", rec.Code)
	}
}

// 지시 25 테스트 — 그래프 반영 실패 시 롤백과 재시도.

// Approve → 502, review_item은 pending 유지, 같은 요청을 그래프 정상 상태에서
// 다시 보내면 200이다 (재시도 가능).
func TestApproveGraphFailureRollsBack(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	graph := &fakeGraphStore{failNext: true}
	h.graphStores = graph

	gid := "ws01:" + bktID + ":review-approve-rollback"
	seedItem(t, pool, bktID, gid)

	// 첫 번째 승인 — 그래프 실패 → 502
	rec := do(t, h, "POST", "/review/items/"+gid+"/approve", gid, "")
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("승인 상태 = %d, 기대 502", rec.Code)
	}

	// review_item은 pending 유지
	var state string
	pool.QueryRow(context.Background(), "SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&state)
	if state != "pending" {
		t.Errorf("review_item 상태 = %s, 기대 pending (롤백됨)", state)
	}

	// 두 번째 승인 — 그래프 정상 (failNext는 이미 false) → 200
	rec = do(t, h, "POST", "/review/items/"+gid+"/approve", gid, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("재시도 승인 상태 = %d, 기대 200", rec.Code)
	}

	// 상태 확인 — approved
	pool.QueryRow(context.Background(), "SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&state)
	if state != "approved" {
		t.Errorf("재시도 후 상태 = %s, 기대 approved", state)
	}
}

// Edit → 502, pending 유지, 재시도 성공 시 노드가 요청 값.
func TestEditGraphFailureRollsBack(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	graph := &fakeGraphStore{failNext: true}
	h.graphStores = graph

	gid := "ws01:" + bktID + ":review-edit-rollback"
	seedItem(t, pool, bktID, gid)

	body := `{"confidenceTag":"INFERRED","confidence":0.7}`
	// 첫 번째 편집 — 그래프 실패 → 502
	rec := do(t, h, "POST", "/review/items/"+gid+"/edit", gid, body)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("편집 상태 = %d, 기대 502", rec.Code)
	}

	// review_item은 pending 유지
	var state string
	pool.QueryRow(context.Background(), "SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&state)
	if state != "pending" {
		t.Errorf("review_item 상태 = %s, 기대 pending (롤백됨)", state)
	}

	// 두 번째 편집 — 그래프 정상 → 200, 요청 값 반영
	rec = do(t, h, "POST", "/review/items/"+gid+"/edit", gid, body)
	if rec.Code != http.StatusOK {
		t.Fatalf("재시도 편집 상태 = %d, 기대 200", rec.Code)
	}

	var resp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if conf, ok := resp["confidence"].(float64); !ok || conf != 0.7 {
		t.Errorf("응답 confidence = %v, 기대 0.7", resp["confidence"])
	}

	// 상태 확인 — approved
	pool.QueryRow(context.Background(), "SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&state)
	if state != "approved" {
		t.Errorf("재시도 후 상태 = %s, 기대 approved", state)
	}

	// 그래프 Promote 인자 확인 — 요청 값
	if len(graph.promotes) < 2 {
		t.Fatalf("Promote 호출 수 = %d, 기대 2 이상", len(graph.promotes))
	}
	last := graph.promotes[len(graph.promotes)-1]
	if last.tag != "INFERRED" || last.confidence != 0.7 {
		t.Errorf("마지막 Promote = tag:%s confidence:%f, 기대 tag:INFERRED confidence:0.7",
			last.tag, last.confidence)
	}
}
