// 지시 37 (A) 물리 병합 시 외부 참조 노드 처리 테스트 — 지시 38 F1 보강.
// 요건: 실제 병합 실행기(지시 32 의 실행기 — 기존 병합 테스트가 쓰는 것과 같은 진입점)를 불러,
// 소스 A에 외부 참조 노드와 a→b 간선이 있는 상태에서 병합한 뒤
// 대상의 '노드 수 = 실제 노드 합, external 노드 0, a→b 간선 존재, 무결성 검증 통과'를 확인한다.
// 특히 확인할 것:
//   - 무결성 검증이 소스 간선 수(외부 참조로 가는 간선 포함)와 대상 간선 수를 비교할 때 어긋나지 않는가
//   - B가 병합 대상에 없을 때(A만 병합) a→b 간선과 외부 참조가 대상에서 어떻게 되는가
//     (사라지면 링크 손실 — 그 경우 대상에도 외부 참조 노드를 유지해야 한다)

package migrationhandler

import (
	"context"

	"net/http"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// TestCrossMergeExternalRefBothBuckets는 A·B를 함께 병합할 때
// 크로스 버킷 간선(a→b)이 대상에서 실제 노드끼리 이어지는지 확인한다 (지시 37 D-27, 지시 38 F1).
// 진입점: 지시 32 실행기 — 기존 TestMergeOK와 동일한 POST /migration/physical 2단계.
func TestCrossMergeExternalRefBothBuckets(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)
	a, b, target := buckets[0], buckets[1], buckets[2]

	// 그래프 시드:
	// A는 노드 a1, a2 + 간선 a1→a2, a1→b1 (b1은 B 버킷의 실제 노드 — 크로스 버킷 링크).
	// 실제 스토어라면 A에 b1의 '외부 참조 노드'(external=true, 라벨 없음)가 있지만
	// all_nodes 뷰가 외부 참조를 제외하므로 ListNodes에는 없다.
	graph := newFakeGraph()
	graph.nodes[a] = []GraphNodeInput{
		{GID: "ws1:" + a + ":a1", Label: "A1", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "s1", CreatedAt: "2026-01-01T00:00:00Z"},
		{GID: "ws1:" + a + ":a2", Label: "A2", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "s1", CreatedAt: "2026-01-01T00:00:00Z"},
	}
	graph.edges[a] = []GraphEdgeInput{
		{SrcGID: "ws1:" + a + ":a1", DstGID: "ws1:" + a + ":a2", EdgeType: "REFERENCES"},
		{SrcGID: "ws1:" + a + ":a1", DstGID: "ws1:" + b + ":b1", EdgeType: "REFERENCES"},
	}
	graph.nodes[b] = []GraphNodeInput{
		{GID: "ws1:" + b + ":b1", Label: "B1", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "s2", CreatedAt: "2026-01-01T00:00:00Z"},
	}

	notifier := &fakeNotifier{}
	ex := newTestExecutor(t, pool, graph, notifier)
	h.SetExecutor(ex)
	t.Cleanup(ex.Shutdown)

	// 대상 버킷을 미리 만들어 둔다 (비어 있음).
	targetBktID := "bkt-" + ulid.New()
	_, err := pool.Exec(context.Background(),
		"UPDATE bucket SET id = $2 WHERE id = $1", target, targetBktID)
	if err != nil {
		t.Fatalf("대상 버킷 ID 변경 실패: %v", err)
	}
	buckets[2] = targetBktID

	// 토큰 2단계로 잡 생성 (지시 32 실행기 진입점).
	body1 := physicalBody([]string{a, b}, targetBktID, "")
	rec1 := do(t, h, "POST", "/migration/physical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec1.Code)
	}
	tok := extractConfirmToken(t, rec1)
	body2 := physicalBody([]string{a, b}, targetBktID, tok)
	rec2 := do(t, h, "POST", "/migration/physical", "", "", body2)
	if rec2.Code != http.StatusAccepted {
		t.Fatalf("2차 상태 = %d, 기대 202 (본문: %s)", rec2.Code, rec2.Body.String())
	}

	// 동기 실행 대기.
	ex.Shutdown()

	// 검증 ①: 대상 노드 수 = 실제 노드 합 (A 2개 + B 1개 = 3, 외부 참조 제외).
	if got := len(graph.nodes[targetBktID]); got != 3 {
		t.Errorf("대상 노드 수 = %d, 기대 3 (외부 참조 제외)", got)
	}

	// 검증 ②: external 노드 0 — 대상에 라벨 없는 빈 노드(외부 참조 형태)가 없어야 한다.
	for _, n := range graph.nodes[targetBktID] {
		if n.Label == "" {
			t.Errorf("대상 외부 참조 노드 발견: %s (라벨 없음)", n.GID)
		}
	}

	// 검증 ③: a→b 간선이 대상에 존재 — 실제 노드끼리 이어져야 한다.
	foundCrossEdge := false
	for _, e := range graph.edges[targetBktID] {
		if e.SrcGID == "ws1:"+a+":a1" && e.DstGID == "ws1:"+b+":b1" {
			foundCrossEdge = true
		}
	}
	if !foundCrossEdge {
		t.Errorf("크로스 버킷 간선(a1→b1)이 대상에 없음 — 대상 간선: %+v", graph.edges[targetBktID])
	}

	// 검증 ④: 무결성 검증 통과 확인 — 잡 상태가 completed여야 한다.
	var state string
	_ = pool.QueryRow(context.Background(),
		"SELECT state::text FROM migration ORDER BY requested_at DESC LIMIT 1").Scan(&state)
	if state != "completed" {
		t.Errorf("마이그레이션 상태 = %s, 기대 completed (무결성 검증 실패 가능성)", state)
	}
}

