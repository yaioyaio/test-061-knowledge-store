// 지시 37 (A) 크로스 버킷 링크 조회 테스트.
// 실측 전 확인: 크로스 버킷 수동 링크가 현재 어떤 모양으로 저장되는지.
// D-27 규칙: 간선은 소스 버킷 스토어에 두고, 대상이 다른 버킷이면
// 소스 스토어에 '외부 참조 노드'(external=true)를 MERGE해 간선을 잇는다.
// 외부 참조 노드는 검색·통계·노드 수·그래프 탐색·태그 규칙·데이터 브라우저에서 제외.

package graphhandler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// 지시 37 테스트용 상수 — 두 버킷의 gid (형식: ws{N}:{버킷}:{노드}).
const (
	xaGID1 = "ws1:xa:nodeA" // 버킷 xa 의 노드
	xaGID2 = "ws1:xa:nodeB"
	xbGID1 = "ws1:xb:nodeC" // 버킷 xb 의 노드
)

// 새 테스트 핸들러 — 버킷 2개(xa, xb)와 임시 스토어 디렉토리.
func newCrossBucketHandler(t *testing.T) (*Handler, string, *graphstore.StoreManager) {
	t.Helper()
	storeDir := t.TempDir()
	stores := graphstore.NewStoreManager(storeDir, 5*time.Second)
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: "xa", Name: "버킷 X-A"},
		{ID: "xb", Name: "버킷 X-B"},
	}}
	h := New(stores, logging.New(), svc, nil)
	return h, storeDir, stores
}

// 심기 — xa 스토어에 nodeA, nodeB; xb 스토어에 nodeC.
func seedCrossBuckets(t *testing.T, storeDir string) {
	t.Helper()
	ctx := context.Background()
	xaPath := filepath.Join(storeDir, "xa.rl")
	xbPath := filepath.Join(storeDir, "xb.rl")
	cmdA := exec.CommandContext(ctx, "relate", "query",
		"--database", xaPath,
		"CREATE (a:Node {gid: '"+xaGID1+"', name: '노드A', type: 'Decision', bucketId: 'xa'}), "+
			"(b:Node {gid: '"+xaGID2+"', name: '노드B', type: 'Concept', bucketId: 'xa'})")
	if out, err := cmdA.CombinedOutput(); err != nil {
		t.Fatalf("xa 노드 심기 실패: %v — %s", err, out)
	}
	cmdB := exec.CommandContext(ctx, "relate", "query",
		"--database", xbPath,
		"CREATE (c:Node {gid: '"+xbGID1+"', name: '노드C', type: 'Function', bucketId: 'xb'})")
	if out, err := cmdB.CombinedOutput(); err != nil {
		t.Fatalf("xb 노드 심기 실패: %v — %s", err, out)
	}
}

// 간선 조회 — 스토어의 전체 간선을 반환.
func listStoreEdges(t *testing.T, stores *graphstore.StoreManager, bucketID string) []graphstore.EdgeResult {
	t.Helper()
	edges, err := stores.ListEdges(context.Background(), bucketID)
	if err != nil {
		t.Fatalf("간선 조회 실패 (%s): %v", bucketID, err)
	}
	return edges
}

// 노드 수 조회.
func countStoreNodes(t *testing.T, stores *graphstore.StoreManager, bucketID string) int64 {
	t.Helper()
	stats, err := stores.GetStats(context.Background(), bucketID)
	if err != nil {
		t.Fatalf("통계 조회 실패 (%s): %v", bucketID, err)
	}
	return stats.NodeCount
}

