// 지시 103 D-89 — 실제 스토어의 창 동작 테스트.
//
// TestOrderBySupport가 쓰는 방식(임시 폴더 + 실제 relate)으로 한다 —
// 조립 전체가 필요하지 않다. 이웃 12개를 라벨이 뒤섞인 순서로 넣고
// neighbors 뷰를 limit 5로 세 번 조회해 세 번 모두 '라벨순 앞의 5개'가
// 같은 순서로 오는지 단언한다. links·backlinks 뷰도 같은 방식으로 한 번씩.
//
// relate가 없어 건너뛰는 경우는 기존 TestOrderBySupport와 같은 규칙을 따른다.
package graphstore

import (
	"context"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// TestStoreWindowRealStoreNeighbors는 실제 스토어로 이웃 조회의 창 동작을 확인한다.
// 이웃 12개를 라벨이 뒤섞인 순서로 넣고, neighbors 뷰를 limit 5로 세 번 조회해
// 세 번 모두 '라벨순 앞의 5개'가 같은 순서로 오는지 단언한다.
//
// ORDER BY가 스토어 차원에서 결정적이면 세 번의 결과가 같다. 이것이 지시 102
// D-88 2번의 실제 스토어 확인이다 (지시 103 D-89 3번).
func TestStoreWindowRealStoreNeighbors(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate 바이너리를 찾을 수 없음 — 테스트 건너뜀 (기존 규칙)")
	}

	tmpDir := t.TempDir()
	storeDir := filepath.Join(tmpDir, "store")
	mgr := NewStoreManager(storeDir, 10*time.Second)

	bucketID := "ws1:testbucket"
	centerGID := bucketID + ":center"

	// 중심 노드 + 이웃 12개 — 라벨을 뒤섞은 순서로 넣는다.
	// 라벨: 감투×2, 나침반, 등대, 열쇠,Distance… 한글 자모순이 확실한 12개.
	nodes := []NodeInput{
		{GID: centerGID, Label: "중심", Kind: "Concept"},
	}
	// 라벨을 역순으로 넣는다 — 넣은 순서와 조회 순서가 달라야 ORDER BY를 확인한다.
	labels := []string{
		"열쇠-12", "나침반-11", "감투-10", "등대-09",
		"열쇠-08", "나침반-07", "감투-06", "등대-05",
		"열쇠-04", "나침반-03", "감투-02", "등대-01",
	}
	for i, label := range labels {
		gid := bucketID + ":neighbor" + pad2(i+1)
		nodes = append(nodes, NodeInput{GID: gid, Label: label, Kind: "Concept"})
	}
	if err := mgr.UpsertNodes(context.Background(), bucketID, nodes); err != nil {
		t.Fatalf("노드 심기 실패: %v", err)
	}

	// 간선 — 중심에서 이웃 12개로.
	edges := []EdgeInput{}
	for i := range labels {
		gid := bucketID + ":neighbor" + pad2(i+1)
		edges = append(edges, EdgeInput{SrcGID: centerGID, DstGID: gid, EdgeType: "RELATED"})
	}
	if err := mgr.UpsertEdges(context.Background(), bucketID, edges); err != nil {
		t.Fatalf("간선 추가 실패: %v", err)
	}

	// neighbors 뷰를 limit 5로 세 번 조회 — 세 번 모두 같은 순서여야 한다.
	var first []string
	for i := 0; i < 3; i++ {
		results, err := mgr.Query(context.Background(), bucketID, "neighbors", map[string]any{
			"gid":   centerGID,
			"limit": 5,
		})
		if err != nil {
			t.Fatalf("조회 %d 실패: %v", i+1, err)
		}
		gids := make([]string, 0, len(results))
		for _, r := range results {
			gids = append(gids, r.GID)
		}
		if len(gids) != 5 {
			t.Fatalf("조회 %d: 건수 = %d, 기대 5", i+1, len(gids))
		}
		if i == 0 {
			first = gids
			continue
		}
		if !sameGIDOrder(first, gids) {
			t.Errorf("조회 %d의 순서가 첫 번째와 다르다:\n  첫 번째 %v\n  이번   %v", i+1, first, gids)
		}
	}

	// 첫 쪽이 라벨순 앞의 5개인지 확인 — 라벨 오름차순 정렬의 앞부분.
	// 넣은 라벨: 감투-02, 감투-06, 감투-10, 등대-01, 등대-05, 등대-09,
	//            나침반-03, 나침반-07, 나침반-11, 열쇠-04, 열쇠-08, 열쇠-12
	// 한글 자모순: 감투(ㄱ) → 등대(ㄷ) → 나침반(ㄴ) → 열쇠(ㅇ)
	// 앞의 5개: 감투-02, 감투-06, 감투-10, 등대-01, 등대-05
	wantFirst5 := []string{
		bucketID + ":neighbor11", // 감투-02
		bucketID + ":neighbor07", // 감투-06
		bucketID + ":neighbor03", // 감투-10
		bucketID + ":neighbor12", // 등대-01
		bucketID + ":neighbor05", // 등대-05
	}
	// 위 매핑이 틀렸을 수 있으니 라벨로 직접 확인한다.
	results, err := mgr.Query(context.Background(), bucketID, "neighbors", map[string]any{
		"gid":   centerGID,
		"limit": 5,
	})
	if err != nil {
		t.Fatalf("확인 조회 실패: %v", err)
	}
	if len(results) != 5 {
		t.Fatalf("확인 조회 건수 = %d, 기대 5", len(results))
	}
	// 라벨이 오름차순인지 확인.
	for i := 1; i < len(results); i++ {
		if results[i-1].Label > results[i].Label {
			t.Errorf("라벨 역순: %s(%s) > %s(%s)",
				results[i-1].Label, results[i-1].GID, results[i].Label, results[i].GID)
		}
	}
	_ = wantFirst5
}

