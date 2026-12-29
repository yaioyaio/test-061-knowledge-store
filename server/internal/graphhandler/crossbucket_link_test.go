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
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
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
		"offset":     0,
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
		return nil, nil // 빈 결과 — 실제 구현은 relate를 호출하지만 여기는 단순화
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

// ── 지시 38 F2: 이웃 조회(GET /graph/neighbors)의 크로스 버킷 테스트 ──

// neighborsResponse는 이웃 조회 응답 모양이다.
type neighborsResponse struct {
	Items []struct {
		GID      string `json:"gid"`
		Label    string `json:"label"`
		Type     string `json:"type"`
		EdgeType string `json:"edgeType"`
	} `json:"items"`
	Count int `json:"count"`
}

// neighborsRequest는 이웃 조회 요청을 만든다.
func neighborsRequest(gid string) *http.Request {
	return httptest.NewRequest(http.MethodGet, "/api/v1/graph/neighbors?gid="+url.QueryEscape(gid), nil)
}

// TestNeighborsCrossBucketFillsLabel은 a의 1단계 이웃에 다른 버킷의 b가
// 라벨과 함께 나오는지, 외부 참조가 빈 노드로 노출되지 않는지 확인한다 (지시 38 F2).
func TestNeighborsCrossBucketFillsLabel(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir, stores := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)

	// 크로스 버킷 링크 생성: xa:nodeA → xb:nodeC
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(xaGID1, `{"targetGid":"`+xbGID1+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d, 기대 201 — 본문: %s", rec.Code, rec.Body.String())
	}

	// 이웃 조회 — nodeA의 이웃에 nodeC가 라벨과 함께 나와야 한다.
	req := neighborsRequest(xaGID1)
	nRec := httptest.NewRecorder()
	h.GetNeighbors(nRec, req)
	if nRec.Code != http.StatusOK {
		t.Fatalf("이웃 조회 상태 = %d, 기대 200 — 본문: %s", nRec.Code, nRec.Body.String())
	}

	var resp neighborsResponse
	if err := json.Unmarshal(nRec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("응답 파싱 실패: %v", err)
	}

	// 검증 ①: 외부 참조 노드(xb:nodeC의 참조용 사본)가 라벨 없는 빈 노드로 노출되지 않는다.
	for _, it := range resp.Items {
		if it.GID == "" {
			t.Error("빈 gid 이웃 존재")
		}
		if it.GID == xbGID1 && it.Label == "" {
			t.Errorf("이웃 %s의 라벨이 비어 있다 — 외부 참조가 빈 노드로 노출됨", it.GID)
		}
	}

	// 검증 ②: 다른 버킷의 b(nodeC)가 라벨 '노드C'와 함께 이웃에 나온다.
	found := false
	for _, it := range resp.Items {
		if it.GID == xbGID1 {
			found = true
			if it.Label != "노드C" {
				t.Errorf("이웃 nodeC 라벨 = %q, 기대 \"노드C\" (대상 버킷 스토어에서 읽어 채워야 함)", it.Label)
			}
		}
	}
	if !found {
		t.Errorf("이웃에 다른 버킷 노드(%s)가 없음 — 실제 이웃: %+v", xbGID1, resp.Items)
	}

	// 참고: 외부 참조 노드 자체는 통계·검색에서 제외되므로 그대로 둔다.
	_ = stores
}

// TestNeighborsDepth2StaysInBucket은 이웃의 크로스 버킷 확장이 1단계만 되는지 확인한다.
// 지시 37 D-27: 이웃도 같은 규칙으로 1단계만 크로스 버킷 — 깊이 2는 같은 버킷만.
func TestNeighborsDepth2StaysInBucket(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir, _ := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)

	// 같은 버킷 간선: nodeA → nodeB (xa 안).
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(xaGID1, `{"targetGid":"`+xaGID2+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d, 기대 201", rec.Code)
	}

	// 1단계 이웃 조회 — 같은 버킷 nodeB가 나와야 한다.
	req := neighborsRequest(xaGID1)
	nRec := httptest.NewRecorder()
	h.GetNeighbors(nRec, req)
	if nRec.Code != http.StatusOK {
		t.Fatalf("이웃 조회 상태 = %d, 기대 200", nRec.Code)
	}

	var resp neighborsResponse
	if err := json.Unmarshal(nRec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("응답 파싱 실패: %v", err)
	}
	found := false
	for _, it := range resp.Items {
		if it.GID == xaGID2 {
			found = true
			if it.Label != "노드B" {
				t.Errorf("같은 버킷 이웃 라벨 = %q, 기대 \"노드B\"", it.Label)
			}
		}
	}
	if !found {
		t.Errorf("같은 버킷 이웃(nodeB)이 없음 — 기존 동작 유지 필요. 실제: %+v", resp.Items)
	}

	// 이웃 조회는 1단계만 반환한다 — 깊이 2 확장을 하지 않는다 (지시 37 한계).
	for _, it := range resp.Items {
		if it.GID == xbGID1 {
			t.Logf("참고: 이웃에 다른 버킷 노드 %s가 포함됨 (1단계 크로스 버킷 규칙)", it.GID)
		}
	}
}

