// Package community는 그래프 커뮤니티 클러스터링을 구현한다 (지시 13).
// Louvain 모듈러리티 최적화 — 외부 의존성 없이 Go로 구현.
// 조건: 결정적 결과(동일 입력 → 동일 출력), 노드 gid 사전순 정렬, 난수 미사용.
package community

import (
	"errors"
	"sort"
)

// ErrTooManyNodes는 입력 노드 수 상한 초과 오류다 (조건 d).
var ErrTooManyNodes = errors.New("노드 수 상한 초과")

// MaxNodes는 입력 노드 수 상한이다 (조건 d).
const MaxNodes = 20000

// MaxIterations는 Louvain 반복 횟수 상한이다 (조건 e).
const MaxIterations = 100

// Edge는 무방향 간선을 나타낸다.
type Edge struct {
	Src string
	Dst string
}

// Cluster는 클러스터링 결과를 나타낸다.
// 노드 ID → 커뮤니티 번호 매핑.
// 커뮤니티 번호는 크기 내림차순, 동률이면 가장 작은 gid 순으로 재매김된다 (조건 b).
type Cluster map[string]int

// Louvain은 Louvain 모듈러리티 최적화를 실행한다 (결정적).
//
// 입력:
//   - nodes: 노드 ID 목록 (내부에서 gid 사전순 정렬됨)
//   - edges: 무방향 간선 목록 (가중치 1, 중복 간선·자기 간선은 정리됨)
//
// 출력:
//   - 노드 ID → 커뮤니티 번호 매핑
//   - 커뮤니티 번호는 크기 내림차순, 동률이면 가장 작은 gid 순 (조건 b)
//   - 고립 노드는 '미분류' 한 묶음으로 모음 (조건 c)
//
// 오류:
//   - 노드 수 > MaxNodes: ErrTooManyNodes
//
// 결정성 (조건 a):
//   - 노드를 gid 사전순으로 정렬해 순회
//   - 난수를 쓰지 않음
//   - 같은 입력이면 항상 같은 결과
func Louvain(nodes []string, edges []Edge) (Cluster, error) {
	// 노드 수 상한 확인 (조건 d)
	if len(nodes) > MaxNodes {
		return nil, ErrTooManyNodes
	}

	// 노드 gid 사전순 정렬 (결정성)
	sortedNodes := make([]string, len(nodes))
	copy(sortedNodes, nodes)
	sort.Strings(sortedNodes)

	// 노드 집합 (중복 제거)
	nodeSet := make(map[string]bool)
	for _, n := range sortedNodes {
		nodeSet[n] = true
	}

	// 간선 정리: 중복 제거, 자기 간선 제거
	type edgeKey struct{ a, b string }
	edgeSet := make(map[edgeKey]bool)
	for _, e := range edges {
		// 자기 간선 제외
		if e.Src == e.Dst {
			continue
		}
		// 양방향 정규화 (작은 것이 앞)
		a, b := e.Src, e.Dst
		if a > b {
			a, b = b, a
		}
		// 두 노드가 모두 존재하는지 확인
		if !nodeSet[a] || !nodeSet[b] {
			continue
		}
		edgeSet[edgeKey{a, b}] = true
	}

	// 인접 리스트와 차수 계산
	adj := make(map[string][]string)
	degree := make(map[string]int)
	for key := range edgeSet {
		adj[key.a] = append(adj[key.a], key.b)
		adj[key.b] = append(adj[key.b], key.a)
		degree[key.a]++
		degree[key.b]++
	}

	// 전체 간선 수 (양방향 세므로 2로 나눔)
	m := float64(len(edgeSet))
	if m == 0 {
		// 간선이 없으면 모두 같은 커뮤니티 (고립 노드 한 묶음)
		result := make(Cluster)
		for _, n := range sortedNodes {
			result[n] = 1
		}
		return result, nil
	}

	// Louvain 시작: 각 노드를 자기 커뮤니티로 초기화
	community := make(map[string]int)
	for i, n := range sortedNodes {
		community[n] = i + 1 // 1부터 시작
	}

	// 커뮤니티별 통계
	commTotalDegree := make(map[int]int)   // 커뮤니티 내 노드 차수 합
	commInternalEdges := make(map[int]int) // 커뮤니티 내 간선 수

	// 초기 통계 계산
	for node := range community {
		comm := community[node]
		commTotalDegree[comm] += degree[node]
	}
	for key := range edgeSet {
		commA := community[key.a]
		commB := community[key.b]
		if commA == commB {
			commInternalEdges[commA]++
		}
	}

	// Louvain 반복 (조건 e: 반복 횟수 상한)
	for iter := 0; iter < MaxIterations; iter++ {
		improved := false

		// 노드를 gid 사전순으로 순회 (결정성)
		for _, node := range sortedNodes {
			currentComm := community[node]
			nodeDegree := degree[node]
			if nodeDegree == 0 {
				continue // 고립 노드는 이동하지 않음
			}

			// 이웃 노드별 커뮤니티 카운트
			commEdges := make(map[int]int)
			for _, neighbor := range adj[node] {
				commEdges[community[neighbor]]++
			}

			// 모듈러리티 이득 계산
			// ΔQ = [k_i/m - Γ_i * d_i/(2m²)] where Γ_i = 커뮤니티 내 간선 총합
			// 현재 커뮤니티 유지 vs 다른 커뮤니티로 이동
			bestComm := currentComm
			bestGain := 0.0

			// 커뮤니티 번호를 결정적 순서로 정렬 (결정성 보장)
			comms := make([]int, 0, len(commEdges))
			for comm := range commEdges {
				comms = append(comms, comm)
			}
			sort.Ints(comms)

			for _, comm := range comms {
				k_i := commEdges[comm]
				// 각 커뮤니티로 이동할 때의 이득
				gammaI := float64(commInternalEdges[comm])
				totalDegI := float64(commTotalDegree[comm])

				// 현재 커뮤니티에서 이 노드를 제거한 후의 통계
				if comm == currentComm {
					gammaI -= float64(k_i) // 현재 커뮤니티로의 간선 제거
					totalDegI -= float64(nodeDegree)
				}

				gain := (float64(k_i) / m) - ((totalDegI * float64(nodeDegree)) / (2 * m * m))
				_ = gammaI // unused

				if gain > bestGain {
					bestGain = gain
					bestComm = comm
				}
			}

			// 현재 커뮤니티보다 이득이 큰 커뮤니티로 이동
			if bestComm != currentComm {
				// 통계 업데이트
				commTotalDegree[currentComm] -= nodeDegree
				commTotalDegree[bestComm] += nodeDegree

				// 커뮤니티 내 간선 수 업데이트
				for _, neighbor := range adj[node] {
					neighborComm := community[neighbor]
					if neighborComm == currentComm {
						commInternalEdges[currentComm]--
					} else if neighborComm == bestComm {
						commInternalEdges[bestComm]++
					}
				}

				community[node] = bestComm
				improved = true
			}
		}

		// 더 이상 개선이 없으면 종료
		if !improved {
			break
		}
	}

	// 커뮤니티 재매김: 크기 내림차순, 동률이면 가장 작은 gid 순 (조건 b)
	commSizes := make(map[int]int)
	for _, comm := range community {
		commSizes[comm]++
	}

	// 커뮤니티별 최소 gid 찾기
	commMinGID := make(map[int]string)
	for node, comm := range community {
		if minGID, exists := commMinGID[comm]; !exists || node < minGID {
			commMinGID[comm] = node
		}
	}

	// 커뮤니티 목록을 (크기 내림차순, 최소 gid 사전순)으로 정렬
	type commInfo struct {
		comm   int
		size   int
		minGID string
	}
	commList := make([]commInfo, 0, len(commSizes))
	for comm, size := range commSizes {
		commList = append(commList, commInfo{comm, size, commMinGID[comm]})
	}
	sort.Slice(commList, func(i, j int) bool {
		if commList[i].size != commList[j].size {
			return commList[i].size > commList[j].size // 크기 내림차순
		}
		return commList[i].minGID < commList[j].minGID // 최소 gid 사전순
	})

	// 새 커뮤니티 번호 할당
	remap := make(map[int]int)
	for i, info := range commList {
		remap[info.comm] = i + 1
	}

	// 최종 결과 construction
	result := make(Cluster)
	for node, comm := range community {
		result[node] = remap[comm]
	}

	return result, nil
}

