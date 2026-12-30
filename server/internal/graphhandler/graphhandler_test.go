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
// 지시 28 Z2: 임시 폴더 사용 — 테스트가 server/stores를 더럽히지 않는다.
// 지시 77 D-63: '스토어가 없어서' 건너뛰지 않는다. 임시 폴더의 빈 스토리는 정해진 상태다 —
// 스토어 파일이 없는 버킷의 조회는 오류가 아니라 200 + 빈 결과다(지시 56 D-42).
// 그래서 기대 동작을 그대로 단언한다. 예전에는 500이 나오면 t.Skip했는데 그건 결함을
// 가리는 것이었고, 실제로는 두 처리기 모두 200을 낸다(500은 버킷 목록 조회 실패에만 있다).
func TestCommunitiesWithRealStore(t *testing.T) {
	storeDir := t.TempDir()
	stores := graphstore.NewStoreManager(storeDir, 0)
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: "bkt-06HBFAVP68YJ0MFQ42X6TB68WR", Name: "테스트 버킷"},
	}}
	h := New(stores, logging.WithWriter(nil), svc, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/communities", nil)
	rec := httptest.NewRecorder()
	h.Communities(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (스토어 파일 없음 — 지시 56 D-42는 빈 결과다): %s",
			rec.Code, rec.Body.String())
	}

	// 빈 스토어 — 커뮤니티가 없다. 목록은 비어 있는 배열이어야 한다 (null 아님).
	var body struct {
		Items []struct {
			ID    string `json:"id"`
			Label string `json:"label"`
			Size  int    `json:"size"`
		} `json:"items"`
		Count int `json:"count"`
		Meta  struct {
			Note string `json:"note"`
		} `json:"meta"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("응답 파싱 실패: %v — 본문: %s", err, rec.Body.String())
	}
	if body.Items == nil {
		t.Errorf("items = null, 기대 빈 배열 [] — 클라이언트가 순회할 수 있어야 한다")
	}
	if len(body.Items) != 0 {
		t.Errorf("커뮤니티 수 = %d, 기대 0 (스토어 파일 없음)", len(body.Items))
	}
	if body.Count != 0 {
		t.Errorf("count = %d, 기대 0", body.Count)
	}
	if body.Meta.Note == "" {
		t.Errorf("meta.note = 빈 문자열, 기대 설명 문자열")
	}
}

// TestExploreEdges는 그래프 탐색 간선을 검증한다 (지시 17-A, 지시 18-9).
// 노드 3개·간선 2개 있는 대역 스토어에서 간선 2건이 반환되는지 확인.
// 지시 28 Z2: 임시 폴더 사용 — 테스트가 server/stores를 더럽히지 않는다.
// 지시 77 D-63: '스토어가 없어서' 건너뛰지 않는다 — 스토어 파일이 없는 버킷의 조회는
// 200 + 빈 결과다(지시 56 D-42). 이 함수의 스토어는 비어 있으므로 그 모양을 단언한다.
// 노드가 있는 경우는 아래 TestExploreWithSeededNodes가 본다.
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

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (스토어 파일 없음 — 지시 56 D-42는 빈 결과다): %s",
			rec.Code, rec.Body.String())
	}

	var body struct {
		Nodes []map[string]any `json:"nodes"`
		Edges []map[string]any `json:"edges"`
		Meta  struct {
			StoresQueried int `json:"storesQueried"`
			NodeCount     int `json:"nodeCount"`
			EdgeCount     int `json:"edgeCount"`
		} `json:"meta"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("응답 파싱 실패: %v — 본문: %s", err, rec.Body.String())
	}
	if body.Nodes == nil {
		t.Errorf("nodes = null, 기대 빈 배열 []")
	}
	if body.Edges == nil {
		t.Errorf("edges = null, 기대 빈 배열 []")
	}
	if len(body.Nodes) != 0 || len(body.Edges) != 0 {
		t.Errorf("노드 %d개·간선 %d개, 기대 모두 0 (스토어 파일 없음)",
			len(body.Nodes), len(body.Edges))
	}
	// 조회에 성공한 스토어가 없으므로 세지 않는다 — 조회 실패를 성공으로 세지 않았다는 확인.
	if body.Meta.StoresQueried != 0 {
		t.Errorf("meta.storesQueried = %d, 기대 0 (스토어 파일 없음 — 실패한 스토어는 세지 않음)",
			body.Meta.StoresQueried)
	}
	if body.Meta.NodeCount != 0 || body.Meta.EdgeCount != 0 {
		t.Errorf("meta 노드 %d개·간선 %d개, 기대 모두 0",
			body.Meta.NodeCount, body.Meta.EdgeCount)
	}
}

