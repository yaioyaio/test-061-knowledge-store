package community

import (
	"testing"
)

// TestTwoCompleteGraphsConnectedByBridge는 완전 그래프 2개를 다리 1개로 이은 그래프에서
// 커뮤니티 2개가 구성원이 정확히 일치하는지 확인한다 (지시 13-2).
func TestTwoCompleteGraphsConnectedByBridge(t *testing.T) {
	// 완전 그래프 K4: 노드 {a,b,c,d}, 간선 전부
	// 완전 그래프 K4: 노드 {e,f,g,h}, 간선 전부
	// 다리: d-e
	nodes := []string{"a", "b", "c", "d", "e", "f", "g", "h"}
	edges := []Edge{
		// 첫 번째 K4
		{"a", "b"}, {"a", "c"}, {"a", "d"},
		{"b", "c"}, {"b", "d"},
		{"c", "d"},
		// 다리
		{"d", "e"},
		// 두 번째 K4
		{"e", "f"}, {"e", "g"}, {"e", "h"},
		{"f", "g"}, {"f", "h"},
		{"g", "h"},
	}

	cluster, err := Louvain(nodes, edges)
	if err != nil {
		t.Fatalf("Louvain 오류: %v", err)
	}

	// 커뮤니티 2개여야 함
	comms := make(map[int]bool)
	for _, c := range cluster {
		comms[c] = true
	}
	if len(comms) != 2 {
		t.Errorf("커뮤니티 수 = %d, 기대 2", len(comms))
	}

	// 구성원 확인: {a,b,c,d} 한 커뮤니티, {e,f,g,h} 다른 커뮤니티
	group1 := []string{}
	group2 := []string{}
	for node, comm := range cluster {
		if comm == 1 {
			group1 = append(group1, node)
		} else {
			group2 = append(group2, node)
		}
	}

	// 정렬
	sortStrings(group1)
	sortStrings(group2)

	// 두 그룹이 {a,b,c,d}와 {e,f,g,h}와 일치하는지
	if !equal(group1, []string{"a", "b", "c", "d"}) && !equal(group1, []string{"e", "f", "g", "h"}) {
		t.Errorf("그룹 1 = %v, 기대 {a,b,c,d} 또는 {e,f,g,h}", group1)
	}
	if !equal(group2, []string{"a", "b", "c", "d"}) && !equal(group2, []string{"e", "f", "g", "h"}) {
		t.Errorf("그룹 2 = %v, 기대 {a,b,c,d} 또는 {e,f,g,h}", group2)
	}
}

// TestThreeTrianglesInRing은 삼각형 3개를 고리로 이은 그래프에서 커뮤니티 3개가 emerge하는지 확인한다.
func TestThreeTrianglesInRing(t *testing.T) {
	// 삼각형 1: {a,b,c}
	// 삼각형 2: {d,e,f}
	// 삼각형 3: {g,h,i}
	// 고리: c-d, f-g, i-a
	nodes := []string{"a", "b", "c", "d", "e", "f", "g", "h", "i"}
	edges := []Edge{
		// 삼각형 1
		{"a", "b"}, {"b", "c"}, {"c", "a"},
		// 고리 1
		{"c", "d"},
		// 삼각형 2
		{"d", "e"}, {"e", "f"}, {"f", "d"},
		// 고리 2
		{"f", "g"},
		// 삼각형 3
		{"g", "h"}, {"h", "i"}, {"i", "g"},
		// 고리 3
		{"i", "a"},
	}

	cluster, err := Louvain(nodes, edges)
	if err != nil {
		t.Fatalf("Louvain 오류: %v", err)
	}

	// 커뮤니티 3개여야 함
	comms := make(map[int]bool)
	for _, c := range cluster {
		comms[c] = true
	}
	if len(comms) != 3 {
		t.Errorf("커뮤니티 수 = %d, 기대 3", len(comms))
	}
}

// TestEmptyGraph는 빈 그래프(노드만, 간선 없음)에서 고립 노드가 한 묶음으로 모이는지 확인한다 (조건 c).
func TestEmptyGraph(t *testing.T) {
	nodes := []string{"a", "b", "c"}
	edges := []Edge{}

	cluster, err := Louvain(nodes, edges)
	if err != nil {
		t.Fatalf("Louvain 오류: %v", err)
	}

	// 모든 노드가 같은 커뮤니티여야 함 (고립 노드 한 묶음)
	firstComm := cluster["a"]
	for _, node := range nodes {
		if cluster[node] != firstComm {
			t.Errorf("노드 %s 커뮤니티 = %d, 기대 %d (고립 노드 한 묶음)", node, cluster[node], firstComm)
		}
	}
}

