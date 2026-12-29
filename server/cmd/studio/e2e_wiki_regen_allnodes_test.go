// 지시 118 D-104 — 위키 재생성이 버킷의 노드를 전부 읽는지 확인하는 결정적 재현 시험.
//
// 가설 (다): 재생성이 all_nodes를 limit 200으로 한 번만 읽으므로, 버킷의 노드가
// 200개를 넘으면 처음 200개에 들지 못한 노드의 페이지가 '고아'로 판정돼 지워진다.
// 이 시험은 그 가설을 코드를 고치기 전에 확인한다:
//   1. 격리 스키마에서 노드 250개인 버킷을 만든다 (스토어에 직접 적재).
//   2. 재생성을 두 번 부른다.
//   3. 첫 재생성에서 만든 페이지가 전부 남아 있는지, 페이지 수가 노드 수에 맞는지 본다.
//
// 지금 코드에서 이 시험이 실패하면 (= 첫 재생성 페이지가 사라지면) 가설 (다)가 확인된다.

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
)

// TestWikiRegenAllNodesDeterministic은 노드 250개 버킷에서 재생성 두 번 후
// 첫 페이지의 존재를 확인한다 (지시 118 결정 1 — 측정으로 원인 확정).
func TestWikiRegenAllNodesDeterministic(t *testing.T) {
	env, st := newFlowAEnv(t)
	st.bucketID = env.e2eCreateBucket(t, "전체 노드 재현", 981)

	// 스토어에 노드 250개를 직접 적재한다 — 업로드 흐름보다 빠르고 결정적이다.
	const nodeCount = 250
	mgr := graphstore.NewStoreManager(env.paths.StoresDir, 10*time.Second)
	ctx := context.Background()

	nodes := make([]graphstore.NodeInput, 0, nodeCount)
	for i := 0; i < nodeCount; i++ {
		// 라벨은 서로 달라야 개념 페이지가 각각 생긴다 (지시 118 주: 라벨 중복 제거).
		label := fmt.Sprintf("노드-%03d", i)
		gid := fmt.Sprintf("%s:%s:Concept-%03d", "ws-test", st.bucketID, i)
		nodes = append(nodes, graphstore.NodeInput{
			GID:   gid,
			Label: label,
			Kind:  "Concept",
		})
	}
	if err := mgr.UpsertNodes(ctx, st.bucketID, nodes); err != nil {
		t.Fatalf("노드 적재 실패: %v", err)
	}

	// 첫 번째 재생성 — 수동 생성 엔드포인트를 쓴다 (자동 트리거와 같은 함수).
	gen1 := env.client.post("/api/v1/wiki/generate", map[string]any{"bucketId": st.bucketID})
	gen1.wantStatus(t, http.StatusOK, "첫 재생성")
	// pages는 문자열 배열이다 — 슬러그 목록. JSON 본문을 파싱한다.
	var body struct {
		Pages []string `json:"pages"`
	}
	slugSet1 := make(map[string]bool)
	if err := json.Unmarshal(gen1.Body, &body); err == nil {
		for _, s := range body.Pages {
			if s != "" {
				slugSet1[s] = true
			}
		}
	}
	if len(slugSet1) == 0 {
		t.Fatal("첫 재생성에서 만든 페이지 슬러그가 없음")
	}
	t.Logf("첫 재생성: 페이지 %d개", len(slugSet1))

	// 두 번째 재생성 — 같은 버킷, 노드 수 그대로.
	gen2 := env.client.post("/api/v1/wiki/generate", map[string]any{"bucketId": st.bucketID})
	gen2.wantStatus(t, http.StatusOK, "두 번째 재생성")
	var body2 struct {
		Pages []string `json:"pages"`
	}
	if err := json.Unmarshal(gen2.Body, &body2); err == nil {
		t.Logf("두 번째 재생성: 페이지 %d개", len(body2.Pages))
	}

	// 두 번째 재생성 후에도 첫 페이지가 전부 남아 있는지 확인.
	// 하나가이라도 사라지면 가설 (다)가 확인된 것이다.
	missing := []string{}
	for slug := range slugSet1 {
		get := env.client.get("/api/v1/wiki/pages/" + slug)
		if get.Status == http.StatusNotFound {
			missing = append(missing, slug)
		}
	}
	if len(missing) > 0 {
		t.Fatalf("두 번째 재생성 후 첫 페이지 %d개 사라짐 (예: %v) — 가설 (다) 확인: "+
			"노드 %d개 버킷에서 all_nodes 조회가 200개로 잘려 고아 판정",
			len(missing), missing[:min(3, len(missing))], nodeCount)
	}

	// 페이지 수가 노드 수에 맞는지 확인 (지시 120 D-106 — 개념 페이지 상한 제거).
	// 지시 118에서는 개념 페이지 상한(20)을 감안했지만, 지시 120에서 상한을 없앴다.
	// 이제 개념 페이지는 노드마다 하나(라벨 중복은 하나)이므로, 페이지 수는 노드 수와 같거나 더 많다.
	// 페이지 목록 API는 페이지네이션이 있으므로 getAllItems로 끝까지 읽어 센다.
	allItems := getAllItems(t, env.client, "/api/v1/wiki/pages")
	pageCount := 0
	for _, item := range allItems {
		if str(t, item, "bucketId") == st.bucketID {
			pageCount++
		}
	}
	t.Logf("두 번째 재생성 후 페이지 수: %d (노드 수: %d)", pageCount, nodeCount)

	// 페이지 수가 노드 수보다 적으면 개념 페이지가 잘렸다는 뜻이다 — 지시 120에서 고쳐야 한다.
	if pageCount < nodeCount {
		t.Errorf("페이지 수 %d < 노드 수 %d — 개념 페이지가 아직 잘림 (지시 120 기대: 노드마다 하나)", pageCount, nodeCount)
	}
}