// TestCommunitiesWithSeededNodes는 스토어에 노드가 실제로 있을 때 커뮤니티 목록이
// 채워지는지 본다 (지시 77 D-63 (나)). 위 테스트는 빈 스토어 쪽만 본다 — 두 쪽을 다 봐야
// '빈 결과가 아니라 조회를 못 한 것'을 구별할 수 있다.
// 시드는 같은 패키지의 기존 헬퍼를 쓴다: 새 핸들러(버킷 xa·xb) + 임시 폴더 스토어 +
// 크로스 버킷 링크 1건 → 노드 3개·간선 1건. relate가 필요하면 건너뛰지 않고 실패시킨다.
// isolatedLinks 로 링크 기록 디렉토리를 임시 폴더로 격리한다 — 기본 디렉토리는 공유되어
// 다른 실행이 남긴 링크에 걸려 중복(409)이 난다. 기존 링크 테스트가 쓰는 방식과 같다.
func TestCommunitiesWithSeededNodes(t *testing.T) {
	relateMissing(t)
	isolatedLinks(t)

	h, storeDir, _ := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)

	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(xaGID1,
		`{"targetGid":"`+xbGID1+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d, 기대 201 — 본문: %s", rec.Code, rec.Body.String())
	}

	recC := httptest.NewRecorder()
	h.Communities(recC, httptest.NewRequest(http.MethodGet, "/api/v1/graph/communities", nil))
	if recC.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 — 본문: %s", recC.Code, recC.Body.String())
	}

	var body struct {
		Items []struct {
			ID    string `json:"id"`
			Label string `json:"label"`
			Color string `json:"color"`
			Size  int    `json:"size"`
		} `json:"items"`
		Count int `json:"count"`
	}
	if err := json.Unmarshal(recC.Body.Bytes(), &body); err != nil {
		t.Fatalf("응답 파싱 실패: %v — 본문: %s", err, recC.Body.String())
	}
	if body.Items == nil {
		t.Fatalf("items = null, 기대 비어 있지 않은 배열")
	}
	// 노드 3개를 심었으므로 커뮤니티가 최소 하나는 있어야 한다.
	if len(body.Items) < 1 {
		t.Fatalf("커뮤니티 수 = 0, 기대 최소 1 — 노드 3개를 심었다: %s", recC.Body.String())
	}
	if body.Count != len(body.Items) {
		t.Errorf("count = %d, items 길이 = %d — 서로 같아야 한다", body.Count, len(body.Items))
	}
	// 각 커뮤니티에 노드가 정확히 한 번씩 배정되므로 크기의 합은 노드 수와 같다.
	sizeSum := 0
	for _, it := range body.Items {
		if it.ID == "" || it.Color == "" {
			t.Errorf("커뮤니티 %q 의 id/color 중 빈 칸 — id=%q color=%q", it.Label, it.ID, it.Color)
		}
		if it.Size <= 0 {
			t.Errorf("커뮤니티 %q 크기 = %d, 기대 양수", it.Label, it.Size)
		}
		if it.Label == "" {
			t.Errorf("커뮤니티 %q 라벨이 비어 있음", it.ID)
		}
		sizeSum += it.Size
	}
	if sizeSum != 3 {
		t.Errorf("커뮤니티 크기 합 = %d, 기대 3 (심은 노드 수 — 각 노드는 한 커뮤니티에만 속한다)", sizeSum)
	}
}

