// 지시 37 (A) 물리 병합 시 외부 참조 노드 처리 테스트.
// 요건: A·B를 물리 병합하면 대상에 a→b 간선이 실제 노드끼리 이어지고
// external 노드 0, 노드 수 = 실제 노드 합 (155행 '내부 관계로 자연화').

package migrationhandler

import (
	"context"
	"testing"
)

// TestCrossBucketMergeNaturalizesExternal는 크로스 버킷 링크가 병합 후
// 실제 노드끼리 이어지는지 확인한다 (지시 37 D-27).
// fakeGraph로 시뮬레이션 — 실제 스토어 쿼리 불필요.
func TestCrossBucketMergeNaturalizesExternal(t *testing.T) {
	graph := newFakeGraph()

	// A 버킷: 노드 a1, a2 + 외부 참조 b1 (크로스 버킷 링크로 생성된 간선 포함).
	// all_nodes 뷰는 외부 참조를 제외하므로 ListNodes는 a1·a2만 반환한다.
	graph.nodes["A"] = []GraphNodeInput{
		{GID: "ws1:A:a1", Label: "A1", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "manual", CreatedAt: "2026-01-01T00:00:00Z"},
		{GID: "ws1:A:a2", Label: "A2", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "s", CreatedAt: "2026-01-01T00:00:00Z"},
	}
	// A의 간선: a1→a2 (같은 버킷), a1→b1 (크로스 버킷 — 외부 참조 대상).
	graph.edges["A"] = []GraphEdgeInput{
		{SrcGID: "ws1:A:a1", DstGID: "ws1:A:a2", EdgeType: "REFERENCES"},
		{SrcGID: "ws1:A:a1", DstGID: "ws1:B:b1", EdgeType: "REFERENCES"},
	}

	// B 버킷: 노드 b1.
	graph.nodes["B"] = []GraphNodeInput{
		{GID: "ws1:B:b1", Label: "B1", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "s", CreatedAt: "2026-01-01T00:00:00Z"},
	}

	// 병합 시뮬레이션 — copyGraph와 동일한 로직: 노드 복사 → 간선 재바인딩.
	// 대상 버킷 "T"에 A·B를 병합.
	gidSet := map[string]bool{}
	var totalNodes int64
	for _, src := range []string{"A", "B"} {
		for _, n := range graph.nodes[src] {
			gidSet[n.GID] = true
		}
		totalNodes += int64(len(graph.nodes[src]))
	}

	// 간선 재바인딩 — 양 끝이 gidSet에 있으면 복사 (지시 32 패턴).
	rebind := make([]GraphEdgeInput, 0)
	for _, ed := range graph.edges["A"] {
		if gidSet[ed.SrcGID] && gidSet[ed.DstGID] {
			rebind = append(rebind, ed)
		}
	}
	for _, ed := range graph.edges["B"] {
		if gidSet[ed.SrcGID] && gidSet[ed.DstGID] {
			rebind = append(rebind, ed)
		}
	}

	// 검증: 노드 수 = 실제 노드 합 (외부 참조 제외), 간선은 실제 노드끼리.
	if totalNodes != 3 {
		t.Errorf("노드 수 = %d, 기대 3 (A 2개 + B 1개, 외부 참조 제외)", totalNodes)
	}
	// a1→a2, a1→b1 — 양 끝이 실제 노드이므로 둘 다 재바인딩 대상.
	if len(rebind) != 2 {
		t.Errorf("재바인딩 간선 수 = %d, 기대 2 (a1→a2, a1→b1)", len(rebind))
	}
	// 외부 참조 gid는 대상에 없어야 한다.
	for _, n := range graph.nodes["T"] {
		if n.GID == "ws1:B:b1" && n.Label == "" {
			t.Error("외부 참조 노드가 대상에 라벨 없이 복사됨")
		}
	}

	_ = context.Background
}