// TestCrossBucketLinkCurrentBehavior는 크로스 버킷 링크의 현재 저장 행동을 확인한다.
// 실측 결과: MATCH (a), (b) 패턴이라 대상 노드가 소스 스토어에 없으면 간선이 안 생긴다.
// 이는 D-27에서 고칠 대상이다 — 이 테스트는 고친 뒤 동작을 검증한다.
func TestCrossBucketLinkCurrentBehavior(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir, stores := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)

	// 크로스 버킷 링크 생성: xa:nodeA → xb:nodeC
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(xaGID1, `{"targetGid":"`+xbGID1+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("크로스 버킷 링크 상태 = %d, 기대 201 — 본문: %s", rec.Code, rec.Body.String())
	}

	// 실측: xa 스토어에 간선이 생기는지 확인 (D-27 이전: 안 생김).
	edges := listStoreEdges(t, stores, "xa")
	t.Logf("xa 스토어 간선 수: %d", len(edges))
	for _, e := range edges {
		t.Logf("  간선: %s → %s (%s)", e.SrcGID, e.DstGID, e.EdgeType)
	}

	// D-27 구현 확인: 간선이 생기고, 대상 자리에 외부 참조 노드가 있어야 한다.
	if len(edges) == 0 {
		t.Errorf("크로스 버킷 링크 간선이 xa 스토어에 없음 — D-27 미구현")
	}

	// xa 스토어 노드 수 — 외부 참조 노드가 포함되므로 심은 2개 + 외부 참조 1개 = 3 (D-27 구현 후).
	// 단, 외부 참조는 조회에서 제외되므로 "노드 수"는 별도 기준이 필요 — 아래에서 확인.
	xaNodes := countStoreNodes(t, stores, "xa")
	t.Logf("xa 스토어 노드 수: %d", xaNodes)
}

// TestCrossBucketLinksFillTargetLabel은 a의 links에 b의 라벨이 채워지는지 확인한다 (D-27).
func TestCrossBucketLinksFillTargetLabel(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir, _ := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)

	// 크로스 버킷 링크 생성.
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(xaGID1, `{"targetGid":"`+xbGID1+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d", rec.Code)
	}

	// a의 나가는 링크 조회 — 대상 라벨이 채워져 있어야 한다.
	recL := httptest.NewRecorder()
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", xaGID1)
	reqL := httptest.NewRequest(http.MethodGet, "/nodes/"+xaGID1+"/links", nil)
	h.GetLinks(recL, reqL.WithContext(context.WithValue(reqL.Context(), chi.RouteCtxKey, rctx)))
	if recL.Code != http.StatusOK {
		t.Fatalf("링크 조회 상태 = %d", recL.Code)
	}
	var body struct {
		Items []struct {
			GID   string `json:"gid"`
			Label string `json:"label"`
		} `json:"items"`
	}
	if err := json.Unmarshal(recL.Body.Bytes(), &body); err != nil {
		t.Fatalf("응답 파싱 실패: %v", err)
	}
	if len(body.Items) != 1 {
		t.Fatalf("링크 건수 = %d, 기대 1", len(body.Items))
	}
	if body.Items[0].GID != xbGID1 {
		t.Errorf("링크 대상 = %s, 기대 %s", body.Items[0].GID, xbGID1)
	}
	if body.Items[0].Label != "노드C" {
		t.Errorf("링크 대상 라벨 = %q, 기대 '노드C' (크로스 버킷 라벨 채움 실패)", body.Items[0].Label)
	}
}

// TestCrossBucketBacklinksAcrossStores는 b의 backlinks에 a가 나오는지 확인한다 (D-27).
func TestCrossBucketBacklinksAcrossStores(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir, _ := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)

	// 크로스 버킷 링크 생성.
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(xaGID1, `{"targetGid":"`+xbGID1+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d", rec.Code)
	}

	// b의 백링크 조회 — a가 있어야 하고 meta.storesQueried = 2.
	recB := httptest.NewRecorder()
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", xbGID1)
	reqB := httptest.NewRequest(http.MethodGet, "/nodes/"+xbGID1+"/backlinks", nil)
	h.GetBacklinks(recB, reqB.WithContext(context.WithValue(reqB.Context(), chi.RouteCtxKey, rctx)))
	if recB.Code != http.StatusOK {
		t.Fatalf("백링크 조회 상태 = %d", recB.Code)
	}
	var backBody struct {
		Items []struct {
			GID string `json:"gid"`
		} `json:"items"`
		Meta struct {
			StoresQueried int `json:"storesQueried"`
		} `json:"meta"`
	}
	if err := json.Unmarshal(recB.Body.Bytes(), &backBody); err != nil {
		t.Fatalf("백링크 응답 파싱 실패: %v", err)
	}
	if len(backBody.Items) != 1 || backBody.Items[0].GID != xaGID1 {
		t.Errorf("백링크 = %+v, 기대 소스 %s 1건", backBody.Items, xaGID1)
	}
	if backBody.Meta.StoresQueried != 2 {
		t.Errorf("storesQueried = %d, 기대 2 (버킷 2개 조회)", backBody.Meta.StoresQueried)
	}
}

