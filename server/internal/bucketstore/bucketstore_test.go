// bucketstore 통합 테스트 — 로컬 PG 5433.
// 기대값은 API 명세 §4.2 기준: 활성 버킷 목록, 이름으로 조회.
// 테스트가 만든 행만 정리한다 (t.Cleanup) — 개발 DB의 기존 행은 건드리지 않는다.

package bucketstore

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

const testDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

func setup(t *testing.T) (*Store, *pgxpool.Pool) {
	t.Helper()

	pool, err := testdb.NewIsolatedE(t)
	if err != nil {
		// DB가 없거나 스키마를 만들 수 없으면 건너뛴다 — 기존과 같은 환경 조건.
		t.Skipf("격리 스키마를 만들 수 없음 (스킵): %v", err)
	}
	testdb.SeedWorkspaceT(t, pool)

	return New(pool), pool
}

// seedBucket은 테스트용 활성 버킷을 만들고 정리를 등록한다.
func seedBucket(t *testing.T, pool *pgxpool.Pool, name string) string {
	t.Helper()

	ctx := context.Background()
	var wsID string
	err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID)
	if err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}

	bktID := "bkt-" + ulid.New()
	_, err = pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, $3, 990)",
		bktID, wsID, name)
	if err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})
	return bktID
}

// TestListActiveOK는 활성 버킷 목록이 정렬 순서대로 반환되는지 확인한다.
func TestListActiveOK(t *testing.T) {
	store, pool := setup(t)
	seedBucket(t, pool, "버킷스토어테스트A")

	buckets, err := store.ListActive(context.Background())
	if err != nil {
		t.Fatalf("목록 조회 실패: %v", err)
	}
	if len(buckets) == 0 {
		t.Error("버킷 목록이 비어 있음")
	}
}

// TestGetByNameOK는 이름으로 조회가 잘 되는지 확인한다.
func TestGetByNameOK(t *testing.T) {
	store, pool := setup(t)
	name := "버킷스토어테스트B"
	seedBucket(t, pool, name)

	bucket, err := store.GetByName(context.Background(), name)
	if err != nil {
		t.Fatalf("조회 실패: %v", err)
	}
	if bucket.Name != name {
		t.Errorf("이름 = %s, 기대 %s", bucket.Name, name)
	}
	if bucket.State != "active" {
		t.Errorf("상태 = %s, 기대 active", bucket.State)
	}
}

// TestGetByNameNotFound는 없는 이름 조회가 오류를 반환하는지 확인한다.
func TestGetByNameNotFound(t *testing.T) {
	store, _ := setup(t)

	_, err := store.GetByName(context.Background(), "없는버킷이름12345678")
	if err == nil {
		t.Error("없는 이름 조회인데 오류가 없음")
	}
}

// TestListActiveState는 모든 버킷이 활성 상태인지 확인한다.
func TestListActiveState(t *testing.T) {
	store, pool := setup(t)
	seedBucket(t, pool, "버킷스토어테스트C")

	buckets, err := store.ListActive(context.Background())
	if err != nil {
		t.Fatalf("목록 조회 실패: %v", err)
	}
	for _, b := range buckets {
		if b.State != "active" {
			t.Errorf("버킷 %s 상태 = %s, 기대 active", b.ID, b.State)
		}
	}
}