// Modularity는 클러스터링 결과의 모듈러리티를 계산한다.
// Q = Σ_c [l_c/m - (d_c/(2m))²]
// l_c: 커뮤니티 내 간선 수, d_c: 커뮤니티 노드 차수 합, m: 전체 간선 수
func Modularity(nodes []string, edges []Edge, cluster Cluster) float64 {
	if len(edges) == 0 {
		return 0.0
	}

	// 간선 정리 (중복·자기 간선 제거)
	type edgeKey struct{ a, b string }
	edgeSet := make(map[edgeKey]bool)
	for _, e := range edges {
		if e.Src == e.Dst {
			continue
		}
		a, b := e.Src, e.Dst
		if a > b {
			a, b = b, a
		}
		edgeSet[edgeKey{a, b}] = true
	}

	m := float64(len(edgeSet)) // 전체 간선 수

	// 커뮤니티별 통계
	commEdges := make(map[int]int)   // 커뮤니티 내 간선 수
	commDegrees := make(map[int]int) // 커뮤니티 노드 차수 합

	for key := range edgeSet {
		commA := cluster[key.a]
		commB := cluster[key.b]

		// 차수 합 계산 (양쪽 노드)
		commDegrees[commA]++
		commDegrees[commB]++

		// 같은 커뮤니티 내 간선이면 카운트
		if commA == commB {
			commEdges[commA]++
		}
	}

	// 모듈러리티 계산
	q := 0.0
	for comm := range commEdges {
		lc := float64(commEdges[comm])
		dc := float64(commDegrees[comm])
		q += (lc / m) - (dc / (2 * m) * dc / (2 * m))
	}

	return q
}
