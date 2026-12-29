// 지시 121 D-107 결정 A — 지시 120 에서 빠진 시험 넷을 채운다.
// 실패 주입 방법: 격리 스키마의 실제 DB에서 wiki_page 에 쓰기를 실패시키는
// 트리거를 시험 안에서만 건다 — 끝나면 스키마와 함께 사라진다.

package wikihandler

import (
	"context"
	"strings"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
)

// TestUpsertFailureRollsBackEntireRegen은 트랜잭션 안에서 upsert 가 실패하면
// 오류 반환 + 기존 페이지 수·내용 그대로 + 새 페이지 0 을 확인한다
// (지시 121 결정 A (1)).
func TestUpsertFailureRollsBackEntireRegen(t *testing.T) {
	h := setup(t)
	pool := h.pool
	ctx := context.Background()

	bucketID := mkTestBucketID("UPFAIL")
	createTestBucket(t, pool, bucketID, "upsert 실패 롤백 확인 버킷")

	// 시작 상태: 정상 생성으로 페이지를 만든다.
	store := &pagingGraphStore{nodes: mkSortedNodes(5)}
	h.graphStores = store
	h.SetNodeWindow(50)

	count1, _, err := h.GenerateForBucket(ctx, bucketID)
	if err != nil {
		t.Fatalf("시작 생성 실패: %v", err)
	}
	if count1 == 0 {
		t.Fatal("시작 생성 페이지 = 0")
	}
	t.Logf("[A(1) 시작] 정상 생성 수 %d", count1)

	// 기존 페이지 수와 내용 기억.
	var beforeCount int
	pool.QueryRow(ctx, "SELECT COUNT(*) FROM wiki_page WHERE bucket_id = $1", bucketID).Scan(&beforeCount)
	var firstSlug, firstBody string
	pool.QueryRow(ctx, "SELECT slug, body_markdown FROM wiki_page WHERE bucket_id = $1 ORDER BY slug LIMIT 1", bucketID).Scan(&firstSlug, &firstBody)

	// 트리거를 만든다 — 이 시점 뒤의 모든 INSERT에 예외를 던진다.
	// 시작 상태 생성은 이미 끝났으므로 새 쓰기만 막는다.
	// 격리 스키마 안에서만 — 끝나면 스키마와 함께 사라진다.
	_, err = pool.Exec(ctx, `
		CREATE OR REPLACE FUNCTION fail_on_insert() RETURNS trigger AS $$
		BEGIN
			RAISE EXCEPTION '시험 주입: 쓰기는 실패';
		END;
		$$ LANGUAGE plpgsql`)
	if err != nil {
		t.Fatalf("트리거 함수 생성 실패: %v", err)
	}
	_, err = pool.Exec(ctx, `
		CREATE TRIGGER fail_wiki_page_insert
		BEFORE INSERT ON wiki_page
		FOR EACH ROW EXECUTE FUNCTION fail_on_insert()`)
	if err != nil {
		t.Fatalf("트리거 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DROP TRIGGER IF EXISTS fail_wiki_page_insert ON wiki_page`)
		_, _ = pool.Exec(context.Background(), `DROP FUNCTION IF EXISTS fail_on_insert()`)
	})

	// 노드를 하나 더해서 재생성을 부른다 — 쓰기가 실패해야 한다.
	nodes := append(mkSortedNodes(5), mkSortedNodes(1)[0])
	nodes[len(nodes)-1].GID = "ws:bkt-window-test:Node-00005"
	nodes[len(nodes)-1].Label = "개념-00005"
	store.nodes = nodes

	_, _, err = h.GenerateForBucket(ctx, bucketID)
	if err == nil {
		t.Fatal("트리거 주입했는데 오류가 nil — 실패 주입이 안 됨")
	}
	t.Logf("[A(1) 주입] 오류 반환: %v", err)

	// 기존 페이지 수·내용 그대로 + 새 페이지 0.
	var afterCount int
	pool.QueryRow(ctx, "SELECT COUNT(*) FROM wiki_page WHERE bucket_id = $1", bucketID).Scan(&afterCount)
	if afterCount != beforeCount {
		t.Errorf("실패 후 페이지 수 = %d, 시작 페이지 수 = %d — 롤백이 안 됨", afterCount, beforeCount)
	}
	var afterSlug, afterBody string
	pool.QueryRow(ctx, "SELECT slug, body_markdown FROM wiki_page WHERE bucket_id = $1 ORDER BY slug LIMIT 1", bucketID).Scan(&afterSlug, &afterBody)
	if afterSlug != firstSlug || afterBody != firstBody {
		t.Error("실패 후 첫 페이지 내용 바뀜 — 롤백이 안 됨")
	}
	t.Logf("[A(1) 끝] 시작 %d개, 실패 후 %d개 — 그대로", beforeCount, afterCount)
}

