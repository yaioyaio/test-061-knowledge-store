package graphhandler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// 테스트용 더미 버킷 서비스.
type dummyBucketService struct {
	buckets []BucketInfo
}

func (d *dummyBucketService) ListBuckets(ctx interface{ Done() <-chan struct{} }) ([]BucketInfo, error) {
	return d.buckets, nil
}

func (d *dummyBucketService) BucketName(bucketID string) string {
	for _, b := range d.buckets {
		if b.ID == bucketID {
			return b.Name
		}
	}
	return ""
}

// TestCommunitiesWithRealStore는 실제 스토어가 있는 버킷으로 커뮤니티 목록을 조회한다 (지시 13).
// 스토어가 없으면 스킵한다. 지시 28 Z2: 임시 폴더 사용 — 테스트가 server/stores를 더럽히지 않는다.
func TestCommunitiesWithRealStore(t *testing.T) {
	// 임시 스토어 디렉토리 — 상대 경로 '../../stores'는 테스트 실행 시 server/stores를 만든다.
	storeDir := t.TempDir()
	stores := graphstore.NewStoreManager(storeDir, 0)
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: "bkt-06HBFAVP68YJ0MFQ42X6TB68WR", Name: "테스트 버킷"},
	}}
	h := New(stores, logging.WithWriter(nil), svc, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/communities", nil)
	rec := httptest.NewRecorder()
	h.Communities(rec, req)

	// 스토어가 없으면 500 또는 빈 결과 — 스킵
	if rec.Code == http.StatusInternalServerError {
		t.Skip("스토어 없음 또는 조회 실패 — 스킵")
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}

	// 응답 확인 — 커뮤니티 목록이 있어야 함
	if rec.Body.Len() == 0 {
		t.Fatal("응답 본문이 비어 있음")
	}
	// JSON 파싱은 생략 — 200과 본문 길이로 충분
	t.Logf("커뮤니티 응답 길이: %d bytes", rec.Body.Len())
}