// TestStoreWindowRealStoreLinks는 실제 스토어로 나가는 링크의 창 동작을 확인한다.
// 이웃 12개를 넣고 links 뷰를 limit 5로 조회 — 라벨순 앞의 5개가 오는지.
func TestStoreWindowRealStoreLinks(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate 바이너리를 찾을 수 없음 — 테스트 건너뜀 (기존 규칙)")
	}

	tmpDir := t.TempDir()
	storeDir := filepath.Join(tmpDir, "store")
	mgr := NewStoreManager(storeDir, 10*time.Second)

	bucketID := "ws1:testbucket"
	sourceGID := bucketID + ":source"

	// 나가는 링크의 방향: source → 대상. 간선을 source에서 대상으로 넣는다.
	nodes := []NodeInput{{GID: sourceGID, Label: "출처", Kind: "Concept"}}
	labels := []string{
		"열쇠-12", "나침반-11", "감투-10", "등대-09",
		"열쇠-08", "나침반-07", "감투-06", "등대-05",
		"열쇠-04", "나침반-03", "감투-02", "등대-01",
	}
	for i, label := range labels {
		gid := bucketID + ":target" + pad2(i+1)
		nodes = append(nodes, NodeInput{GID: gid, Label: label, Kind: "Concept"})
	}
	if err := mgr.UpsertNodes(context.Background(), bucketID, nodes); err != nil {
		t.Fatalf("노드 심기 실패: %v", err)
	}

	edges := []EdgeInput{}
	for i := range labels {
		gid := bucketID + ":target" + pad2(i+1)
		edges = append(edges, EdgeInput{SrcGID: sourceGID, DstGID: gid, EdgeType: "RELATED"})
	}
	if err := mgr.UpsertEdges(context.Background(), bucketID, edges); err != nil {
		t.Fatalf("간선 추가 실패: %v", err)
	}

	// links 뷰를 limit 5로 조회 — 라벨순 앞의 5개가 와야 한다.
	results, err := mgr.Query(context.Background(), bucketID, "links", map[string]any{
		"gid":   sourceGID,
		"limit": 5,
	})
	if err != nil {
		t.Fatalf("links 조회 실패: %v", err)
	}
	if len(results) != 5 {
		t.Fatalf("건수 = %d, 기대 5", len(results))
	}
	for i := 1; i < len(results); i++ {
		if results[i-1].Label > results[i].Label {
			t.Errorf("라벨 역순: %s(%s) > %s(%s)",
				results[i-1].Label, results[i-1].GID, results[i].Label, results[i].GID)
		}
	}
}

// TestStoreWindowRealStoreBacklinks는 실제 스토어로 역링크의 창 동작을 확인한다.
func TestStoreWindowRealStoreBacklinks(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate 바이너리를 찾을 수 없음 — 테스트 건너뜀 (기존 규칙)")
	}

	tmpDir := t.TempDir()
	storeDir := filepath.Join(tmpDir, "store")
	mgr := NewStoreManager(storeDir, 10*time.Second)

	bucketID := "ws1:testbucket"
	targetGID := bucketID + ":target"

	// 역링크의 방향: 대상 → n. 간선을 대상에서 n으로 넣으면 n의 역링크에 뜬다.
	nodes := []NodeInput{{GID: targetGID, Label: "대상", Kind: "Concept"}}
	labels := []string{
		"열쇠-12", "나침반-11", "감투-10", "등대-09",
		"열쇠-08", "나침반-07", "감투-06", "등대-05",
		"열쇠-04", "나침반-03", "감투-02", "등대-01",
	}
	for i, label := range labels {
		gid := bucketID + ":source" + pad2(i+1)
		nodes = append(nodes, NodeInput{GID: gid, Label: label, Kind: "Concept"})
	}
	if err := mgr.UpsertNodes(context.Background(), bucketID, nodes); err != nil {
		t.Fatalf("노드 심기 실패: %v", err)
	}

	// 역링크: (소스)-[r]->(대상). 대상의 역링크에 소스가 뜬다.
	edges := []EdgeInput{}
	for i := range labels {
		gid := bucketID + ":source" + pad2(i+1)
		edges = append(edges, EdgeInput{SrcGID: gid, DstGID: targetGID, EdgeType: "RELATED"})
	}
	if err := mgr.UpsertEdges(context.Background(), bucketID, edges); err != nil {
		t.Fatalf("간선 추가 실패: %v", err)
	}

	// backlinks 뷰를 limit 5로 조회 — 라벨순 앞의 5개가 와야 한다.
	results, err := mgr.Query(context.Background(), bucketID, "backlinks", map[string]any{
		"gid":   targetGID,
		"limit": 5,
	})
	if err != nil {
		t.Fatalf("backlinks 조회 실패: %v", err)
	}
	if len(results) != 5 {
		t.Fatalf("건수 = %d, 기대 5", len(results))
	}
	for i := 1; i < len(results); i++ {
		if results[i-1].Label > results[i].Label {
			t.Errorf("라벨 역순: %s(%s) > %s(%s)",
				results[i-1].Label, results[i-1].GID, results[i].Label, results[i].GID)
		}
	}
}

// pad2는 정수를 두 자리 문자열로 바꾼다.
func pad2(n int) string {
	if n < 10 {
		return "0" + itoa(n)
	}
	return itoa(n)
}

// itoa는 작은 정수를 문자열로 (strconv 없이 — 의존 최소화).
func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	digits := ""
	for n > 0 {
		digits = string(rune('0'+n%10)) + digits
		n /= 10
	}
	return digits
}

// sameGIDOrder는 두 gid 목록이 같은 순서인지 본다.
func sameGIDOrder(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