// TestOrphanCleanupFailureRollsBackEntireRegen은 고아 정리 실패 → 전체 롤백을
// 확인한다 (지시 121 결정 A (2)).
func TestOrphanCleanupFailureRollsBackEntireRegen(t *testing.T) {
	h := setup(t)
	pool := h.pool
	ctx := context.Background()

	bucketID := mkTestBucketID("ORPHFAIL")
	createTestBucket(t, pool, bucketID, "고아 정리 실패 롤백 확인 버킷")

	// 시작 상태: 정상 생성으로 페이지를 만든다.
	store := &pagingGraphStore{nodes: mkSortedNodes(5)}
	h.graphStores = store
	h.SetNodeWindow(50)

	count1, _, err := h.GenerateForBucket(ctx, bucketID)
	if err != nil {
		t.Fatalf("시작 생성 실패: %v", err)
	}
	if count1 == 0 {
		t.Fatal("시작 생성 페이지 = 0")
	}
	t.Logf("[A(2) 시작] 정상 생성 수 %d", count1)

	var beforeCount int
	pool.QueryRow(ctx, "SELECT COUNT(*) FROM wiki_page WHERE bucket_id = $1", bucketID).Scan(&beforeCount)

	// 트리거를 만든다 — DELETE에서 예외를 던진다 (고아 정리 실패 주입).
	_, err = pool.Exec(ctx, `
		CREATE OR REPLACE FUNCTION fail_on_delete() RETURNS trigger AS $$
		BEGIN
			RAISE EXCEPTION '시험 주입: DELETE는 실패';
		END;
		$$ LANGUAGE plpgsql`)
	if err != nil {
		t.Fatalf("트리거 함수 생성 실패: %v", err)
	}
	_, err = pool.Exec(ctx, `
		CREATE TRIGGER fail_wiki_page_delete
		BEFORE DELETE ON wiki_page
		FOR EACH ROW EXECUTE FUNCTION fail_on_delete()`)
	if err != nil {
		t.Fatalf("트리거 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DROP TRIGGER IF EXISTS fail_wiki_page_delete ON wiki_page`)
		_, _ = pool.Exec(context.Background(), `DROP FUNCTION IF EXISTS fail_on_delete()`)
	})

	// 노드를 하나 더해서 재생성을 부른다 — 고아 정리가 DELETE를 시도해야 한다.
	// 하지만 새 노드가 기존 슬러그를 바꾸지 않으면 고아 정리가 DELETE를 하지 않을 수 있다.
	// 고아 정리를 강제하려면: 기존 페이지 중 하나가 새 결과에 없게 해야 한다.
	// 간단히: 노드를 하나 빼서 그 노드의 페이지가 고아가 되게 한다.
	nodes := mkSortedNodes(4) // 5개에서 4개로 — 마지막 노드의 페이지가 고아
	store.nodes = nodes

	_, _, err = h.GenerateForBucket(ctx, bucketID)
	if err == nil {
		t.Fatal("DELETE 트리거 주입했는데 오류가 nil — 실패 주입이 안 됨")
	}
	t.Logf("[A(2) 주입] 오류 반환: %v", err)

	// 전체 롤백 — 페이지 수 그대로.
	var afterCount int
	pool.QueryRow(ctx, "SELECT COUNT(*) FROM wiki_page WHERE bucket_id = $1", bucketID).Scan(&afterCount)
	if afterCount != beforeCount {
		t.Errorf("실패 후 페이지 수 = %d, 시작 페이지 수 = %d — 롤백이 안 됨", afterCount, beforeCount)
	}
	t.Logf("[A(2) 끝] 시작 %d개, 실패 후 %d개 — 그대로", beforeCount, afterCount)
}