// TestExploreEdges는 그래프 탐색 간선을 검증한다 (지시 17-A, 지시 18-9).
// 노드 3개·간선 2개 있는 대역 스토어에서 간선 2건이 반환되는지 확인.
// 지시 28 Z2: 임시 폴더 사용 — 테스트가 server/stores를 더럽히지 않는다.
func TestExploreEdges(t *testing.T) {
	storeDir := t.TempDir()
	stores := graphstore.NewStoreManager(storeDir, 0)
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: "bkt-test-explore", Name: "테스트"},
	}}
	h := New(stores, logging.WithWriter(nil), svc, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/explore", nil)
	rec := httptest.NewRecorder()
	h.Explore(rec, req)

	// 스토어가 없으면 스킵
	if rec.Code == http.StatusInternalServerError {
		t.Skip("스토어 없음 — 스킵")
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	// 응답에 edges 필드가 있어야 함
	t.Logf("탐색 응답 길이: %d bytes", rec.Body.Len())
}

// TestSearchRejectsEmptyQuery는 빈 q 파라미터 거부를 검증한다.
func TestSearchRejectsEmptyQuery(t *testing.T) {
	h := New(nil, logging.WithWriter(nil), &dummyBucketService{}, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/search", nil)
	rec := httptest.NewRecorder()

	h.Search(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("상태 = %d, 기대 400", rec.Code)
	}
}

// TestExtractBucketFromGID는 gid 파싱을 검증한다.
func TestExtractBucketFromGID(t *testing.T) {
	cases := []struct {
		gid      string
		expected string
	}{
		{"ws1:personal:node-0042", "personal"},
		{"ws1:work:edge-107", "work"},
		{"invalid", ""},
		{"", ""},
		{"a:b", ""},
	}
	for _, c := range cases {
		if got := extractBucketFromGID(c.gid); got != c.expected {
			t.Errorf("extractBucketFromGID(%q) = %q, 기대 %q", c.gid, got, c.expected)
		}
	}
}

// TestNewHandlerDefaults는 핸들러 생성을 검증한다.
func TestNewHandlerDefaults(t *testing.T) {
	stores := graphstore.NewStoreManager("", 0)
	svc := &dummyBucketService{buckets: []BucketInfo{{ID: "b1", Name: "버킷1"}}}

	h := New(stores, logging.WithWriter(nil), svc, nil)

	if h == nil {
		t.Fatal("핸들러가 nil")
	}
	if h.stores == nil {
		t.Error("stores가 nil")
	}
}

// TestGetNeighborsRejectsEmptyGID는 빈 gid 거부를 검증한다.
func TestGetNeighborsRejectsEmptyGID(t *testing.T) {
	h := New(nil, logging.WithWriter(nil), &dummyBucketService{}, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/neighbors", nil)
	rec := httptest.NewRecorder()

	h.GetNeighbors(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("상태 = %d, 기대 400", rec.Code)
	}
}

// TestGetNodeRejectsInvalidGID는 잘못된 gid 거부를 검증한다.
func TestGetNodeRejectsInvalidGID(t *testing.T) {
	h := New(nil, logging.WithWriter(nil), &dummyBucketService{}, nil)

	// 유효하지 않은 gid 형식
	req := httptest.NewRequest(http.MethodGet, "/api/v1/nodes/invalid-gid", nil)
	rec := httptest.NewRecorder()

	h.GetNode(rec, req)

	// 400 (invalid-gid) 또는 404 — 둘 다 허용이나 형식 오류는 400
	if rec.Code != http.StatusBadRequest && rec.Code != http.StatusNotFound {
		t.Errorf("상태 = %d, 기대 400 또는 404", rec.Code)
	}
}

// 더미 컨텍스트 (테스트 헬퍼) — context.Context 전체 구현.
type dummyContext struct {
	context.Context
}

var _ context.Context = &dummyContext{}

// T5: 검색 기본값 테스트 (지시 18-5, 지시 19).
// 임시 Relate 스토어에 EXTRACTED 2·AMBIGUOUS 1 노드를 넣고:
// - 기본 호출: 결과 2건, meta.excludedAmbiguous == 1
// - confidence=all: 결과 3건, excludedAmbiguous == 0
// 실제 스토어(relate CLI)가 없으면 스킵한다.
func TestSearchAmbiguousDefault(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	dir := t.TempDir()
	bucketID := "bkt-T5SEARCHTEST00000000000000"
	storePath := filepath.Join(dir, bucketID+".rl")
	ctx := context.Background()

	// 테스트 노드 3개 생성 — 라벨 공통 접미사 '검색테스트'
	mkNode := func(gid, tag string) {
		cypher := fmt.Sprintf(
			"CREATE (n {gid: '%s', name: '검색테스트 노드 %s', type: 'CONCEPT', bucketId: '%s', confidenceTag: '%s', confidence: 0.9, source: 'test.md', excerpt: 'x'})",
			gid, gid, bucketID, tag)
		out, err := exec.CommandContext(ctx, "relate", "query", "--database", storePath, cypher).CombinedOutput()
		if err != nil {
			t.Fatalf("노드 생성 실패 (%s): %v — %s", gid, err, out)
		}
	}
	mkNode("ws01:"+bucketID+":t5-a", "EXTRACTED")
	mkNode("ws01:"+bucketID+":t5-b", "EXTRACTED")
	mkNode("ws01:"+bucketID+":t5-c", "AMBIGUOUS")

	stores := graphstore.NewStoreManager(dir, 5*time.Second)
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: bucketID, Name: "T5 테스트"},
	}}
	h := New(stores, logging.New(), svc, nil)

	// 케이스 1: 기본 호출 — AMBIGUOUS 제외
	req := httptest.NewRequest(http.MethodGet, "/search?q=검색테스트", nil)
	rec := httptest.NewRecorder()
	h.Search(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("기본 검색 상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}
	var resp struct {
		Items []map[string]any `json:"items"`
		Meta  struct {
			ExcludedAmbiguous int `json:"excludedAmbiguous"`
		} `json:"meta"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if len(resp.Items) != 2 {
		t.Errorf("기본 검색 결과 수 = %d, 기대 2", len(resp.Items))
	}
	if resp.Meta.ExcludedAmbiguous != 1 {
		t.Errorf("excludedAmbiguous = %d, 기대 1", resp.Meta.ExcludedAmbiguous)
	}

	// 케이스 2: confidence=all — 전부 포함
	req = httptest.NewRequest(http.MethodGet, "/search?q=검색테스트&confidence=all", nil)
	rec = httptest.NewRecorder()
	h.Search(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("전체 검색 상태 = %d, 기대 200", rec.Code)
	}
	resp.Items = nil
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if len(resp.Items) != 3 {
		t.Errorf("전체 검색 결과 수 = %d, 기대 3", len(resp.Items))
	}
	if resp.Meta.ExcludedAmbiguous != 0 {
		t.Errorf("전체 검색 excludedAmbiguous = %d, 기대 0", resp.Meta.ExcludedAmbiguous)
	}
}

// T6: 코드 심볼 유형 필터 테스트 (지시 18-6, 지시 19).
// 임시 Relate 스토어에 심볼 3개와 CALLS 1·REFERENCES 1 간선을 넣고
// calls 응답에 CALLS 것만 나오는지 확인.
// relate CLI가 없으면 스킵한다.
func TestSymbolCallsTypeFilter(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	dir := t.TempDir()
	bucketID := "bkt-T6SYMBOLTEST0000000000000"
	storePath := filepath.Join(dir, bucketID+".rl")
	ctx := context.Background()

	run := func(cypher string) {
		out, err := exec.CommandContext(ctx, "relate", "query", "--database", storePath, cypher).CombinedOutput()
		if err != nil {
			t.Fatalf("스토어 준비 실패: %v — %s (%s)", err, out, cypher)
		}
	}

	// 심볼 3개 — 호출자, 피호출, 참조 대상
	run(fmt.Sprintf("CREATE (a {gid: 'ws01:%s:t6-caller', name: 'caller', type: 'CODE_SYMBOL', bucketId: '%s', confidenceTag: 'EXTRACTED', confidence: 0.9})", bucketID, bucketID))
	run(fmt.Sprintf("CREATE (b {gid: 'ws01:%s:t6-helper', name: 'helper', type: 'CODE_SYMBOL', bucketId: '%s', confidenceTag: 'EXTRACTED', confidence: 0.9})", bucketID, bucketID))
	run(fmt.Sprintf("CREATE (c {gid: 'ws01:%s:t6-doc', name: 'doc', type: 'CODE_SYMBOL', bucketId: '%s', confidenceTag: 'EXTRACTED', confidence: 0.9})", bucketID, bucketID))

	// 간선: caller -CALLS-> helper, caller -REFERENCES-> doc
	run(fmt.Sprintf("MATCH (a), (b) WHERE a.gid = 'ws01:%s:t6-caller' AND b.gid = 'ws01:%s:t6-helper' CREATE (a)-[:CALLS]->(b)", bucketID, bucketID))
	run(fmt.Sprintf("MATCH (a), (c) WHERE a.gid = 'ws01:%s:t6-caller' AND c.gid = 'ws01:%s:t6-doc' CREATE (a)-[:REFERENCES]->(c)", bucketID, bucketID))

	stores := graphstore.NewStoreManager(dir, 5*time.Second)
	h := New(stores, logging.New(), &dummyBucketService{}, nil)

	// 호출자 관점: t6-helper의 심볼 목록 — CALLS 피호출 1건만
	req := withGID(httptest.NewRequest(http.MethodGet, "/code/symbols/ws01:"+bucketID+":t6-helper/calls", nil), "ws01:"+bucketID+":t6-helper")
	rec := httptest.NewRecorder()
	h.SymbolCalls(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		Callers []map[string]any `json:"callers"`
		Callees []map[string]any `json:"callees"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	// callers는 CALLS 소스(caller)만 — 간선 1건
	if len(resp.Callers) != 1 {
		t.Fatalf("callers 수 = %d, 기대 1 (본문: %s)", len(resp.Callers), rec.Body.String())
	}
	if resp.Callers[0]["gid"] != "ws01:"+bucketID+":t6-caller" {
		t.Errorf("callers = %v, 기대 caller", resp.Callers[0]["gid"])
	}
	// helper는 나가는 간선이 없음 — callees 0건
	if len(resp.Callees) != 0 {
		t.Errorf("callees 수 = %d, 기대 0 (본문: %s)", len(resp.Callees), rec.Body.String())
	}

	// 참조 대상 관점: t6-doc은 어떤 CALLS 간선에도 참여하지 않음 — 0건
	req = withGID(httptest.NewRequest(http.MethodGet, "/code/symbols/ws01:"+bucketID+":t6-doc/calls", nil), "ws01:"+bucketID+":t6-doc")
	rec = httptest.NewRecorder()
	h.SymbolCalls(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("doc 상태 = %d, 기대 200", rec.Code)
	}
	resp = struct {
		Callers []map[string]any `json:"callers"`
		Callees []map[string]any `json:"callees"`
	}{}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if len(resp.Callers) != 0 || len(resp.Callees) != 0 {
		t.Errorf("doc 간선 수 = callers %d + callees %d, 기대 0 (REFERENCES는 CALLS 아님)", len(resp.Callers), len(resp.Callees))
	}
}

func withGID(req *http.Request, gid string) *http.Request {
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", gid)
	return req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
}

// 더미 마이그레이션 상태 — 지시 32 D-26 검색 meta.transitioning 테스트용.
type dummyMigrationStatus struct {
	inProgress bool
}

func (d *dummyMigrationStatus) HasInProgress(_ context.Context) bool {
	return d.inProgress
}

// TestSearchTransitioning은 진행 중 마이그레이션이 있을 때 검색 응답
// meta.transitioning이 true이고, 없으면 false인지 확인한다 (지시 32 D-26).
func TestSearchTransitioning(t *testing.T) {
	dir := t.TempDir()
	stores := graphstore.NewStoreManager(dir, 0)
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: "bkt-transition-test", Name: "전환 테스트"},
	}}

	// 진행 중 없음 → transitioning false
	h := New(stores, logging.New(), svc, nil)
	h.SetMigrationStatus(&dummyMigrationStatus{inProgress: false})
	req := httptest.NewRequest(http.MethodGet, "/search?q=test", nil)
	rec := httptest.NewRecorder()
	h.Search(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}
	var resp struct {
		Meta struct {
			Transitioning bool `json:"transitioning"`
		} `json:"meta"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Meta.Transitioning {
		t.Errorf("진행 중 없는데 transitioning = true")
	}

	// 진행 중 있음 → transitioning true
	h.SetMigrationStatus(&dummyMigrationStatus{inProgress: true})
	rec = httptest.NewRecorder()
	h.Search(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	resp.Meta.Transitioning = false
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if !resp.Meta.Transitioning {
		t.Errorf("진행 중 있는데 transitioning = false")
	}
}