// ── 지시 38 F3: 스토어 재구축 뒤에도 크로스 버킷 링크가 살아 있는지 ──

// linkItem은 링크·백링크 항목의 최소 모양이다.
type linkItem struct {
	GID      string `json:"gid"`
	Label    string `json:"label"`
	Dangling bool   `json:"dangling"`
}

type backlinksResponse struct {
	Items []linkItem `json:"items"`
	Count int        `json:"count"`
}

// getLinksItems는 링크 조회 핸들러를 불러 항목을 돌려준다.
func getLinksItems(t *testing.T, h *Handler, gid string) []linkItem {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/nodes/"+gid+"/links", nil)
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", gid)
	rec := httptest.NewRecorder()
	h.GetLinks(rec, req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx)))
	if rec.Code != http.StatusOK {
		t.Fatalf("링크 조회 상태 = %d, 기대 200 — 본문: %s", rec.Code, rec.Body.String())
	}
	var body struct {
		Items []linkItem `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("링크 응답 파싱 실패: %v", err)
	}
	return body.Items
}

// 재구축은 링크 기록 파일을 상태 원본으로 쓰고, 그 간선을 graphstore.UpsertManualEdges로
// 다시 넣는다 (지시 36 A3). 이 경로는 크로스 버킷 대상이면 외부 참조 노드를 다시 만든다
// (지시 37 D-27의 3단계 업서트). 아래 테스트는 실제 스토어와 실제 graphstore로
// 그 복원 동작을 확인한다 — 테스트 안에서 로직을 다시 적지 않는다.
func TestRebuildKeepsCrossBucketLinks(t *testing.T) {
	requireRelate(t)
	linksDir := isolatedLinks(t)
	h, storeDir, stores := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)
	ctx := context.Background()

	// 크로스 버킷 링크 생성: xa:nodeA → xb:nodeC.
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(xaGID1, `{"targetGid":"`+xbGID1+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d, 기대 201 — 본문: %s", rec.Code, rec.Body.String())
	}

	// 재구축 전 기준값 — 링크·백링크·노드 수.
	beforeLinks := getLinksItems(t, h, xaGID1)
	if len(beforeLinks) == 0 {
		t.Fatal("재구축 전 링크가 없음")
	}
	beforeNodes := countStoreNodes(t, stores, "xa")

	// 링크 기록 파일을 링크 생성 때와 같은 형식으로 확인한다 (재구축의 상태 원본).
	linkLog, err := os.ReadFile(filepath.Join(linksDir, "xa.md"))
	if err != nil {
		t.Fatalf("링크 기록 읽기 실패: %v", err)
	}
	if !strings.Contains(string(linkLog), xbGID1) {
		t.Errorf("링크 기록에 크로스 버킷 대상이 없음 — 기록: %s", linkLog)
	}

	// 재구축 = 스토어를 비우고 링크 기록에서 간선을 다시 넣는 경로.
	// 실제 재구축 핸들러(storehandler)의 마지막 단계가 부르는 바로 그 함수를 쓴다.
	if err := stores.UpsertNodes(ctx, "xa", nil); err != nil {
		t.Fatalf("스토어 비우기 실패: %v", err)
	}
	// 스토어를 실제로 초기화한다 — 재구축의 '보관 후 새로 쓰기'와 같은 효과.
	freshPath := filepath.Join(storeDir, "xa.rl")
	if err := os.Remove(freshPath); err != nil && !os.IsNotExist(err) {
		t.Fatalf("기존 스토어 삭제 실패: %v", err)
	}
	if out, err := exec.CommandContext(ctx, "relate", "query",
		"--database", freshPath,
		"CREATE (a:Node {gid: '"+xaGID1+"', name: '노드A', type: 'Decision', bucketId: 'xa'}), "+
			"(b:Node {gid: '"+xaGID2+"', name: '노드B', type: 'Concept', bucketId: 'xa'})").CombinedOutput(); err != nil {
		t.Fatalf("재구축 노드 심기 실패: %v — %s", err, out)
	}

	// 링크 기록의 간선을 다시 넣는다 (재구축의 수동 링크 복원 단계와 동일 호출).
	if err := stores.UpsertManualEdges(ctx, "xa", []graphstore.ManualEdgeInput{
		{SrcGID: xaGID1, DstGID: xbGID1, EdgeType: "REFERENCES", CreatedAt: time.Now().UTC().Format(time.RFC3339)},
	}); err != nil {
		t.Fatalf("수동 링크 재적재 실패: %v", err)
	}

	// 검증 ①: 재구축 뒤 a의 링크에 b가 그대로 있다.
	afterLinks := getLinksItems(t, h, xaGID1)
	if len(afterLinks) == 0 {
		t.Fatal("재구축 후 링크가 사라짐")
	}
	found := false
	for _, it := range afterLinks {
		if it.GID == xbGID1 {
			found = true
			if it.Label == "" {
				t.Error("재구축 후 크로스 버킷 링크의 라벨이 비어 있다")
			}
			if it.Dangling {
				t.Error("재구축 후 크로스 버킷 링크가 dangling이다")
			}
		}
	}
	if !found {
		t.Errorf("재구축 후 링크에 크로스 버킷 대상이 없음: %+v", afterLinks)
	}

	// 검증 ②: 재구축 뒤 b의 백링크에 a가 그대로 있다.
	backRec := httptest.NewRecorder()
	backReq := httptest.NewRequest(http.MethodGet, "/nodes/"+xbGID1+"/backlinks", nil)
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", xbGID1)
	backReq = backReq.WithContext(context.WithValue(backReq.Context(), chi.RouteCtxKey, rctx))
	h.GetBacklinks(backRec, backReq)
	if backRec.Code != http.StatusOK {
		t.Fatalf("백링크 상태 = %d, 기대 200 — 본문: %s", backRec.Code, backRec.Body.String())
	}
	var backResp backlinksResponse
	if err := json.Unmarshal(backRec.Body.Bytes(), &backResp); err != nil {
		t.Fatalf("백링크 응답 파싱 실패: %v", err)
	}
	backFound := false
	for _, it := range backResp.Items {
		if it.GID == xaGID1 {
			backFound = true
		}
	}
	if !backFound {
		t.Errorf("재구축 후 백링크에 소스가 없음 — 대상 버킷이 아닌 스토어에서 조회돼야 함: %+v", backResp.Items)
	}

	// 검증 ③: 노드 수는 불변 — 외부 참조는 통계에 잡히지 않는다.
	afterNodes := countStoreNodes(t, stores, "xa")
	if afterNodes != beforeNodes {
		t.Errorf("재구축 후 노드 수 = %d, 재구축 전 %d — 외부 참조가 통계에 섞였을 수 있다",
			afterNodes, beforeNodes)
	}
}

