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

// edgeKey는 간선을 나타내는 키다.
type edgeKey struct{ a, b string }

// Louvain은 Louvain 모듈러리티 최적화를 실행한다 (결정적).
// 2단계 Louvain: 노드 이동(1단계) → 커뮤니티 집계 → 슈퍼노드에서 반복.
func Louvain(nodes []string, edges []Edge) (Cluster, error) {
	if len(nodes) > MaxNodes {
		return nil, ErrTooManyNodes
	}

	// 노드 gid 사전순 정렬 (결정성)
	sortedNodes := make([]string, len(nodes))
	copy(sortedNodes, nodes)
	sort.Strings(sortedNodes)

	// 노드 집합
	nodeSet := make(map[string]bool)
	for _, n := range sortedNodes {
		nodeSet[n] = true
	}

	// 간선 정리: 중복 제거, 자기 간선 제거
	edgeSet := make(map[edgeKey]bool)
	for _, e := range edges {
		if e.Src == e.Dst {
			continue
		}
		a, b := e.Src, e.Dst
		if a > b {
			a, b = b, a
		}
		if !nodeSet[a] || !nodeSet[b] {
			continue
		}
		edgeSet[edgeKey{a, b}] = true
	}

	m := float64(len(edgeSet))
	if m == 0 {
		result := make(Cluster)
		for _, n := range sortedNodes {
			result[n] = 1
		}
		return result, nil
	}

	// 초기 커뮤니티: 각 노드 자기 커뮤니티
	community := make(map[string]int)
	for i, n := range sortedNodes {
		community[n] = i + 1
	}

	// Louvain 반복: 1단계(노드 이동) + 2단계(집계)
	for iter := 0; iter < MaxIterations; iter++ {
		// 1단계: 노드 이동
		community = louvainMoveNodes(sortedNodes, community, edgeSet, m)

		// 2단계: 커뮤니티 집계
		newCommunity, aggregated := aggregateCommunities(community, edgeSet, m)
		if !aggregated {
			break // 집계가 더 이상 개선하지 않음
		}

		// 집계 후 커뮤니티가 더 이상 변화가 없으면 종료
		if communitiesEqual(community, newCommunity) {
			break
		}
		community = newCommunity
	}

	// 커뮤니티 재매김: 크기 내림차순, 동률이면 가장 작은 gid 순 (조건 b)
	return remapCommunities(community), nil
}

