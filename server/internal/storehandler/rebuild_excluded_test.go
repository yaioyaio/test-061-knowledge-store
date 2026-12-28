// 지시 41 D-33 테스트 — 재구축이 excludedGids를 반영한다.
// 지시 42 D-34 — 재구축 후에도 인제스트 간선이 유지된다.
// 시나리오: 선택 적재로 일부 노드를 제외한 잡을 커밋한 뒤 재구축 →
// 제외한 노드는 되살아나지 않고, 제외한 노드에 닿는 간선도 다시 넣지 않는다.
package storehandler

import (
	"context"
	"encoding/json"
	"testing"
)

// 지시 41 D-33: 재구축이 제외한 노드를 되살리지 않는다.
// 커밋 때 일부만 제외했더라도, 재구축은 미리보기 전체를 다시 적재하지 않고
// excludedGids에 있는 노드는 건너뛴다.
func TestRebuildHonorsExcludedGids(t *testing.T) {
	h, pool, _, graph := setupRebuild(t)
	ctx := context.Background()

	// 테스트용 버킷·스토어 시드 (기존 픽스처 재사용).
	seedRebuildStore(t, pool)

	// 제외할 gid — 기존 시드 잡1의 노드A·노드B.
	excludedGID1 := "ing:RNODEA000000001:000000001"
	excludedGID2 := "ing:RNODEB000000001:000000001"

	// 잡1의 미리보기에 excludedGids를 주입한다 (실제 커밋이면 이렇게 저장된다).
	preview1WithExcluded := `{
	  "nodes": [
	    {"gid":"` + excludedGID1 + `","label":"노드A","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.9,"source":"a.md"},
	    {"gid":"` + excludedGID2 + `","label":"노드B","type":"Person","confidenceTag":"INFERRED","confidence":0.7,"source":"a.md"},
	    {"gid":"` + rebuildRevGID + `","label":"노드C","type":"Concept","confidenceTag":"AMBIGUOUS","confidence":0.4,"source":"a.md"}
	  ],
	  "excludedGids": ["` + excludedGID1 + `","` + excludedGID2 + `"]
	}`
	if _, err := pool.Exec(ctx,
		`UPDATE ingest_job SET preview = $1::jsonb WHERE id = $2`,
		preview1WithExcluded, rebuildJob1ID); err != nil {
		t.Fatalf("잡1 미리보기 갱신 실패: %v", err)
	}

	// 재구축 실행.
	rec := doRebuild(t, h, `{"bucketId":"`+rebuildBucketID+`"}`)
	if rec.Code != 200 {
		t.Fatalf("재구축 상태 = %d, 기대 200", rec.Code)
	}

	// 재적재된 노드 확인 — 제외한 노드A·노드B는 없어야 한다.
	upsertedGIDs := make(map[string]bool)
	for _, n := range graph.upserted {
		upsertedGIDs[n.GID] = true
	}
	if upsertedGIDs[excludedGID1] {
		t.Errorf("재구축이 제외한 노드A를 되살림: %s", excludedGID1)
	}
	if upsertedGIDs[excludedGID2] {
		t.Errorf("재구축이 제외한 노드B를 되살림: %s", excludedGID2)
	}
	// 제외한 적 없는 노드C·노드D·노드E는 있어야 한다.
	for _, want := range []string{rebuildRevGID, rebuildRevGID2, "ing:RNODEE000000001:000000001"} {
		if !upsertedGIDs[want] {
			t.Errorf("재구축에 빠진 노드: %s", want)
		}
	}

	// 노드 수 — 잡1에서 2개 제외됐으니 잡1에서 1개(노드C는 승인 반영이라 UpsertNodes 안 탐),
	// 잡2에서 2개, 2마디 잡은 skipped → 총 3개 (1+2). 노드C는 Promote로 반영된다.
	if graph.nodeCount() != 3 {
		t.Errorf("재적재 노드 수 = %d, 기대 3 (제외 2개는 건너지 않음, 노드C는 Promote별도)", graph.nodeCount())
	}
}

// 지시 42 D-34: 재구축 후에도 인제스트 간선이 유지된다 — 제외한 노드에
// 닿는 간선은 다시 넣지 않는다.
func TestRebuildRestoresEdgesButSkipsExcludedTouching(t *testing.T) {
	h, pool, _, graph := setupRebuild(t)
	ctx := context.Background()

	seedRebuildStore(t, pool)

	// 잡1 미리보기에 간선을 주입 — 노드C(승인 노드)가 한 쪽 끝이고
	// 제외한 노드A에 닿는 간선도 섞는다.
	gidC := rebuildRevGID
	gidA := "ing:RNODEA000000001:000000001"
	gidE := "ing:RNODEE000000001:000000001"
	preview1WithEdges := `{
	  "nodes": [
	    {"gid":"` + gidA + `","label":"노드A","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.9,"source":"a.md"},
	    {"gid":"` + gidC + `","label":"노드C","type":"Concept","confidenceTag":"AMBIGUOUS","confidence":0.4,"source":"a.md"},
	    {"gid":"` + gidE + `","label":"노드E","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.8,"source":"a.md"}
	  ],
	  "edges": [
	    {"srcGid":"` + gidC + `","dstGid":"` + gidE + `","edgeType":"CALLS","confidenceTag":"EXTRACTED","confidence":0.9,"source":"a.md"},
	    {"srcGid":"` + gidA + `","dstGid":"` + gidC + `","edgeType":"USES","confidenceTag":"EXTRACTED","confidence":0.9,"source":"a.md"}
	  ],
	  "excludedGids": ["` + gidA + `"]
	}`
	if _, err := pool.Exec(ctx,
		`UPDATE ingest_job SET preview = $1::jsonb WHERE id = $2`,
		preview1WithEdges, rebuildJob1ID); err != nil {
		t.Fatalf("잡1 미리보기 갱신 실패: %v", err)
	}

	rec := doRebuild(t, h, `{"bucketId":"`+rebuildBucketID+`"}`)
	if rec.Code != 200 {
		t.Fatalf("재구축 상태 = %d, 기대 200", rec.Code)
	}

	// 간선 확인 — C→E는 다시 넣었고, A(제외)→C는 넣지 않았다.
	found := map[string]bool{}
	for _, e := range graph.upsertedEdges {
		found[e.SrcGID+"->"+e.DstGID] = true
	}
	if !found[gidC+"->"+gidE] {
		t.Errorf("재구축 간선 누락: %s→%s", gidC, gidE)
	}
	if found[gidA+"->"+gidC] {
		t.Errorf("재구축이 제외한 노드에 닿는 간선을 되살림: %s→%s", gidA, gidC)
	}

	// 결과 요약의 edges 수 — 잡1에서 1건 (A→C는 제외).
	var resp RebuildResult
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Edges < 1 {
		t.Errorf("결과 edges = %d, 기대 1 이상", resp.Edges)
	}
}
