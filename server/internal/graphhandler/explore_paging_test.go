// 지시 245 — 그래프 탐색 커서 쪽 나누기 단위 검사 (명세 §2.3).
//
// 실제 스토어(relate CLI)에 노드 5개를 심고 커서를 따라 끝까지 읽는다 —
// 조립 경로는 흐름 D-탐색(cmd/studio)이 본다. 확인하는 것:
//
//	(가) limit=2 로 세 번 이어 부르면 2개·2개·1개 — gid 가 겹치지 않고 오름차순
//	(나) 앞 두 번은 hasMore=true 와 nextCursor 있고, 마지막은 hasMore=false 와 nextCursor=null
//	(다) 세 번 모두 meta.totalNodes=5
//	(라) cursor 없이 부르면 지금과 같은 첫 쪽 (기본값 200 — 전체 5개)
//	(마) 엉터리 cursor → 400, limit=0 → 400, limit=500 → 200 상한 (오류 아님)
//	(바) source 속성이 있는 노드는 응답 노드의 source 에 그 값이 오고,
//	     속성이 없는 노드는 빈 글자 그대로다
package graphhandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// seedPagingNodes는 버킷 bp 스토어에 노드 5개를 심는다 (지시 245).
// n1·n3·n5 는 source 속성이 있고 n2·n4 는 없다 — 속성이 없을 때 빈 글자
// 그대로 오는지 함께 본다. 심기 방식은 seedCrossBuckets 와 같다.
func seedPagingNodes(t *testing.T, storeDir string) {
	t.Helper()
	ctx := context.Background()
	path := filepath.Join(storeDir, "bp.rl")
	query := "CREATE " +
		"(n1:Node {gid: 'ws1:bp:n1', name: '노드1', type: 'Decision', bucketId: 'bp', source: '원본1.md'}), " +
		"(n2:Node {gid: 'ws1:bp:n2', name: '노드2', type: 'Concept', bucketId: 'bp'}), " +
		"(n3:Node {gid: 'ws1:bp:n3', name: '노드3', type: 'Concept', bucketId: 'bp', source: '원본3.md'}), " +
		"(n4:Node {gid: 'ws1:bp:n4', name: '노드4', type: 'Concept', bucketId: 'bp'}), " +
		"(n5:Node {gid: 'ws1:bp:n5', name: '노드5', type: 'Concept', bucketId: 'bp', source: '원본5.md'})"
	cmd := exec.CommandContext(ctx, "relate", "query", "--database", path, query)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("쪽 나누기 노드 심기 실패: %v — %s", err, out)
	}
}

// explorePagingBody는 탐색 응답에서 읽는 부분이다.
type explorePagingBody struct {
	Nodes []struct {
		GID    string `json:"gid"`
		Source string `json:"source"`
	} `json:"nodes"`
	NextCursor *string `json:"nextCursor"`
	HasMore    bool    `json:"hasMore"`
	Meta       struct {
		StoresQueried int   `json:"storesQueried"`
		NodeCount     int   `json:"nodeCount"`
		EdgeCount     int   `json:"edgeCount"`
		TotalNodes    int64 `json:"totalNodes"`
	} `json:"meta"`
}

// gids는 응답 노드의 gid 순서다.
func (b explorePagingBody) gids() []string {
	out := make([]string, 0, len(b.Nodes))
	for _, n := range b.Nodes {
		out = append(out, n.GID)
	}
	return out
}