// louvainMoveNodes는 Louvain 1단계(노드 이동)만 실행한다.
func louvainMoveNodes(nodes []string, community map[string]int, edgeSet map[edgeKey]bool, m float64) map[string]int {
	// 인접 리스트와 차수 계산
	adj := make(map[string][]string)
	degree := make(map[string]int)
	for key := range edgeSet {
		adj[key.a] = append(adj[key.a], key.b)
		adj[key.b] = append(adj[key.b], key.a)
		degree[key.a]++
		degree[key.b]++
	}

	// 커뮤니티별 통계
	commTotalDegree := make(map[int]int)
	commInternalEdges := make(map[int]int)

	for node, comm := range community {
		commTotalDegree[comm] += degree[node]
	}
	for key := range edgeSet {
		commA := community[key.a]
		commB := community[key.b]
		if commA == commB {
			commInternalEdges[commA]++
		}
	}

	// 노드 이동 반복
	for iter := 0; iter < MaxIterations; iter++ {
		improved := false

		// 노드를 사전순으로 순회 (결정성)
		sortedNodes := make([]string, len(nodes))
		copy(sortedNodes, nodes)
		sort.Strings(sortedNodes)

		for _, node := range sortedNodes {
			currentComm := community[node]
			nodeDegree := degree[node]
			if nodeDegree == 0 {
				continue
			}

			// 이웃 노드별 커뮤니티 카운트
			commEdges := make(map[int]int)
			for _, neighbor := range adj[node] {
				commEdges[community[neighbor]]++
			}

			bestComm := currentComm
			bestGain := 0.0

			// 커뮤니티 번호를 결정적 순서로 정렬
			comms := make([]int, 0, len(commEdges))
			for comm := range commEdges {
				comms = append(comms, comm)
			}
			sort.Ints(comms)

			for _, comm := range comms {
				k_i := commEdges[comm]
				totalDegI := commTotalDegree[comm]

				if comm == currentComm {
					totalDegI -= nodeDegree
				}

				gain := (float64(k_i) / m) - ((float64(totalDegI) * float64(nodeDegree)) / (2 * m * m))

				if gain > bestGain {
					bestGain = gain
					bestComm = comm
				}
			}

			// 이동
			if bestComm != currentComm {
				commTotalDegree[currentComm] -= nodeDegree
				commTotalDegree[bestComm] += nodeDegree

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

		if !improved {
			break
		}
	}

	return community
}

// aggregateCommunities는 커뮤니티를 슈퍼노드로 집계한다.
// 모듈러리티가 개선될 때만 집계를 수행하고, 그렇지 않으면 원본을 반환한다.
func aggregateCommunities(community map[string]int, edgeSet map[edgeKey]bool, m float64) (map[string]int, bool) {
	// 커뮤니티별 노드 목록
	commNodes := make(map[int][]string)
	for node, comm := range community {
		commNodes[comm] = append(commNodes[comm], node)
	}

	// 커뮤니티 수 확인 — 1개면 집계 불필요
	if len(commNodes) <= 1 {
		return community, false
	}

	// 현재 모듈러리티 계산
	currentQ := computeQ(community, edgeSet, m)

	// 커뮤니티 간 가중치 계산
	commWeights := make(map[edgeKey]float64)

	for key := range edgeSet {
		commA := community[key.a]
		commB := community[key.b]

		if commA != commB {
			wk := edgeKey{a: nodeName(commA), b: nodeName(commB)}
			if commA > commB {
				wk = edgeKey{a: nodeName(commB), b: nodeName(commA)}
			}
			commWeights[wk] += 1.0
		}
	}

	// 슈퍼노드 그래프 구성
	supNodes := make([]string, 0, len(commNodes))
	for comm := range commNodes {
		supNodes = append(supNodes, nodeName(comm))
	}
	sort.Strings(supNodes)

	// 슈퍼노드에서 Louvain 1단계 실행
	supCommunity := make(map[string]int)
	for i, n := range supNodes {
		supCommunity[n] = i + 1
	}

	// 가중치 있는 그래프로 1단계 실행
	supCommunity = louvainMoveWeightedNodes(supNodes, supCommunity, commWeights, m)

	// 원본 노드로 역변환
	newCommunity := make(map[string]int)
	for node, comm := range community {
		supKey := nodeName(comm)
		if newComm, ok := supCommunity[supKey]; ok {
			newCommunity[node] = newComm
		}
	}

	// 집계 후 모듈러리티 계산
	newQ := computeQ(newCommunity, edgeSet, m)

	// 모듈러리티가 개선되지 않으면 원본 반환
	if newQ <= currentQ {
		return community, false
	}

	return newCommunity, true
}

// computeQ는 커뮤니티 할당의 모듈러리티를 계산한다.
func computeQ(community map[string]int, edgeSet map[edgeKey]bool, m float64) float64 {
	if m == 0 {
		return 0.0
	}

	commEdges := make(map[int]int)
	commDegrees := make(map[int]int)

	for key := range edgeSet {
		commA := community[key.a]
		commB := community[key.b]

		commDegrees[commA]++
		commDegrees[commB]++

		if commA == commB {
			commEdges[commA]++
		}
	}

	q := 0.0
	for comm := range commEdges {
		lc := float64(commEdges[comm])
		dc := float64(commDegrees[comm])
		q += (lc / m) - (dc / (2 * m) * dc / (2 * m))
	}

	return q
}

// louvainMoveWeightedNodes는 가중치 있는 그래프에서 Louvain 1단계만 실행한다.
func louvainMoveWeightedNodes(nodes []string, community map[string]int, weights map[edgeKey]float64, m float64) map[string]int {
	// 인접 리스트 (가중치)
	adj := make(map[string]map[string]float64)
	degree := make(map[string]float64)

	for wk, weight := range weights {
		if adj[wk.a] == nil {
			adj[wk.a] = make(map[string]float64)
		}
		if adj[wk.b] == nil {
			adj[wk.b] = make(map[string]float64)
		}
		adj[wk.a][wk.b] = weight
		adj[wk.b][wk.a] = weight
		degree[wk.a] += weight
		degree[wk.b] += weight
	}

	// 커뮤니티별 통계
	commTotalDegree := make(map[int]float64)
	commInternalWeight := make(map[int]float64)

	for node, comm := range community {
		commTotalDegree[comm] += degree[node]
	}

	for wk, weight := range weights {
		commA := community[wk.a]
		commB := community[wk.b]
		if commA == commB {
			commInternalWeight[commA] += weight
		}
	}

	// 노드 이동 반복
	for iter := 0; iter < MaxIterations; iter++ {
		improved := false

		// 노드를 결정적 순서로 정렬
		sortedNodes := make([]string, len(nodes))
		copy(sortedNodes, nodes)
		sort.Strings(sortedNodes)

		for _, node := range sortedNodes {
			currentComm := community[node]
			nodeDegree := degree[node]
			if nodeDegree == 0 {
				continue
			}

			// 이웃 노드별 커뮤니티 카운트 (가중치)
			commEdges := make(map[int]float64)
			if neighbors, ok := adj[node]; ok {
				for neighbor, weight := range neighbors {
					commEdges[community[neighbor]] += weight
				}
			}

			bestComm := currentComm
			bestGain := 0.0

			// 커뮤니티 번호를 결정적 순서로 정렬
			comms := make([]int, 0, len(commEdges))
			for comm := range commEdges {
				comms = append(comms, comm)
			}
			sort.Ints(comms)

			for _, comm := range comms {
				k_i := commEdges[comm]
				totalDegI := commTotalDegree[comm]

				if comm == currentComm {
					totalDegI -= nodeDegree
				}

				gain := (k_i / m) - ((totalDegI * nodeDegree) / (2 * m * m))

				if gain > bestGain {
					bestGain = gain
					bestComm = comm
				}
			}

			// 이동
			if bestComm != currentComm {
				commTotalDegree[currentComm] -= nodeDegree
				commTotalDegree[bestComm] += nodeDegree

				if neighbors, ok := adj[node]; ok {
					for neighbor, weight := range neighbors {
						neighborComm := community[neighbor]
						if neighborComm == currentComm {
							commInternalWeight[currentComm] -= weight
						} else if neighborComm == bestComm {
							commInternalWeight[bestComm] += weight
						}
					}
				}

				community[node] = bestComm
				improved = true
			}
		}

		if !improved {
			break
		}
	}

	return community
}

// nodeName은 커뮤니티 번호를 노드 이름으로 변환한다.
func nodeName(comm int) string {
	// 제로패딩 — 결정적 순서 유지
	const digits = 8
	result := make([]byte, digits+5) // "comm-" + 숫자
	copy(result, "comm-")
	for i := digits - 1; i >= 0; i-- {
		result[5+i] = byte('0' + comm%10)
		comm /= 10
	}
	return string(result)
}

// communitiesEqual은 두 커뮤니티 할당이 같은지 확인한다.
func communitiesEqual(a, b map[string]int) bool {
	if len(a) != len(b) {
		return false
	}
	for node, commA := range a {
		if commB, ok := b[node]; !ok || commA != commB {
			return false
		}
	}
	return true
}

// remapCommunities는 커뮤니티 번호를 재매김한다: 크기 내림차순, 동률이면 최소 gid 순.
func remapCommunities(community map[string]int) Cluster {
	commSizes := make(map[int]int)
	for _, comm := range community {
		commSizes[comm]++
	}

	commMinGID := make(map[int]string)
	for node, comm := range community {
		if minGID, exists := commMinGID[comm]; !exists || node < minGID {
			commMinGID[comm] = node
		}
	}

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
			return commList[i].size > commList[j].size
		}
		return commList[i].minGID < commList[j].minGID
	})

	remap := make(map[int]int)
	for i, info := range commList {
		remap[info.comm] = i + 1
	}

	result := make(Cluster)
	for node, comm := range community {
		result[node] = remap[comm]
	}

	return result
}

// Modularity는 클러스터링 결과의 모듈러리티를 계산한다.
// Q = Σ_c [l_c/m - (d_c/(2m))²]
func Modularity(nodes []string, edges []Edge, cluster Cluster) float64 {
	if len(edges) == 0 {
		return 0.0
	}

	// 간선 정리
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

	m := float64(len(edgeSet))

	commEdges := make(map[int]int)
	commDegrees := make(map[int]int)

	for key := range edgeSet {
		commA := cluster[key.a]
		commB := cluster[key.b]

		commDegrees[commA]++
		commDegrees[commB]++

		if commA == commB {
			commEdges[commA]++
		}
	}

	q := 0.0
	for comm := range commEdges {
		lc := float64(commEdges[comm])
		dc := float64(commDegrees[comm])
		q += (lc / m) - (dc / (2 * m) * dc / (2 * m))
	}

	return q
}