// TestCrossMergeSingleBucketKeepsExternalRef는 소스 2개 병합에서
// 한쪽 버킷(C)의 노드를 가리키는 간선이 있을 때 대상에서 어떻게 되는지 확인한다 (지시 38 F1).
// 요건: 사라지면 링크 손실 — 대상에도 외부 참조 노드를 유지해야 한다.
// 참고: "A만 병합"은 API에서 400 (소스 2개 이상 필요 — 지시 32 D-23 ①, TestMergeTooFewSources).
// 그래서 제3자 버킷(C)을 가리키는 간선으로 동일 조건을 재현한다.
func TestCrossMergeSingleBucketKeepsExternalRef(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)
	a, b, target := buckets[0], buckets[1], buckets[2]

	// 그래프 시드:
	// A는 노드 a1 + 간선 a1→x1 (x1은 병합에 참여하지 않는 제3자 버킷의 노드).
	// B는 노드 b1 (A·B 병합 — x1은 소스 집합 밖).
	graph := newFakeGraph()
	graph.nodes[a] = []GraphNodeInput{
		{GID: "ws1:" + a + ":a1", Label: "A1", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "s1", CreatedAt: "2026-01-01T00:00:00Z"},
	}
	graph.edges[a] = []GraphEdgeInput{
		{SrcGID: "ws1:" + a + ":a1", DstGID: "ws9:third-party:x1", EdgeType: "REFERENCES"},
	}
	graph.nodes[b] = []GraphNodeInput{
		{GID: "ws1:" + b + ":b1", Label: "B1", Kind: "NOTE", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "s2", CreatedAt: "2026-01-01T00:00:00Z"},
	}

	notifier := &fakeNotifier{}
	ex := newTestExecutor(t, pool, graph, notifier)
	h.SetExecutor(ex)
	t.Cleanup(ex.Shutdown)

	// 대상 버킷을 미리 만들어 둔다 (비어 있음).
	targetBktID := "bkt-" + ulid.New()
	_, err := pool.Exec(context.Background(),
		"UPDATE bucket SET id = $2 WHERE id = $1", target, targetBktID)
	if err != nil {
		t.Fatalf("대상 버킷 ID 변경 실패: %v", err)
	}

	// 토큰 2단계로 잡 생성 — A·B 병합 (x1을 가진 제3자는 소스 집합 밖).
	body1 := physicalBody([]string{a, b}, targetBktID, "")
	rec1 := do(t, h, "POST", "/migration/physical", "", "", body1)
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec1.Code)
	}
	tok := extractConfirmToken(t, rec1)
	body2 := physicalBody([]string{a, b}, targetBktID, tok)
	rec2 := do(t, h, "POST", "/migration/physical", "", "", body2)
	if rec2.Code != http.StatusAccepted {
		t.Fatalf("2차 상태 = %d, 기대 202 (본문: %s)", rec2.Code, rec2.Body.String())
	}

	// 동기 실행 대기.
	ex.Shutdown()

	// 실측: 대상에 a1→x1 간선이 보존되는지.
	var keptEdge bool
	for _, e := range graph.edges[targetBktID] {
		if e.SrcGID == "ws1:"+a+":a1" && e.DstGID == "ws9:third-party:x1" {
			keptEdge = true
		}
	}

	// 잡 상태 확인 — completed여야 무결성 통과.
	var state string
	_ = pool.QueryRow(context.Background(),
		"SELECT state::text FROM migration ORDER BY requested_at DESC LIMIT 1").Scan(&state)

	t.Logf("제3자 참조 간선 실측: 대상 보존 %v, 마이그레이션 상태 %s, 대상 간선 %+v",
		keptEdge, state, graph.edges[targetBktID])

	// 무결성 검증 통과 확인.
	if state != "completed" {
		t.Errorf("마이그레이션 상태 = %s, 기대 completed", state)
	}
	// 간선 보존 확인 — 사라지면 링크 손실이다.
	if !keptEdge {
		t.Errorf("a1→x1 간선이 대상에서 사라짐 — 링크 손실. 대상 간선 전체: %+v", graph.edges[targetBktID])
	}
}