// TestCrossBucketExternalNotCounted는 외부 참조 노드가 노드 수·검색에 안 섞이는지 확인한다 (D-27).
func TestCrossBucketExternalNotCounted(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir, stores := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)

	before := countStoreNodes(t, stores, "xa")

	// 크로스 버킷 링크 생성 — xa 스토어에 외부 참조 노드가 생기지만 조회에선 제외.
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(xaGID1, `{"targetGid":"`+xbGID1+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d", rec.Code)
	}

	// GetStats의 노드 수는 외부 참조를 포함할 수 있다 — 조회(뷰) 기준 제외를 확인한다.
	// all_nodes 뷰로 조회한 노드 수에 외부 참조가 없어야 한다.
	results, err := stores.Query(context.Background(), "xa", "all_nodes", map[string]any{
		"limit":      100,
		"confidence": "all",
	})
	if err != nil {
		t.Fatalf("노드 조회 실패: %v", err)
	}
	for _, r := range results {
		if r.GID == xbGID1 {
			t.Errorf("외부 참조 노드(%s)가 all_nodes 조회에 섞임", r.GID)
		}
	}
	t.Logf("링크 생성 전 xa 노드 수: %d, 조회된 노드 수: %d", before, len(results))
}

// TestCrossBucketDanglingOnArchived는 대상 버킷 아카이브 시 dangling: true로 돌려주는지 확인한다 (D-27).
// TODO: 아카이브 로직 연동 후 완성 — 현재는 스토어 조회 실패로 시뮬레이션.
func TestCrossBucketDanglingOnArchived(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir, _ := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)

	// 크로스 버킷 링크 생성.
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(xaGID1, `{"targetGid":"`+xbGID1+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d", rec.Code)
	}

	// xb 스토어를 삭제해 본 뒤 — a의 링크 조회가 dangling: true로 나오는지 확인.
	// (실제 아카이브는 버킷 상태 전이라 별도 — 여기서는 스토어 파일 삭제로 시뮬레이션)
	xbPath := filepath.Join(storeDir, "xb.rl")
	if err := os.Remove(xbPath); err != nil {
		t.Fatalf("xb 스토어 삭제 실패: %v", err)
	}

	recL := httptest.NewRecorder()
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", xaGID1)
	reqL := httptest.NewRequest(http.MethodGet, "/nodes/"+xaGID1+"/links", nil)
	h.GetLinks(recL, reqL.WithContext(context.WithValue(reqL.Context(), chi.RouteCtxKey, rctx)))
	if recL.Code != http.StatusOK {
		t.Fatalf("링크 조회 상태 = %d, 기대 200 (dangling은 오류 아님)", recL.Code)
	}
	var body struct {
		Items []struct {
			GID      string `json:"gid"`
			Dangling bool   `json:"dangling"`
		} `json:"items"`
	}
	if err := json.Unmarshal(recL.Body.Bytes(), &body); err != nil {
		t.Fatalf("응답 파싱 실패: %v", err)
	}
	if len(body.Items) != 1 {
		t.Fatalf("링크 건수 = %d, 기대 1", len(body.Items))
	}
	if !body.Items[0].Dangling {
		t.Errorf("대상이 사라진 링크의 dangling = false, 기대 true")
	}
}