// TestExploreWithSeededNodes는 스토어에 노드·간선이 실제로 있을 때 탐색 결과가
// 채워지는지 본다 (지시 77 D-63 (나)). 위 TestExploreEdges는 빈 스토어 쪽만 본다.
func TestExploreWithSeededNodes(t *testing.T) {
	relateMissing(t)
	isolatedLinks(t)

	h, storeDir, _ := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)

	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(xaGID1,
		`{"targetGid":"`+xbGID1+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d, 기대 201 — 본문: %s", rec.Code, rec.Body.String())
	}

	recE := httptest.NewRecorder()
	h.Explore(recE, httptest.NewRequest(http.MethodGet, "/api/v1/graph/explore", nil))
	if recE.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 — 본문: %s", recE.Code, recE.Body.String())
	}

	var body struct {
		Nodes []struct {
			GID      string `json:"gid"`
			Label    string `json:"label"`
			BucketID string `json:"bucketId"`
		} `json:"nodes"`
		Edges []struct {
			SourceGID string `json:"sourceGid"`
			TargetGID string `json:"targetGid"`
			Type      string `json:"type"`
		} `json:"edges"`
		Meta struct {
			StoresQueried int `json:"storesQueried"`
			NodeCount     int `json:"nodeCount"`
			EdgeCount     int `json:"edgeCount"`
		} `json:"meta"`
	}
	if err := json.Unmarshal(recE.Body.Bytes(), &body); err != nil {
		t.Fatalf("응답 파싱 실패: %v — 본문: %s", err, recE.Body.String())
	}
	// 심은 노드 3개(xa 2개 + xb 1개)가 다 나와야 한다.
	if len(body.Nodes) != 3 {
		t.Fatalf("노드 %d개, 기대 3 (심은 노드 수) — 본문: %s", len(body.Nodes), recE.Body.String())
	}
	// 심은 간선 1건이 나오거나 노드 집합 안의 간선이 있어야 한다. 최소 1건이면 충분하다 —
	// 간선 수는 Louvain·중복 제거 정책의 영향을 받을 수 있어 정확 개수는 세지 않는다.
	if len(body.Edges) < 1 {
		t.Fatalf("간선 %d건, 기대 최소 1건 — 노드 3개·간선 1건을 심었다", len(body.Edges))
	}
	// meta는 돌려준 목록과 일치해야 한다.
	if body.Meta.NodeCount != len(body.Nodes) {
		t.Errorf("meta.nodeCount = %d, 반환 노드 = %d — 서로 같아야 한다",
			body.Meta.NodeCount, len(body.Nodes))
	}
	if body.Meta.EdgeCount != len(body.Edges) {
		t.Errorf("meta.edgeCount = %d, 반환 간선 = %d — 서로 같아야 한다",
			body.Meta.EdgeCount, len(body.Edges))
	}
	// 두 버킷 스토어 모두 실재하므로 둘 다 조회에 성공한다.
	if body.Meta.StoresQueried != 2 {
		t.Errorf("meta.storesQueried = %d, 기대 2 (스토어가 있는 버킷 xa·xb)",
			body.Meta.StoresQueried)
	}
	for _, e := range body.Edges {
		if e.Type == "" {
			t.Errorf("간선 %s→%s 의 유형이 비어 있음", e.SourceGID, e.TargetGID)
		}
	}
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
	// 진행 중일 때 돌려주는 id (지시 284) — 빈 문자열이면 행 없음으로 본다.
	id string
}

func (d *dummyMigrationStatus) HasInProgress(_ context.Context) bool {
	return d.inProgress
}

func (d *dummyMigrationStatus) InProgressID(_ context.Context) (string, bool) {
	if !d.inProgress || d.id == "" {
		return "", false
	}
	return d.id, true
}

