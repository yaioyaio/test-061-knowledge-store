// 지시 120 D-106 — 크기 측정 (고치지 않고 수치만).
// 격리 스키마의 실제 DB로 노드 5000개 재생성 한 번에 걸린 시간과 wiki_page 행 수를 재서 보고한다.

package wikihandler

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
)

// TestSizeMeasure_5000Nodes는 노드 5000개 재생성 시간을 측정한다 (지시 120 할 일 5).
// 시간 단언은 넣지 않는다 — 수치는 t.Logf로만 보고한다.
func TestSizeMeasure_5000Nodes(t *testing.T) {
	h := setup(t)
	pool := h.pool
	ctx := context.Background()

	bucketID := mkTestBucketID("SIZE5000")
	createTestBucket(t, pool, bucketID, "크기 측정 버킷 5000개")

	// 노드 5000개 — 라벨 모두 다름.
	nodes := make([]graphstore.NodeResult, 0, 5000)
	for i := 0; i < 5000; i++ {
		nodes = append(nodes, graphstore.NodeResult{
			GID:   fmt.Sprintf("ws:bkt-size-test:Node-%05d", i),
			Label: fmt.Sprintf("개념-%05d", i),
			Type:  "Concept",
		})
	}
	store := &pagingGraphStore{nodes: nodes}
	h.graphStores = store
	h.SetNodeWindow(5000)

	start := time.Now()
	count, _, err := h.GenerateForBucket(ctx, bucketID)
	elapsed := time.Since(start)

	if err != nil {
		t.Fatalf("GenerateForBucket 실패: %v", err)
	}

	// wiki_page 행 수 확인.
	var rowCount int
	pool.QueryRow(ctx, "SELECT COUNT(*) FROM wiki_page WHERE bucket_id = $1", bucketID).Scan(&rowCount)

	t.Logf("[측정] 노드 5000개 재생성: 생성 수 %d, 걸린 시간 %v, wiki_page 행 수 %d",
		count, elapsed.Round(time.Millisecond), rowCount)
}