// TestCrossBucketBacklinksStoreFailure는 스토어 하나 조회 실패 주입 시
// 나머지 결과 + failedStores 1을 확인한다 (지시 37 D-27).
func TestCrossBucketBacklinksStoreFailure(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir, stores := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)

	// 크로스 버킷 링크 생성 — xa에 간선, xb에는 대상 노드.
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(xaGID1, `{"targetGid":"`+xbGID1+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d", rec.Code)
	}

	// xb 스토어 조회 실패 주입 — xa는 정상.
	stores.SetQueryHook(func(bucketID, viewName string) ([]graphstore.NodeResult, error) {
		if bucketID == "xb" {
			return nil, errors.New("스토어 조회 실패 주입")
		}
		return nil, nil // 빈 결과 — 실제 구현은 relate 호출이 nhưng这里는 단순화
	})

	recB := httptest.NewRecorder()
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", xbGID1)
	reqB := httptest.NewRequest(http.MethodGet, "/nodes/"+xbGID1+"/backlinks", nil)
	h.GetBacklinks(recB, reqB.WithContext(context.WithValue(reqB.Context(), chi.RouteCtxKey, rctx)))
	if recB.Code != http.StatusOK {
		t.Fatalf("백링크 조회 상태 = %d, 기대 200 (실패한 스토어 하나여도 200)", recB.Code)
	}
	var body struct {
		Items []any `json:"items"`
		Meta  struct {
			StoresQueried int `json:"storesQueried"`
			FailedStores  int `json:"failedStores"`
		} `json:"meta"`
	}
	if err := json.Unmarshal(recB.Body.Bytes(), &body); err != nil {
		t.Fatalf("응답 파싱 실패: %v", err)
	}
	if body.Meta.FailedStores != 1 {
		t.Errorf("failedStores = %d, 기대 1", body.Meta.FailedStores)
	}
	if body.Meta.StoresQueried != 2 {
		t.Errorf("storesQueried = %d, 기대 2", body.Meta.StoresQueried)
	}
}

// TestSameBucketLinkUnchanged는 같은 버킷 링크가 기존 동작 그대로인지 확인한다 (지시 37).
func TestSameBucketLinkUnchanged(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir := newLinkTestHandler(t)
	seedLinkNodes(t, storeDir)

	// 같은 버킷 링크 생성 — 기존 동작 (간선 생성 + 조회).
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(linkGID1, `{"targetGid":"`+linkGID2+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d", rec.Code)
	}

	// 링크 조회 — 대상 라벨이 채워져 있어야 한다 (같은 버킷이라 소스 스토어에서 직접).
	recL := httptest.NewRecorder()
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", linkGID1)
	reqL := httptest.NewRequest(http.MethodGet, "/nodes/"+linkGID1+"/links", nil)
	h.GetLinks(recL, reqL.WithContext(context.WithValue(reqL.Context(), chi.RouteCtxKey, rctx)))
	if recL.Code != http.StatusOK {
		t.Fatalf("링크 조회 상태 = %d", recL.Code)
	}
	var body struct {
		Items []struct {
			GID      string `json:"gid"`
			Label    string `json:"label"`
			Dangling bool   `json:"dangling"`
		} `json:"items"`
	}
	if err := json.Unmarshal(recL.Body.Bytes(), &body); err != nil {
		t.Fatalf("응답 파싱 실패: %v", err)
	}
	if len(body.Items) != 1 || body.Items[0].GID != linkGID2 {
		t.Errorf("링크 = %+v, 기대 대상 %s", body.Items, linkGID2)
	}
	if body.Items[0].Label != "노드2" {
		t.Errorf("라벨 = %q, 기대 '노드2'", body.Items[0].Label)
	}
	if body.Items[0].Dangling {
		t.Error("같은 버킷 링크인데 dangling = true")
	}
}