// TestSearchTransitioning은 진행 중 마이그레이션이 있을 때 검색 응답
// meta.transitioning이 true이고, 없으면 false인지 확인한다 (지시 32 D-26).
// 지시 284 — 같은 판정에서 나오는 meta.transitionMigrationId도 함께 검사한다:
// 진행 중이 없으면 null, 있으면 그 id.
func TestSearchTransitioning(t *testing.T) {
	dir := t.TempDir()
	stores := graphstore.NewStoreManager(dir, 0)
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: "bkt-transition-test", Name: "전환 테스트"},
	}}

	// 진행 중 없음 → transitioning false · transitionMigrationId null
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
			Transitioning         bool    `json:"transitioning"`
			TransitionMigrationID *string `json:"transitionMigrationId"`
		} `json:"meta"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Meta.Transitioning {
		t.Errorf("진행 중 없는데 transitioning = true")
	}
	if resp.Meta.TransitionMigrationID != nil {
		t.Errorf("진행 중 없는데 transitionMigrationId = %q", *resp.Meta.TransitionMigrationID)
	}

	// 진행 중 있음 → transitioning true · transitionMigrationId 그 id
	h.SetMigrationStatus(&dummyMigrationStatus{inProgress: true, id: "mig-TEST0000000000000001"})
	rec = httptest.NewRecorder()
	h.Search(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	resp.Meta.Transitioning = false
	resp.Meta.TransitionMigrationID = nil
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if !resp.Meta.Transitioning {
		t.Errorf("진행 중 있는데 transitioning = false")
	}
	if resp.Meta.TransitionMigrationID == nil {
		t.Fatalf("진행 중 있는데 transitionMigrationId = null")
	}
	if *resp.Meta.TransitionMigrationID != "mig-TEST0000000000000001" {
		t.Errorf("transitionMigrationId = %q, 기대 mig-TEST0000000000000001", *resp.Meta.TransitionMigrationID)
	}
}

// TestSymbolCallsMissingStoreReturnsEmpty는 스토어 파일이 없을 때 SymbolCalls가
// 503이 아니라 200 + 빈 결과를 내는지 확인한다 (지시 107 D-93).
//
// 지시 56 W1: "스토어 파일이 없는 것은 조회 실패가 아니라 그래프가 빈 상태다" —
// 인제스트를 한 번도 하지 않은 새 버킷은 빈 결과로 내려야 한다. 다른 그래프 조회는
// 이 규칙을 따르나 SymbolCalls만 503을 내 형제 연산(SymbolImpact)과 어긋났고,
// 부정 입력 훑기(흐름 N)가 없는 gid에서 503을 찾아 고쳤다.
//
// 스토어 파일이 없으면 조회가 시작되기 전에 확인에서 멈추므로 relate CLI가
// 필요 없다 (LookPath 검사 없음).
func TestSymbolCallsMissingStoreReturnsEmpty(t *testing.T) {
	dir := t.TempDir() // 비어 있음 — 스토어 파일 없음
	bucketID := "bkt-T6NOSTORE0000000000000"
	stores := graphstore.NewStoreManager(dir, 0)
	h := New(stores, logging.New(), &dummyBucketService{}, nil)

	gid := "ws01:" + bucketID + ":t6-nosuchsymbol"
	req := withGID(httptest.NewRequest(http.MethodGet, "/code/symbols/"+gid+"/calls", nil), gid)
	rec := httptest.NewRecorder()
	h.SymbolCalls(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (지시 56 W1 — 스토어 파일 없음은 빈 결과, 본문: %s)",
			rec.Code, rec.Body.String())
	}

	var resp struct {
		Callers []map[string]any `json:"callers"`
		Callees []map[string]any `json:"callees"`
		Count   int              `json:"count"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if len(resp.Callers) != 0 || len(resp.Callees) != 0 || resp.Count != 0 {
		t.Errorf("빈 결과가 아님 — callers=%d callees=%d count=%d (본문: %s)",
			len(resp.Callers), len(resp.Callees), resp.Count, rec.Body.String())
	}
}
