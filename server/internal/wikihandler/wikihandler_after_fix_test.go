// 지시 120 D-106 — 위키 개념 페이지 상한 제거 후 기대값 확인.
// 고친 후 코드가 어떻게 동작하는지 확인한다.

package wikihandler

import (
	"context"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// mkTestBucketID는 Crockford Base32 제약(0·1·I·L·O·U 제외)을 지키는 버킷 ID를 만든다.
func mkTestBucketID(tag string) string {
	// tag를 허용 문자로 치환하고 26자가 되게 채운다.
	s := strings.Map(func(r rune) rune {
		switch r {
		case '0':
			return '2'
		case '1':
			return '3'
		case 'I':
			return '4'
		case 'L':
			return '5'
		case 'O':
			return '0'
		case 'U':
			return 'V'
		}
		return r
	}, tag)
	// 26자가 되게 '2'로 채운다.
	for len(s) < 26 {
		s += "2"
	}
	return "bkt-" + s[:26]
}

// createTestBucket은 테스트 버킷을 만들고 정리 함수를 등록한다.
func createTestBucket(t *testing.T, pool *pgxpool.Pool, bucketID, name string) {
	t.Helper()
	var workspaceID string
	if err := pool.QueryRow(context.Background(), "SELECT id FROM workspace LIMIT 1").Scan(&workspaceID); err != nil {
		t.Skipf("워크스페이스 조회 실패 (스킵): %v", err)
	}
	if _, err := pool.Exec(context.Background(),
		`INSERT INTO bucket (id, workspace_id, name, state, sort_order) VALUES ($1, $2, $3, 'active', 996)
		 ON CONFLICT (id) DO NOTHING`, bucketID, workspaceID, name); err != nil {
		t.Skipf("버킷 생성 실패 (스킵): %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM wiki_page WHERE bucket_id = $1", bucketID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bucketID)
	})
}

// TestAfterFix_30NodesAllConcepts는 노드 30개(라벨 모두 다름)로 재생성하면
// 개념 페이지가 30개 전부 생기는 것을 확인한다 (지시 120 결정 1 — 상한 제거).
func TestAfterFix_30NodesAllConcepts(t *testing.T) {
	h := setup(t)
	pool := h.pool
	ctx := context.Background()

	bucketID := mkTestBucketID("AFTER30")
	createTestBucket(t, pool, bucketID, "상한 제거 확인 버킷 30개")

	// 노드 30개 — 라벨 모두 다름.
	store := &pagingGraphStore{nodes: mkSortedNodes(30)}
	h.graphStores = store
	h.SetNodeWindow(50)

	count, slugs, err := h.GenerateForBucket(ctx, bucketID)
	if err != nil {
		t.Fatalf("GenerateForBucket 실패: %v", err)
	}

	// 개념 페이지 수 확인 — 슬러그 중 'node-'로 시작하는 것만 센다.
	nodeSlugs := 0
	for _, s := range slugs {
		if strings.Contains(s, "-node-") {
			nodeSlugs++
		}
	}

	t.Logf("[기대 (a)] 노드 30개, 생성 수 %d, 개념 페이지 %d개", count, nodeSlugs)
	if nodeSlugs != 30 {
		t.Errorf("개념 페이지 수 = %d, 기대 30 (상한 제거 후)", nodeSlugs)
	}
}

// TestAfterFix_NewNodeKeepsAllPages는 새 노드를 더해도 기존 페이지가 전부
// 남고 하나 늘어나는 것을 확인한다 (지시 120 결정 1·5 — 상한이 없으므로 밀려나지 않음).
func TestAfterFix_NewNodeKeepsAllPages(t *testing.T) {
	h := setup(t)
	pool := h.pool
	ctx := context.Background()

	bucketID := mkTestBucketID("AFTER21")
	createTestBucket(t, pool, bucketID, "새 노드 추가 확인 버킷")

	// 처음에 노드 21개.
	nodes := mkSortedNodes(21)
	store := &pagingGraphStore{nodes: nodes}
	h.graphStores = store
	h.SetNodeWindow(50)

	count1, slugs1, err := h.GenerateForBucket(ctx, bucketID)
	if err != nil {
		t.Fatalf("첫 재생성 실패: %v", err)
	}
	t.Logf("[기대 (b) 시작] 노드 21개, 생성 수 %d", count1)

	// 슬러그 수 기억.
	slugCount1 := len(slugs1)

	// 새 노드 하나를 추가한다.
	newNode := mkSortedNodes(1)[0]
	newNode.GID = "ws:bkt-window-test:Node-00000-A"
	newNode.Label = "새개념"
	nodes = append(nodes, newNode)
	store.nodes = nodes

	count2, slugs2, err := h.GenerateForBucket(ctx, bucketID)
	if err != nil {
		t.Fatalf("두 번째 재생성 실패: %v", err)
	}
	t.Logf("[기대 (b) 끝] 새 노드 추가 후 생성 수 %d", count2)

	// 슬러그 수가 1개 늘어났는지 확인.
	if len(slugs2) != slugCount1+1 {
		t.Errorf("슬러그 수 = %d, 기대 %d (기존 %d + 1)", len(slugs2), slugCount1+1, slugCount1)
	}

	// 기존 페이지가 전부 남아 있는지 — 첫 개념 페이지 확인.
	firstNodeSlug := ""
	for _, s := range slugs1 {
		if strings.Contains(s, "-node-") {
			if firstNodeSlug == "" || s < firstNodeSlug {
				firstNodeSlug = s
			}
		}
	}
	var cnt int
	pool.QueryRow(ctx, "SELECT COUNT(*) FROM wiki_page WHERE slug = $1", firstNodeSlug).Scan(&cnt)
	if cnt == 0 {
		t.Errorf("기존 개념 페이지 %s 가 사라짐 — 상한 제거 후에도 밀려나면 안 됨", firstNodeSlug)
	}
}
