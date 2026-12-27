package community

import (
	"fmt"
	"testing"
	"time"
)

// TestZacharyKarateClub은 재커리 가라테 클럽 그래프에서 올바른 클러스터링을 확인한다 (지시 14-A).
func TestZacharyKarateClub(t *testing.T) {
	// 재커리 가라테 클럽 (34노드, 78간선)
	nodes := make([]string, 34)
	for i := 0; i < 34; i++ {
		nodes[i] = fmt.Sprintf("%d", i+1)
	}

	edges := []Edge{
		{"1", "2"}, {"1", "3"}, {"1", "4"}, {"1", "5"}, {"1", "6"}, {"1", "7"}, {"1", "8"}, {"1", "9"}, {"1", "11"}, {"1", "12"}, {"1", "13"}, {"1", "14"}, {"1", "18"}, {"1", "20"}, {"1", "22"}, {"1", "32"},
		{"2", "3"}, {"2", "4"}, {"2", "8"}, {"2", "14"}, {"2", "18"}, {"2", "20"}, {"2", "22"}, {"2", "31"},
		{"3", "4"}, {"3", "8"}, {"3", "9"}, {"3", "10"}, {"3", "14"}, {"3", "28"}, {"3", "29"}, {"3", "33"},
		{"4", "8"}, {"4", "13"}, {"4", "14"},
		{"5", "7"}, {"5", "11"},
		{"6", "7"}, {"6", "11"}, {"6", "17"},
		{"7", "17"},
		{"9", "31"}, {"9", "33"}, {"9", "34"},
		{"10", "34"},
		{"14", "34"},
		{"15", "33"}, {"15", "34"},
		{"16", "33"}, {"16", "34"},
		{"19", "33"}, {"19", "34"},
		{"20", "34"},
		{"21", "33"}, {"21", "34"},
		{"23", "33"}, {"23", "34"},
		{"24", "26"}, {"24", "28"}, {"24", "30"}, {"24", "33"}, {"24", "34"},
		{"25", "26"}, {"25", "28"}, {"25", "32"},
		{"26", "32"},
		{"27", "30"}, {"27", "34"},
		{"28", "34"},
		{"29", "32"}, {"29", "34"},
		{"30", "33"}, {"30", "34"},
		{"31", "33"}, {"31", "34"},
		{"32", "33"}, {"32", "34"},
		{"33", "34"},
	}

	cluster, err := Louvain(nodes, edges)
	if err != nil {
		t.Fatalf("Louvain 오류: %v", err)
	}

	// (1) Q >= 0.40
	q := Modularity(nodes, edges, cluster)
	if q < 0.40 {
		t.Errorf("모듈러리티 Q = %.4f, 기대 >= 0.40", q)
	}

	// (2) 커뮤니티 수 3~5
	comms := make(map[int]bool)
	for _, c := range cluster {
		comms[c] = true
	}
	if len(comms) < 3 || len(comms) > 5 {
		t.Errorf("커뮤니티 수 = %d, 기대 3~5", len(comms))
	}

	// (3) 1번 노드와 34번 노드가 다른 커뮤니티
	comm1 := cluster["1"]
	comm34 := cluster["34"]
	if comm1 == comm34 {
		t.Errorf("노드 1과 34가 같은 커뮤니티 %d", comm1)
	}

	// (4) 10회 반복 동일
	firstResult := make(Cluster)
	for k, v := range cluster {
		firstResult[k] = v
	}
	for i := 0; i < 10; i++ {
		result, err := Louvain(nodes, edges)
		if err != nil {
			t.Fatalf("%d번째 Louvain 오류: %v", i, err)
		}
		for node, comm := range firstResult {
			if result[node] != comm {
				t.Errorf("%d번째 결과 불일치: 노드 %s 커뮤니티 %d != %d", i, node, result[node], comm)
			}
		}
	}
}

// TestLargeSeededGraph는 5000노드 심은 구조에서 성능과 정확성을 확인한다 (지시 14-A).
func TestLargeSeededGraph(t *testing.T) {
	// 50노드 묶음 100개, 묶음 사이 다리 1개씩
	nodes := make([]string, 5000)
	edges := []Edge{}

	// 각 묶음 내 완전 그래프
	for group := 0; group < 100; group++ {
		base := group * 50
		for i := 0; i < 50; i++ {
			nodes[base+i] = fmt.Sprintf("node-%d-%d", group, i)
			for j := i + 1; j < 50; j++ {
				edges = append(edges, Edge{
					Src: fmt.Sprintf("node-%d-%d", group, i),
					Dst: fmt.Sprintf("node-%d-%d", group, j),
				})
			}
		}
	}

	// 묶음 사이 다리 1개씩 (연결)
	for group := 0; group < 99; group++ {
		edges = append(edges, Edge{
			Src: fmt.Sprintf("node-%d-0", group),
			Dst: fmt.Sprintf("node-%d-0", group+1),
		})
	}

	start := time.Now()
	cluster, err := Louvain(nodes, edges)
	elapsed := time.Since(start)

	if err != nil {
		t.Fatalf("Louvain 오류: %v", err)
	}

	// 1초 이내
	if elapsed > time.Second {
		t.Errorf("실행 시간 = %v, 기대 <= 1s", elapsed)
	}

	// 커뮤니티 수 확인 (대략 100개 근처)
	comms := make(map[int]bool)
	for _, c := range cluster {
		comms[c] = true
	}
	t.Logf("5000노드: 커뮤니티 %d개, 시간 %v", len(comms), elapsed)

	// 섞임 0 확인 — 같은 묶음 노드들이 같은 커뮤니티에 있어야 함
	mixedCount := 0
	for group := 0; group < 100; group++ {
		groupComms := make(map[int]bool)
		for i := 0; i < 50; i++ {
			nodeName := fmt.Sprintf("node-%d-%d", group, i)
			groupComms[cluster[nodeName]] = true
		}
		if len(groupComms) > 1 {
			mixedCount++
		}
	}
	if mixedCount > 0 {
		t.Errorf("섞임 = %d개 묶음, 기대 0", mixedCount)
	}
}