// TestSelfAndDuplicateEdges는 자기 간선·중복 간선이 정리되는지 확인한다.
func TestSelfAndDuplicateEdges(t *testing.T) {
	nodes := []string{"a", "b", "c"}
	edges := []Edge{
		{"a", "a"}, // 자기 간선 — 제거
		{"a", "b"},
		{"a", "b"}, // 중복 — 하나로
		{"b", "c"},
	}

	cluster, err := Louvain(nodes, edges)
	if err != nil {
		t.Fatalf("Louvain 오류: %v", err)
	}

	// {a,b,c}가 연결되므로 하나의 커뮤니티여야 함
	comms := make(map[int]bool)
	for _, c := range cluster {
		comms[c] = true
	}
	if len(comms) != 1 {
		t.Errorf("커뮤니티 수 = %d, 기대 1", len(comms))
	}
}

// TestDeterministic은 동일 입력 10회 반복 시 결과가 동일한지 확인한다 (조건 a).
func TestDeterministic(t *testing.T) {
	nodes := []string{"a", "b", "c", "d", "e"}
	edges := []Edge{
		{"a", "b"}, {"b", "c"}, {"c", "d"}, {"d", "e"}, {"e", "a"},
	}

	firstResult, err := Louvain(nodes, edges)
	if err != nil {
		t.Fatalf("첫 번째 Louvain 오류: %v", err)
	}

	// 10회 반복
	for i := 0; i < 10; i++ {
		result, err := Louvain(nodes, edges)
		if err != nil {
			t.Fatalf("%d번째 Louvain 오류: %v", i, err)
		}

		// 결과 비교
		if len(result) != len(firstResult) {
			t.Errorf("%d번째 결과 크기 불일치", i)
			continue
		}
		for node, comm := range firstResult {
			if result[node] != comm {
				t.Errorf("%d번째 결과 불일치: 노드 %s 커뮤니티 %d != %d", i, node, result[node], comm)
			}
		}
	}
}

// TestNodeOrderIndependent은 노드 순서를 섞어도 결과가 동일한지 확인한다.
func TestNodeOrderIndependent(t *testing.T) {
	nodes1 := []string{"a", "b", "c", "d", "e"}
	nodes2 := []string{"e", "c", "a", "d", "b"} // 순서 섞음
	edges := []Edge{
		{"a", "b"}, {"b", "c"}, {"c", "d"}, {"d", "e"}, {"e", "a"},
	}

	result1, err := Louvain(nodes1, edges)
	if err != nil {
		t.Fatalf("첫 번째 Louvain 오류: %v", err)
	}

	result2, err := Louvain(nodes2, edges)
	if err != nil {
		t.Fatalf("두 번째 Louvain 오류: %v", err)
	}

	// 결과 비교
	if len(result1) != len(result2) {
		t.Errorf("결과 크기 불일치: %d != %d", len(result1), len(result2))
		return
	}
	for node, comm := range result1 {
		if result2[node] != comm {
			t.Errorf("노드 %s 커뮤니티 불일치: %d != %d", node, result1[node], result2[node])
		}
	}
}

// TestModularityCheck는 모듈러리티 값이 '전부 한 커뮤니티'보다 크거나 같은지 확인한다.
func TestModularityCheck(t *testing.T) {
	nodes := []string{"a", "b", "c", "d", "e", "f"}
	edges := []Edge{
		{"a", "b"}, {"b", "c"}, {"c", "a"}, // 삼각형 1
		{"d", "e"}, {"e", "f"}, {"f", "d"}, // 삼각형 2
		{"c", "d"}, // 다리
	}

	cluster, err := Louvain(nodes, edges)
	if err != nil {
		t.Fatalf("Louvain 오류: %v", err)
	}

	mod := Modularity(nodes, edges, cluster)

	// 전부 한 커뮤니티일 때의 모듈러리티
	allOne := make(Cluster)
	for _, n := range nodes {
		allOne[n] = 1
	}
	modOne := Modularity(nodes, edges, allOne)

	if mod < modOne {
		t.Errorf("모듈러리티 %.4f < 전부 한 커뮤니티 %.4f", mod, modOne)
	}
}

// TestTooManyNodes는 노드 수 상한 초과 시 오류를 반환하는지 확인한다 (조건 d).
func TestTooManyNodes(t *testing.T) {
	// 상한 + 1개 노드
	nodes := make([]string, MaxNodes+1)
	for i := range nodes {
		nodes[i] = string(rune('a'+i%26)) + string(rune('0'+i/26))
	}

	_, err := Louvain(nodes, []Edge{})
	if err != ErrTooManyNodes {
		t.Errorf("오류 = %v, 기대 %v", err, ErrTooManyNodes)
	}
}

// ── 헬퍼 함수 ─────────────────────────────────────────────────────────────

func sortStrings(s []string) {
	for i := 1; i < len(s); i++ {
		for j := i; j > 0 && s[j] < s[j-1]; j-- {
			s[j], s[j-1] = s[j-1], s[j]
		}
	}
}

func equal(a, b []string) bool {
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