// TestSameLabelUsesSmallestGid는 같은 라벨 둘 → 페이지 하나이고 대표가 gid 작은 쪽을
// 확인한다 (지시 121 결정 A (3)).
func TestSameLabelUsesSmallestGid(t *testing.T) {
	h := setup(t)
	pool := h.pool
	ctx := context.Background()

	bucketID := mkTestBucketID("SAMELBL")
	createTestBucket(t, pool, bucketID, "같은 라벨 대표 확인 버킷")

	// 같은 라벨 '공통라벨'을 가진 노드 둘 — gid가 다른 쪽이 대표가 되어야 한다.
	nodes := []graphstore.NodeResult{
		{GID: "ws:bkt-window-test:Node-00002", Label: "공통라벨", Type: "Concept"},
		{GID: "ws:bkt-window-test:Node-00001", Label: "공통라벨", Type: "Concept"}, // 더 작은 gid
	}
	store := &pagingGraphStore{nodes: nodes}
	h.graphStores = store
	h.SetNodeWindow(50)

	count, slugs, err := h.GenerateForBucket(ctx, bucketID)
	if err != nil {
		t.Fatalf("GenerateForBucket 실패: %v", err)
	}
	t.Logf("[A(3)] 생성 수 %d, 슬러그 %v", count, slugs)

	// 개념 페이지는 하나여야 한다 — 같은 라벨이므로.
	nodeSlugs := []string{}
	for _, s := range slugs {
		if strings.Contains(s, "-node-") {
			nodeSlugs = append(nodeSlugs, s)
		}
	}
	if len(nodeSlugs) != 1 {
		t.Errorf("개념 페이지 수 = %d, 기대 1 (같은 라벨)", len(nodeSlugs))
	}

	// 대표가 gid 작은 쪽(Node-00001)이어야 한다.
	// 슬러그에 gid가 들어가므로 확인.
	found := false
	for _, s := range nodeSlugs {
		if strings.Contains(s, "node-00001") {
			found = true
		}
	}
	if !found {
		t.Errorf("개념 페이지 슬러그에gid가 작은 쪽(node-00001)이 없음: %v", nodeSlugs)
	}
}

// TestNodeRemovedFromGraphDeletesOnlyThatPage는 노드를 그래프에서 뺀 뒤
// 재생성 → 그 페이지만 지워지는 것을 확인한다 (지시 121 결정 A (4)).
func TestNodeRemovedFromGraphDeletesOnlyThatPage(t *testing.T) {
	h := setup(t)
	pool := h.pool
	ctx := context.Background()

	bucketID := mkTestBucketID("REMOVED")
	createTestBucket(t, pool, bucketID, "노드 제거 후 페이지 삭제 확인 버킷")

	// 처음에 노드 5개.
	nodes := mkSortedNodes(5)
	store := &pagingGraphStore{nodes: nodes}
	h.graphStores = store
	h.SetNodeWindow(50)

	count1, slugs1, err := h.GenerateForBucket(ctx, bucketID)
	if err != nil {
		t.Fatalf("첫 재생성 실패: %v", err)
	}
	t.Logf("[A(4) 시작] 노드 5개, 생성 수 %d", count1)

	// 마지막 노드(Node-00004)의 슬러그를 기억한다.
	lastNodeSlug := ""
	for _, s := range slugs1 {
		if strings.Contains(s, "node-00004") {
			lastNodeSlug = s
		}
	}
	if lastNodeSlug == "" {
		t.Fatal("마지막 노드 슬러그를 찾지 못함")
	}

	// 노드를 하나 빼서 재생성 — 그 페이지만 지워져야 한다.
	nodes = mkSortedNodes(4)
	store.nodes = nodes

	count2, _, err := h.GenerateForBucket(ctx, bucketID)
	if err != nil {
		t.Fatalf("두 번째 재생성 실패: %v", err)
	}
	t.Logf("[A(4) 끝] 노드 4개, 생성 수 %d", count2)

	// 마지막 노드 페이지가 사라졌는지 확인.
	var cnt int
	pool.QueryRow(ctx, "SELECT COUNT(*) FROM wiki_page WHERE slug = $1", lastNodeSlug).Scan(&cnt)
	if cnt != 0 {
		t.Errorf("제거된 노드의 페이지 %s 가 아직 있음 — 지워져야 함", lastNodeSlug)
	}

	// 다른 페이지는 남아 있는지.
	var otherCount int
	pool.QueryRow(ctx, "SELECT COUNT(*) FROM wiki_page WHERE bucket_id = $1 AND slug LIKE '%%-node-%%'", bucketID).Scan(&otherCount)
	if otherCount != 4 {
		t.Errorf("다른 개념 페이지 수 = %d, 기대 4 (5개 중 1개 제거)", otherCount)
	}
}