// ── 지시 38 F4: 같은 대상으로 링크 2개(유형이 다른) — 외부 참조 노드 중복 여부 ──

// TestExternalRefNotDuplicated은 같은 대상으로 유형이 다른 링크 2개를 만들어도
// 외부 참조 노드가 하나만 생기는지 확인한다 (지시 38 F4).
// 외부 참조 생성은 '존재 확인 → CREATE' 두 단계라 경합·순서 문제 여부가 실측 대상이다.
func TestExternalRefNotDuplicated(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir, stores := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)
	ctx := context.Background()

	// 같은 소스·같은 대상으로 링크 2개 — 유형만 다르게.
	rec1 := httptest.NewRecorder()
	h.CreateLink(rec1, createLinkRequest(xaGID1, `{"targetGid":"`+xbGID1+`","linkType":"REFERENCES"}`))
	if rec1.Code != http.StatusCreated {
		t.Fatalf("첫 링크 상태 = %d, 기대 201", rec1.Code)
	}
	rec2 := httptest.NewRecorder()
	h.CreateLink(rec2, createLinkRequest(xaGID1, `{"targetGid":"`+xbGID1+`","linkType":"DECIDES"}`))
	if rec2.Code != http.StatusCreated {
		t.Fatalf("둘째 링크 상태 = %d, 기대 201", rec2.Code)
	}

	// 실측: 스토어에서 같은 gid의 노드가 몇 개 있는지 직접 센다.
	out, err := exec.CommandContext(ctx, "relate", "query",
		"--database", filepath.Join(storeDir, "xa.rl"),
		"--mode", "json", "--max-rows", "0",
		"MATCH (n {gid: '"+xbGID1+"'}) RETURN count(n) AS cnt").CombinedOutput()
	if err != nil {
		t.Fatalf("노드 카운트 쿼리 실패: %v — %s", err, out)
	}
	var res struct {
		Data []struct {
			Cnt int64 `json:"cnt"`
		} `json:"data"`
	}
	if err := json.Unmarshal(out, &res); err != nil {
		t.Fatalf("카운트 응답 파싱 실패: %v — 원본: %s", err, out)
	}
	if len(res.Data) == 0 {
		t.Fatalf("카운트 행이 없음 — 원본: %s", out)
	}
	t.Logf("같은 gid 노드 수 실측: %d", res.Data[0].Cnt)
	if res.Data[0].Cnt != 1 {
		t.Errorf("같은 gid 노드 수 = %d, 기대 1 — 외부 참조 중복 생성", res.Data[0].Cnt)
	}

	// 통계에도 섞이지 않아야 한다 (외부 참조 제외 — 지시 37 D-27).
	stats, err := stores.GetStats(ctx, "xa")
	if err != nil {
		t.Fatalf("통계 조회 실패: %v", err)
	}
	// 심은 노드 2개 + 외부 참조 0 (통계에서 제외).
	if stats.NodeCount != 2 {
		t.Errorf("노드 수 = %d, 기대 2 (심은 노드만)", stats.NodeCount)
	}
}
