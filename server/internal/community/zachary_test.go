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

// 심은 구조 만들기 — 묶음 수만큼 노드와 간선을 낸다 (50노드 완전 그래프 + 다리 1개).
func 심은구조(묶음수 int) ([]string, []Edge) {
	nodes := make([]string, 50*묶음수)
	edges := []Edge{}
	for group := 0; group < 묶음수; group++ {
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
	for group := 0; group < 묶음수-1; group++ {
		edges = append(edges, Edge{
			Src: fmt.Sprintf("node-%d-0", group),
			Dst: fmt.Sprintf("node-%d-0", group+1),
		})
	}
	return nodes, edges
}

// 최단시간은 여러 번 돌려 가장 빠른 값이다 — 기계가 바쁜 순간의 지연은
// 최솟값에 거의 남지 않는다 (지시 137). 반복 수를 정한 경위: 세 번만 재면 관문
// 부하에서 큰 쪽이 한 번 튀어 비율이 23.5배까지 올랐고, 아홉 번·열 배 한도에서는
// 옆 부하에서 10.1·10.5배로 걸렸다. 스무 번·열두 배에서 옆 부하 20번 전부 통과하고,
// 같은 조건에서 제곱 주입은 12.5~16.7배로 다섯 번 전부 실패했다.
func 최단시간(호출 func() (Cluster, error), 반복 int) (time.Duration, Cluster, error) {
	var 최단 time.Duration
	var 클러스터 Cluster
	var 오류 error
	for 시도 := 0; 시도 < 반복; 시도++ {
		start := time.Now()
		클러스터, 오류 = 호출()
		if d := time.Since(start); 오류 == nil && (최단 == 0 || d < 최단) {
			최단 = d
		}
	}
	return 최단, 클러스터, 오류
}

// TestLargeSeededGraph는 5000노드 심은 구조에서 성능과 정확성을 확인한다 (지시 14-A).
// 성능 단언은 벽시계 상한이 아니라 크기를 네 배로 늘린 시간 비율로 본다 (지시 137).
//
// 왜 바꿨나: 예전 단언은 "5000노드가 1초 이내" 였다. 그 값은 단독 실행(80ms)에서는
// 크게 넘지만 다른 검사가 동시에 도는 관문에서는 기계가 바빠져 1.048초로 한 번
// 실패했다 — 알고리즘이 느려진 것이 아니라 그날의 부하였다. 벽시계 상한은 부하에
// 흔들리므로 그대로 두면 진짜 되돌림을 잡는 대신 바쁜 기계만 막는다.
//
// 비율로 보는 이유: 부하는 두 측정 모두에 거의 똑같이 붙어 서로 상쇄된다. 그리고
// 선형이라면 네 배가 네 배 시간을, 제곱이라면 열여섯 배 시간을 낸다 — 비율을 보면
// 크기에 대한 성장 방식이 그대로 드러난다. 실측(무부하 최솟값)은 네 배에 약 5.7배,
// 옆 부하에서는 4.8~6.0배다. 한도는 그보다 위에 두고 제곱 되돌림(주입 실측 12.5배대)
// 보다 아래에 둔다. 각 크기당 스무 번 재서 최솟값을 쓴다 — 세 번이면 큰 쪽이 한 번
// 튀어 비율이 무너진다(관문에서 실제로 그랬다).
func TestLargeSeededGraph(t *testing.T) {
	const (
		반복   = 20   // 각 크기당 시도 수 — 최솟값을 쓴다
		성장한도 = 12.0 // 네 배 크기에 허용하는 시간 배수 (제곱 되돌림은 14배대 실측)
	)

	// 작은 쪽(1250노드)과 큰 쪽(5000노드)을 재는다 — 비율의 기준은 작은 쪽이다.
	작은노드, 작은간선 := 심은구조(25)
	큰노드, 큰간선 := 심은구조(100)

	작은시간, _, 작은오류 := 최단시간(func() (Cluster, error) {
		return Louvain(작은노드, 작은간선)
	}, 반복)
	if 작은오류 != nil {
		t.Fatalf("Louvain 오류 (1250노드): %v", 작은오류)
	}
	큰시간, 클러스터, 큰오류 := 최단시간(func() (Cluster, error) {
		return Louvain(큰노드, 큰간선)
	}, 반복)
	if 큰오류 != nil {
		t.Fatalf("Louvain 오류 (5000노드): %v", 큰오류)
	}

	// 비율 단언 — 제곱으로 느려지는 되돌림(약 16배)을 넘으면 실패한다.
	비율 := float64(큰시간) / float64(작은시간)
	if 비율 > 성장한도 {
		t.Errorf("노드 네 배에 시간 %v 배 — 한도 %v 배 (1250노드 %v, 5000노드 %v)",
			비율, 성장한도, 작은시간, 큰시간)
	}
	t.Logf("비율 %v 배 (한도 %v) — 1250노드 %v, 5000노드 %v", 비율, 성장한도, 작은시간, 큰시간)

	// 커뮤니티 수 확인 (대략 100개 근처)
	comms := make(map[int]bool)
	for _, c := range 클러스터 {
		comms[c] = true
	}
	t.Logf("5000노드: 커뮤니티 %d개, 시간 %v", len(comms), 큰시간)

	// 섞임 0 확인 — 같은 묶음 노드들이 같은 커뮤니티에 있어야 함
	mixedCount := 0
	for group := 0; group < 100; group++ {
		groupComms := make(map[int]bool)
		for i := 0; i < 50; i++ {
			nodeName := fmt.Sprintf("node-%d-%d", group, i)
			groupComms[클러스터[nodeName]] = true
		}
		if len(groupComms) > 1 {
			mixedCount++
		}
	}
	if mixedCount > 0 {
		t.Errorf("섞임 = %d개 묶음, 기대 0", mixedCount)
	}
}
