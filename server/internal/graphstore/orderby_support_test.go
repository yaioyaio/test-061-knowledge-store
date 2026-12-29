// 지시 102 D-88 — 실제 스토어의 ORDER BY 지원 확인 테스트.
//
// 스토어 조회문에 ORDER BY를 넣으면 실제 스토어(relate)가 그 ORDER BY를
// 받는지 먼저 확인한다. 받지 않으면 ORDER BY 없이 창만 넓히고 그 사실을
// 명세에 적는다.
package graphstore

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// TestOrderBySupport는 실제 스토어가 ORDER BY를 받는지 확인한다.
// 임시 폴더에 스토어를 만들고 노드 몇 개를 넣은 뒤 ORDER BY 쿼리를 실행한다.
func TestOrderBySupport(t *testing.T) {
	// relate 바이너리 확인
	relatePath, err := exec.LookPath("relate")
	if err != nil {
		t.Skip("relate 바이너리를 찾을 수 없음 — 테스트 건너뜀")
	}

	// 임시 폴더에 스토어 생성
	tmpDir := t.TempDir()
	storeDir := filepath.Join(tmpDir, "store")
	if err := os.MkdirAll(storeDir, 0o755); err != nil {
		t.Fatalf("스토어 폴더 생성 실패: %v", err)
	}

	// 스토어 초기화 — 빈 스토어 생성
	cmd := exec.Command(relatePath, "create", storeDir)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Logf("스토어 생성 실패 (이미 존재할 수 있음): %s", out)
	}

	// 스토어 매니저 생성
	mgr := NewStoreManager(storeDir, 10*time.Second)

	// 노드 심기 — 라벨을 뒤섞어서 넣는다.
	nodes := []NodeInput{
		{GID: "ws1:test:node003", Label: "감투", Kind: "Concept"},
		{GID: "ws1:test:node001", Label: "나침반", Kind: "Concept"},
		{GID: "ws1:test:node002", Label: "열쇠", Kind: "Concept"},
	}
	for _, n := range nodes {
		err := mgr.UpsertNodes(context.Background(), "test", []NodeInput{n})
		if err != nil {
			t.Fatalf("노드 심기 실패: %v", err)
		}
	}

	// ORDER BY 쿼리 시도 — 라벨 오름차순.
	// 현재 allowedViews에 ORDER BY가 없으므로 이 쿼리는 실패해야 한다.
	// (customQuery는 참조용으로만 선언)
	_ = `MATCH (n) WHERE n.external IS NULL RETURN n.gid AS gid, n.name AS label ORDER BY n.name ASC LIMIT 10`

	// 화이트리스트 뷰가 아니므로 거부되어야 한다.
	_, err = mgr.Query(context.Background(), "test", "custom_with_order_by", map[string]any{
		"limit": 10,
	})
	if err == nil {
		t.Error("화이트리스트에 없는 뷰가 허용되었다 — 거부해야 한다")
	}
	if !strings.Contains(err.Error(), "허용되지 않은 뷰") {
		t.Logf("오류 메시지: %v", err)
	}

	// 이 테스트의 목적은 실제 스토어의 ORDER BY 지원 여부를 확인하는 것이다.
	// 화이트리스트에 ORDER BY를 넣으면 그 쿼리가 실행되는지 확인해야 한다.
	// 하지만 지금은 그 방법을 모르므로, 현재 allowedViews의 쿼리에 ORDER BY를
	// 추가하고 테스트해 본다.

	// 임시로 neighbors 뷰에 ORDER BY를 추가해 본다.
	originalQuery := allowedViews["neighbors"]
	allowedViews["neighbors"] = `MATCH (n)-[r]-(m) WHERE n.gid = $gid RETURN m.gid AS gid, m.name AS label, m.type AS type, m.confidenceTag AS confidenceTag, type(r) AS edgeType ORDER BY m.name ASC, m.gid ASC LIMIT $limit`
	defer func() {
		allowedViews["neighbors"] = originalQuery
	}()

	// 중심 노드 추가
	err = mgr.UpsertNodes(context.Background(), "test", []NodeInput{
		{GID: "ws1:test:center", Label: "중심", Kind: "Concept"},
	})
	if err != nil {
		t.Fatalf("중심 노드 심기 실패: %v", err)
	}

	// 간선 추가 — EdgeInput을 사용한다.
	edges := []EdgeInput{
		{SrcGID: "ws1:test:center", DstGID: "ws1:test:node001", EdgeType: "RELATED"},
		{SrcGID: "ws1:test:center", DstGID: "ws1:test:node002", EdgeType: "RELATED"},
		{SrcGID: "ws1:test:center", DstGID: "ws1:test:node003", EdgeType: "RELATED"},
	}
	err = mgr.UpsertEdges(context.Background(), "test", edges)
	if err != nil {
		t.Logf("간선 추가 실패: %v", err)
	}
	results, err := mgr.Query(context.Background(), "test", "neighbors", map[string]any{
		"gid":   "ws1:test:center",
		"limit": 10,
	})
	if err != nil {
		t.Logf("neighbors 쿼리 실패 (ORDER BY 미지원일 수 있음): %v", err)
	} else {
		t.Logf("neighbors 쿼리 성공 — 결과 %d건 (ORDER BY 지원 가능성)", len(results))
	}

	// 이 테스트는 실제 스토어의 ORDER BY 지원 여부를 확인하는 것이다.
	// 결과가 나오면 ORDER BY를 넣을 수 있고, 실패하면 넣을 수 없다.
	t.Log("이 테스트의 목적: 실제 스토어의 ORDER BY 지원 여부 확인")
}