// TestExplorePaging는 지시 245의 (가)~(바)를 확인한다.
func TestExplorePaging(t *testing.T) {
	relateMissing(t)

	storeDir := t.TempDir()
	stores := graphstore.NewStoreManager(storeDir, 0)
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: "bp", Name: "페이지"},
	}}
	h := New(stores, logging.WithWriter(nil), svc, nil)
	seedPagingNodes(t, storeDir)

	call := func(query string) explorePagingBody {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/explore"+query, nil)
		rec := httptest.NewRecorder()
		h.Explore(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("상태 = %d, 기대 200 (%s) — 본문: %s", rec.Code, query, rec.Body.String())
		}
		var body explorePagingBody
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("응답 파싱 실패: %v — 본문: %s", err, rec.Body.String())
		}
		return body
	}

	// (가)(나)(다)(바) — limit=2 로 세 번 이어 부른다: 2개·2개·1개.
	first := call("?limit=2")
	if len(first.Nodes) != 2 {
		t.Fatalf("첫 쪽 노드 수 = %d, 기대 2 — gid: %v", len(first.Nodes), first.gids())
	}
	if got := first.gids(); !sameOrder(got, []string{"ws1:bp:n1", "ws1:bp:n2"}) {
		t.Errorf("첫 쪽 gid = %v, 기대 [ws1:bp:n1 ws1:bp:n2]", got)
	}
	if !first.HasMore {
		t.Error("첫 쪽 hasMore = false, 기대 true")
	}
	if first.NextCursor == nil {
		t.Fatal("첫 쪽 nextCursor가 없음 — 두 번째 쪽을 이어받을 수 없다")
	}
	if first.Meta.TotalNodes != 5 {
		t.Errorf("첫 쪽 meta.totalNodes = %d, 기대 5", first.Meta.TotalNodes)
	}
	// (바) source — 있는 노드는 값이 오고 없는 노드는 빈 글자다.
	if first.Nodes[0].Source != "원본1.md" {
		t.Errorf("n1 source = %q, 기대 \"원본1.md\"", first.Nodes[0].Source)
	}
	if first.Nodes[1].Source != "" {
		t.Errorf("n2 source = %q, 기대 빈 글자 (속성 없음)", first.Nodes[1].Source)
	}

	second := call("?limit=2&cursor=" + url.QueryEscape(*first.NextCursor))
	if len(second.Nodes) != 2 {
		t.Fatalf("둘째 쪽 노드 수 = %d, 기대 2 — gid: %v", len(second.Nodes), second.gids())
	}
	if got := second.gids(); !sameOrder(got, []string{"ws1:bp:n3", "ws1:bp:n4"}) {
		t.Errorf("둘째 쪽 gid = %v, 기대 [ws1:bp:n3 ws1:bp:n4]", got)
	}
	if !second.HasMore {
		t.Error("둘째 쪽 hasMore = false, 기대 true")
	}
	if second.NextCursor == nil {
		t.Fatal("둘째 쪽 nextCursor가 없음 — 세 번째 쪽을 이어받을 수 없다")
	}
	if second.Meta.TotalNodes != 5 {
		t.Errorf("둘째 쪽 meta.totalNodes = %d, 기대 5", second.Meta.TotalNodes)
	}
	if second.Nodes[0].Source != "원본3.md" {
		t.Errorf("n3 source = %q, 기대 \"원본3.md\"", second.Nodes[0].Source)
	}
	if second.Nodes[1].Source != "" {
		t.Errorf("n4 source = %q, 기대 빈 글자 (속성 없음)", second.Nodes[1].Source)
	}

	third := call("?limit=2&cursor=" + url.QueryEscape(*second.NextCursor))
	if len(third.Nodes) != 1 {
		t.Fatalf("셋째 쪽 노드 수 = %d, 기대 1 — gid: %v", len(third.Nodes), third.gids())
	}
	if third.Nodes[0].GID != "ws1:bp:n5" {
		t.Errorf("셋째 쪽 gid = %q, 기대 ws1:bp:n5", third.Nodes[0].GID)
	}
	if third.HasMore {
		t.Error("셋째 쪽 hasMore = true, 기대 false")
	}
	if third.NextCursor != nil {
		t.Errorf("셋째 쪽 nextCursor = %q, 기대 null", *third.NextCursor)
	}
	if third.Meta.TotalNodes != 5 {
		t.Errorf("셋째 쪽 meta.totalNodes = %d, 기대 5", third.Meta.TotalNodes)
	}
	if third.Nodes[0].Source != "원본5.md" {
		t.Errorf("n5 source = %q, 기대 \"원본5.md\"", third.Nodes[0].Source)
	}

	// (가) 세 쪽을 이어 붙인 gid — 겹치지 않고 오름차순 (전체 순서).
	joined := append(first.gids(), second.gids()...)
	joined = append(joined, third.gids()...)
	want := []string{"ws1:bp:n1", "ws1:bp:n2", "ws1:bp:n3", "ws1:bp:n4", "ws1:bp:n5"}
	if !sameOrder(joined, want) {
		t.Errorf("이어 붙인 gid = %v, 기대 %v (겹침 없이 오름차순)", joined, want)
	}

	// (라) cursor 없이 — 지금과 같은 첫 쪽 (기본값 200 이라 전체 5개가 한 쪽에 온다).
	whole := call("")
	if len(whole.Nodes) != 5 {
		t.Fatalf("커서 없는 호출 노드 수 = %d, 기대 5 — gid: %v", len(whole.Nodes), whole.gids())
	}
	if whole.HasMore {
		t.Error("커서 없는 호출 hasMore = true, 기대 false")
	}
	if whole.NextCursor != nil {
		t.Errorf("커서 없는 호출 nextCursor = %q, 기대 null", *whole.NextCursor)
	}
	if whole.Meta.TotalNodes != 5 {
		t.Errorf("커서 없는 호출 meta.totalNodes = %d, 기대 5", whole.Meta.TotalNodes)
	}

	// (마) 엉터리 cursor → 400 (기존 목록과 같은 validation-failed).
	rec := httptest.NewRecorder()
	h.Explore(rec, httptest.NewRequest(http.MethodGet, "/api/v1/graph/explore?cursor="+url.QueryEscape("엉터리"), nil))
	if rec.Code != http.StatusBadRequest {
		t.Errorf("엉터리 cursor 상태 = %d, 기대 400 — 본문: %s", rec.Code, rec.Body.String())
	}

	// (마) limit=0 → 400.
	rec = httptest.NewRecorder()
	h.Explore(rec, httptest.NewRequest(http.MethodGet, "/api/v1/graph/explore?limit=0", nil))
	if rec.Code != http.StatusBadRequest {
		t.Errorf("limit=0 상태 = %d, 기대 400 — 본문: %s", rec.Code, rec.Body.String())
	}

	// (마) limit=500 → 200 상한 (오류 아님 — 상한을 낮춘다).
	rec = httptest.NewRecorder()
	h.Explore(rec, httptest.NewRequest(http.MethodGet, "/api/v1/graph/explore?limit=500", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("limit=500 상태 = %d, 기대 200 (오류 아님) — 본문: %s", rec.Code, rec.Body.String())
	}
	var capped explorePagingBody
	if err := json.Unmarshal(rec.Body.Bytes(), &capped); err != nil {
		t.Fatalf("limit=500 응답 파싱 실패: %v", err)
	}
	if len(capped.Nodes) != 5 {
		t.Errorf("limit=500 노드 수 = %d, 기대 5 (전부) — gid: %v", len(capped.Nodes), capped.gids())
	}
}
